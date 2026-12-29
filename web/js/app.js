import { h, api, toast, animate, calm } from './ui.js';
import * as site from './site.js';
import * as workspace from './workspace.js';

const root = document.getElementById('root');
export const session = { user: null, offline: null };
let cleanups = [];
/** Views register timers and WebGL scenes here so a route change releases them. */
export const onLeave = (fn) => cleanups.push(fn);

/** Mount a three.js scene once its container scrolls into view. */
export function scene(el, name, ...args) {
  let handle, gone = false;
  const ready = new Promise((resolve) => {
    const io = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      try {
        const scenes = await import('./scenes.bundle.js');
        if (gone || !el.isConnected) return;
        handle = scenes[name](el, ...args);
        resolve(handle);
      } catch {
        el.classList.add('no-webgl');
      }
    }, { rootMargin: '150px' });
    io.observe(el);
    onLeave(() => { gone = true; io.disconnect(); handle?.dispose(); });
  });
  return ready;
}

const routes = [
  [/^$/, site.landing],
  [/^security$/, site.security],
  [/^verify(?:\/([\w-]+))?$/, site.verify],
  [/^contract$/, site.contractLab],
  [/^results\/([\w-]+)$/, site.publicResults],
  [/^signin$/, site.signIn],
  [/^signup$/, site.signUp],
  [/^join\/([\w-]+)$/, site.join],
  [/^app$/, workspace.dashboard, true],
  [/^app\/elections$/, workspace.elections, true],
  [/^app\/new$/, workspace.create, true],
  [/^app\/e\/([\w-]+)(?:\/(\w+))?$/, workspace.election, true],
  [/^app\/activity$/, workspace.activity, true],
  [/^app\/settings$/, workspace.settings, true],
];

export const go = (to) => {
  if (location.hash === `#/${to}`) render();
  else location.hash = `#/${to}`;
};

let turn = 0;
export async function render({ keepScroll } = {}) {
  const mine = ++turn;
  const path = location.hash.replace(/^#\/?/, '');
  const found = routes.map(([re, view, priv]) => ({ m: re.exec(path), view, priv })).find((r) => r.m);
  if (found?.priv && !session.user) {
    sessionStorage.setItem('after', path);
    return go('signin');
  }
  const y = scrollY;
  // Build the new view with a fresh cleanup list, then release the old one.
  const old = cleanups;
  const fresh = (cleanups = []);
  let node;
  try {
    node = await (found ? found.view(...found.m.slice(1)) : site.missing());
  } catch (error) {
    if (error.status === 401) { session.user = null; return go('signin'); }
    node = site.problem(error);
  }
  old.splice(0).forEach((fn) => fn());
  if (mine !== turn) { fresh.splice(0).forEach((fn) => fn()); return; }
  const swap = () => {
    document.body.classList.remove('print-slips');
    root.replaceChildren(node);
    animate(root);
    scrollTo(0, keepScroll ? y : 0);
  };
  if (document.startViewTransition && !calm() && !keepScroll) document.startViewTransition(swap);
  else swap();
}

export async function refreshUser() {
  try {
    session.user = (await api('me')).user;
    session.offline = null;
  } catch (error) {
    session.user = null;
    session.offline = error.message;
  }
}

export async function signOut() {
  await api('auth/logout', 'POST').catch(() => {});
  session.user = null;
  toast('Signed out');
  go('');
}

function palette() {
  if (document.querySelector('dialog.palette')) return;
  const items = [
    ['Home', ''], ['Verify a ballot or result', 'verify'], ['Contract workbench', 'contract'], ['Secrecy and method', 'security'],
    ...(session.user
      ? [['Dashboard', 'app'], ['Elections', 'app/elections'], ['New election', 'app/new'], ['Activity', 'app/activity'], ['Settings', 'app/settings']]
      : [['Sign in', 'signin'], ['Create account', 'signup']]),
  ];
  let active = 0;
  const list = h('ul', { role: 'listbox' });
  const input = h('input', { type: 'search', placeholder: 'Jump to…', 'aria-label': 'Jump to a page or election' });
  const dialog = h('dialog', { class: 'palette', 'aria-label': 'Search' }, input, list);
  const shown = () => items.filter(([label]) => label.toLowerCase().includes(input.value.toLowerCase()));
  const open = (to) => { dialog.close(); go(to); };
  const draw = () => {
    const rows = shown();
    active = Math.min(active, Math.max(0, rows.length - 1));
    list.replaceChildren(...(rows.length ? rows.map(([label, to], i) =>
      h('li', { role: 'option', 'aria-selected': i === active }, h('button', { type: 'button', onclick: () => open(to) }, label))) : [h('li', { class: 'muted' }, 'Nothing matches.')]));
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    const rows = shown();
    if (e.key === 'ArrowDown') active = (active + 1) % rows.length;
    else if (e.key === 'ArrowUp') active = (active - 1 + rows.length) % rows.length;
    else if (e.key === 'Enter' && rows[active]) return open(rows[active][1]);
    else return;
    e.preventDefault();
    draw();
  });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
  document.body.append(dialog);
  draw();
  dialog.showModal();
  if (session.user) {
    api('elections').then((rows) => { items.push(...rows.map((r) => [`Election: ${r.title}`, `app/e/${r.id}`])); draw(); }).catch(() => {});
  }
}
export const openPalette = palette;

addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette(); }
});
addEventListener('hashchange', () => {
  document.querySelector('dialog[open]')?.close();
  render();
});
addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 8), { passive: true });

// Public pages paint at once; signed-in pages wait to know who is asking.
const needsUser = /^#\/(app|join|signin|signup)/.test(location.hash);
if (!needsUser) render();
refreshUser().then(() => {
  if (needsUser || session.user || session.offline) render({ keepScroll: true });
});
