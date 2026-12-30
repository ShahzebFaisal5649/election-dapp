// Small DOM, API and motion helpers. Everything user-supplied goes in as text nodes.
export function h(tag, props, ...children) {
  const svg = /^(svg|circle|path|rect|line)$/.test(tag);
  const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.setAttribute('class', v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw Object.assign(new Error('You appear to be offline. Check your connection and try again.'), { status: 0 });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    throw Object.assign(new Error(data?.error ?? 'The service is not responding.'), { status: res.status });
  }
  return data;
}

export function toast(message, bad) {
  const t = h('div', { class: bad ? 'toast bad' : 'toast' }, message);
  document.getElementById('toasts').append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 4200);
}

/** Submit handler that disables the form, reports errors inline and never double-sends. */
export function form(attrs, fields, submitLabel, run) {
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: 'btn', type: 'submit' }, submitLabel);
  return h('form', {
    ...attrs,
    onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      button.disabled = true;
      button.classList.add('busy');
      try {
        await run(Object.fromEntries(new FormData(e.target)), e.target);
      } catch (err) {
        error.textContent = err.message;
      } finally {
        button.disabled = false;
        button.classList.remove('busy');
      }
    },
  }, fields, error, h('div', { class: 'actions' }, button));
}

export const field = (label, name, props = {}, hint) =>
  h('label', { class: 'field' }, h('span', null, label),
    props.tag === 'textarea'
      ? h('textarea', { name, ...props, tag: null }, props.value ?? '')
      : h('input', { name, ...props }),
    hint && h('small', null, hint));

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Reveal [data-reveal] blocks on scroll and roll [data-count] numbers up. */
export function animate(root) {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('in');
      io.unobserve(e.target);
      if (e.target.dataset.count !== undefined) count(e.target);
    }
  }, { threshold: 0.15 });
  root.querySelectorAll('[data-reveal],[data-count]').forEach((el) => io.observe(el));
}
function count(el) {
  const to = Number(el.dataset.count);
  if (calm() || !to) { el.textContent = to; return; }
  const start = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - start) / 900);
    el.textContent = Math.round(to * (1 - (1 - p) ** 3));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function ring(value, total, label) {
  const share = total ? value / total : 0;
  const c = 2 * Math.PI * 52;
  const arc = h('circle', { cx: 60, cy: 60, r: 52, class: 'arc', 'stroke-dasharray': c, 'stroke-dashoffset': c });
  requestAnimationFrame(() => requestAnimationFrame(() => arc.setAttribute('stroke-dashoffset', c * (1 - share))));
  return h('figure', { class: 'ring' },
    h('svg', { viewBox: '0 0 120 120', 'aria-hidden': 'true' }, h('circle', { cx: 60, cy: 60, r: 52, class: 'track' }), arc),
    h('figcaption', null, h('b', null, `${Math.round(share * 100)}%`), h('span', null, label ?? `${value} of ${total}`)));
}

export const when = (seconds) => new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function countdown(closesAt, onDone) {
  const el = h('span', { class: 'mono' });
  const tick = () => {
    const left = closesAt - Math.floor(Date.now() / 1000);
    if (left <= 0) { el.textContent = 'closed'; clearInterval(timer); onDone?.(); return; }
    const d = Math.floor(left / 86400), hrs = Math.floor(left / 3600) % 24, m = Math.floor(left / 60) % 60, s = left % 60;
    el.textContent = `${d ? d + 'd ' : ''}${String(hrs).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };
  const timer = setInterval(() => (el.isConnected ? tick() : clearInterval(timer)), 1000);
  tick();
  return el;
}

export async function copy(text, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(what);
  } catch {
    toast('Could not copy. Select the text and copy it yourself.', true);
  }
}

export function download(name, text, type = 'text/plain') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** A quoted CSV field that a spreadsheet will not run as a formula. */
export const csvCell = (value) => `"${String(value ?? '').replace(/"/g, '""').replace(/^([=+\-@\t\r])/, "'$1")}"`;
export const csv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

// Shown wherever someone decides to rely on an election: the service is trusted, not a public chain.
export const trustNote = (extra = '') => h('p', { class: `notice trust ${extra}`.trim() },
  h('b', null, 'This is not a public blockchain. '),
  'The count runs on our server, so ballot secrecy and the result depend on trusting whoever runs this service and its database. ',
  h('a', { href: '#/security' }, 'What that means'), '.');

// A secret ballot's receipt is not stored on the server, so this browser keeps a copy.
const RECEIPTS = 'ballotline.receipts';
const memory = new Map();
const readReceipts = () => { try { return JSON.parse(localStorage.getItem(RECEIPTS) || '{}'); } catch { return {}; } };
export const receiptFor = (userId, electionId) => memory.get(`${userId}:${electionId}`) ?? readReceipts()[`${userId}:${electionId}`] ?? null;
export function keepReceipt(userId, electionId, receipt) {
  const key = `${userId}:${electionId}`;
  if (receipt) memory.set(key, receipt); else memory.delete(key);
  try {
    const all = readReceipts();
    if (receipt) all[key] = receipt; else delete all[key];
    localStorage.setItem(RECEIPTS, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}
