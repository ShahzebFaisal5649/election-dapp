// Signed-in screens: dashboard, elections, one election, activity, settings.
import { h, api, form, field, toast, ring, countdown, when, copy, download } from './ui.js';
import { session, go, render, scene, signOut, openPalette, onLeave } from './app.js';
import { mark } from './site.js';

const PHASE = { setup: 'Draft', voting: 'Voting open', closed: 'Closed' };
const tag = (phase) => h('span', { class: `phase ${phase}` }, PHASE[phase]);

async function shell(current, title, actions, ...content) {
  const notices = await api('notices');
  const unread = notices.filter((n) => !n.read).length;
  const link = (to, label, extra) => h('a', { href: `#/${to}`, 'aria-current': current === to ? 'page' : null }, label, extra);
  return h('div', { class: 'app' },
    h('aside', null, mark(),
      h('nav', { 'aria-label': 'Workspace' },
        link('app', 'Dashboard'), link('app/elections', 'Elections'), link('app/new', 'New election'),
        link('app/activity', 'Activity', unread ? h('b', { class: 'count' }, unread) : null),
        link('app/settings', 'Settings'),
        h('a', { href: '#/verify' }, 'Verify')),
      h('button', { class: 'search', type: 'button', onclick: openPalette }, 'Search', h('kbd', null, 'Ctrl K')),
      h('p', { class: 'who' }, session.user.name, h('button', { class: 'link', type: 'button', onclick: signOut }, 'Sign out'))),
    h('main', { id: 'main' },
      h('header', { class: 'page-head' }, h('h1', null, title), h('div', { class: 'actions' }, actions)),
      content));
}

const exampleButton = () => h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => {
  e.target.disabled = true;
  try { const { id } = await api('elections/example', 'POST'); go(`app/e/${id}`); } catch (error) { toast(error.message, true); e.target.disabled = false; }
} }, 'Add example data');

const empty = () => h('div', { class: 'empty card' },
  h('h2', null, 'No elections yet'),
  h('p', null, 'Create your first ballot, or open an invitation link someone sent you.'),
  h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#/app/new' }, 'New election'), exampleButton()));

const rows = (list) => h('ul', { class: 'elections' }, list.map((e, i) => h('li', { style: `--i:${i}` },
  h('a', { href: `#/app/e/${e.id}` },
    h('div', null, h('h3', null, e.title),
      h('p', { class: 'muted' }, e.role === 'organiser' ? 'You organise' : 'You vote', ` · ${e.candidates} candidates · ${e.registered} seats`)),
    e.phase !== 'setup' && h('div', { class: 'turnout' }, h('span', { class: 'mono' }, `${e.ballots}/${e.registered}`), h('i', null, h('i', { style: `width:${e.registered ? (e.ballots / e.registered) * 100 : 0}%` }))),
    e.awaitingYourVote ? h('span', { class: 'phase due' }, 'Your vote is due') : tag(e.phase)))));

export async function dashboard() {
  const list = await api('elections');
  const due = list.filter((e) => e.awaitingYourVote);
  const open = list.filter((e) => e.phase === 'voting');
  const stat = (n, label) => h('div', { class: 'stat' }, h('b', { 'data-count': n }, n), h('span', null, label));
  return shell('app', `Hello, ${session.user.name.split(' ')[0]}`, h('a', { class: 'btn', href: '#/app/new' }, 'New election'),
    !list.length ? empty() : [
      h('div', { class: 'stats' }, stat(due.length, 'ballots waiting for you'), stat(open.length, 'open now'),
        stat(list.filter((e) => e.phase === 'setup').length, 'drafts'), stat(list.filter((e) => e.phase === 'closed').length, 'closed')),
      due.length ? h('section', null, h('h2', null, 'Waiting for your vote'), rows(due)) : null,
      h('section', null, h('h2', null, 'Recent'), rows(list.slice(0, 6))),
    ]);
}

export async function elections() {
  const list = await api('elections');
  const results = h('div');
  const search = h('input', { type: 'search', placeholder: 'Filter by title', 'aria-label': 'Filter by title' });
  const phase = h('select', { 'aria-label': 'Filter by status' }, h('option', { value: '' }, 'Every status'), Object.entries(PHASE).map(([v, l]) => h('option', { value: v }, l)));
  const draw = () => {
    const found = list.filter((e) => e.title.toLowerCase().includes(search.value.toLowerCase()) && (!phase.value || e.phase === phase.value));
    results.replaceChildren(found.length ? rows(found) : h('p', { class: 'muted' }, 'No election matches those filters.'));
  };
  search.addEventListener('input', draw);
  phase.addEventListener('change', draw);
  draw();
  return shell('app/elections', 'Elections', h('a', { class: 'btn', href: '#/app/new' }, 'New election'),
    list.length ? [h('div', { class: 'filters' }, search, phase), results] : empty());
}

const DURATIONS = [[600, '10 minutes'], [3600, '1 hour'], [86400, '1 day'], [3 * 86400, '3 days'], [7 * 86400, '1 week'], [14 * 86400, '2 weeks']];
const details = (e = {}) => [
  field('Title', 'title', { required: true, maxlength: 120, value: e.title, placeholder: 'Committee chair 2027' }),
  field('Description', 'description', { tag: 'textarea', rows: 3, maxlength: 2000, value: e.description }),
  h('label', { class: 'field' }, h('span', null, 'Voting stays open for'),
    h('select', { name: 'durationSeconds' }, DURATIONS.map(([v, l]) => h('option', { value: v, selected: v === (e.durationSeconds ?? 86400) }, l)))),
];

export async function create() {
  return shell('app/new', 'New election', null,
    h('div', { class: 'card narrow-card' },
      h('p', { class: 'muted' }, 'Start with the basics. Candidates and voters come next, and everything stays editable until you open voting.'),
      form({}, details(), 'Create draft', async (v) => {
        const { id } = await api('elections', 'POST', { ...v, durationSeconds: Number(v.durationSeconds) });
        go(`app/e/${id}/candidates`);
      })));
}

const act = (label, run, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  try { await run(); } catch (error) { toast(error.message, true); }
  b.disabled = false;
} }, label);

/** Two-step confirmation without a browser dialog. */
function confirmAct(label, sure, run, cls = 'btn ghost') {
  let armed = false;
  const b = act(label, async () => {
    if (!armed) { armed = true; b.textContent = sure; b.classList.add('armed'); setTimeout(() => { armed = false; b.textContent = label; b.classList.remove('armed'); }, 4000); return; }
    await run();
  }, cls);
  return b;
}

let freshInvites = new Map(); // codes are shown once; kept only while the page is open

export async function election(id, tabName) {
  const e = await api(`elections/${id}`);
  const organiser = e.role === 'organiser';
  const tabs = [['overview', 'Overview'], ['candidates', 'Candidates'], organiser && ['voters', 'Voters'], e.you && ['ballot', 'Ballot'], ['results', 'Results'], e.phase !== 'setup' && ['ledger', 'Ledger']].filter(Boolean);
  const current = tabs.some(([t]) => t === tabName) ? tabName : 'overview';
  const reload = () => render({ keepScroll: true });
  if (e.phase === 'voting') {
    const timer = setInterval(async () => {
      try {
        const next = await api(`elections/${id}`);
        if (next.ballots !== e.ballots || next.phase !== e.phase) reload();
      } catch { /* try again on the next tick */ }
    }, 8000);
    onLeave(() => clearInterval(timer));
  }
  const views = { overview, candidates, voters, ballot, results, ledger };
  return shell('app/elections', e.title, tag(e.phase),
    h('nav', { class: 'tabs', 'aria-label': 'Election sections' }, tabs.map(([t, l]) => h('a', { href: `#/app/e/${id}/${t}`, 'aria-current': t === current ? 'page' : null }, l))),
    h('div', { class: 'tab' }, await views[current](e, reload)));
}

function overview(e, reload) {
  const organiser = e.role === 'organiser';
  const checks = [[e.candidates.length >= 2, `At least two candidates (${e.candidates.length})`], [e.registered >= 1, `At least one voter seat (${e.registered})`]];
  return h('div', { class: 'grid2' },
    h('section', { class: 'card' },
      h('h2', null, 'About'), h('p', null, e.description || 'No description.'),
      e.phase === 'setup' && h('p', { class: 'muted' }, `Voting will stay open for ${DURATIONS.find(([v]) => v === e.durationSeconds)?.[1] ?? e.durationSeconds + ' seconds'}.`),
      e.phase === 'voting' && h('p', { class: 'big' }, 'Closes in ', countdown(e.closesAt, reload), h('br'), h('small', { class: 'muted' }, when(e.closesAt))),
      e.phase === 'closed' && h('p', null, `Voting has ended.`),
      e.you && e.phase === 'voting' && !e.you.hasVoted && h('a', { class: 'btn', href: `#/app/e/${e.id}/ballot` }, 'Vote now')),
    h('section', { class: 'card' },
      e.phase === 'setup' ? [
        h('h2', null, 'Before you open'),
        h('ul', { class: 'checks' }, checks.map(([ok, label]) => h('li', { class: ok ? 'done' : '' }, label))),
        organiser ? [
          h('p', { class: 'muted' }, 'Opening writes the ballot and register to the contract. After that neither can change.'),
          checks.every(([ok]) => ok) ? confirmAct('Open voting', 'Press again to open for good', async () => { await api(`elections/${e.id}/open`, 'POST'); toast('Voting is open'); reload(); }, 'btn') : h('a', { class: 'btn ghost', href: `#/app/e/${e.id}/${checks[0][0] ? 'voters' : 'candidates'}` }, 'Finish setting up'),
        ] : h('p', { class: 'muted' }, 'The organiser has not opened voting yet.'),
      ] : [
        h('h2', null, 'Turnout'), ring(e.ballots, e.registered, `${e.ballots} of ${e.registered} seats`),
        organiser && e.phase === 'voting' && (e.ballots === e.registered
          ? confirmAct('Close voting now', 'Press again to close', async () => { await api(`elections/${e.id}/close`, 'POST'); reload(); }, 'btn')
          : h('p', { class: 'muted' }, 'Early closing unlocks only when every seat has voted.')),
      ]),
    organiser && e.phase === 'setup' && h('section', { class: 'card span' }, h('h2', null, 'Details'),
      form({}, details(e), 'Save changes', async (v) => { await api(`elections/${e.id}`, 'PATCH', { ...v, durationSeconds: Number(v.durationSeconds) }); toast('Saved'); reload(); })),
    organiser && e.phase !== 'voting' && h('section', { class: 'card span danger' }, h('h2', null, 'Delete'),
      h('p', null, 'Removes the election, its register and its ledger. This cannot be undone.'),
      confirmAct('Delete election', 'Press again to delete', async () => { await api(`elections/${e.id}`, 'DELETE'); toast('Election deleted'); go('app/elections'); })));
}

function candidates(e, reload) {
  const editable = e.role === 'organiser' && e.phase === 'setup';
  return h('div', null,
    e.candidates.length ? h('ol', { class: 'candidates' }, e.candidates.map((c, i) => h('li', { class: 'card', style: `--i:${i}` },
      h('span', { class: 'num' }, i + 1), h('div', null, h('h3', null, c.name), h('p', null, c.statement || h('span', { class: 'muted' }, 'No statement.'))),
      editable && confirmAct('Remove', 'Confirm', async () => { await api(`elections/${e.id}/candidates/${c.id}`, 'DELETE'); reload(); }, 'btn ghost small'))))
      : h('p', { class: 'muted' }, 'No candidates yet.'),
    editable && h('section', { class: 'card narrow-card' }, h('h2', null, 'Add a candidate'),
      form({}, [field('Name', 'name', { required: true, maxlength: 80 }), field('Statement', 'statement', { tag: 'textarea', rows: 2, maxlength: 400 })], 'Add candidate',
        async (v) => { await api(`elections/${e.id}/candidates`, 'POST', v); reload(); })));
}

const inviteUrl = (code) => `${location.origin}/#/join/${code}`;

function voters(e, reload) {
  const draft = e.phase === 'setup';
  const issued = freshInvites.get(e.id) ?? new Map();
  freshInvites.set(e.id, issued);
  const csv = () => ['seat,invitation link', ...[...issued.values()].map((i) => `"${i.label.replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}",${inviteUrl(i.code)}`)].join('\n');
  return h('div', null,
    issued.size > 0 && h('section', { class: 'card fresh' },
      h('h2', null, 'New invitation links'),
      h('p', null, 'Send each person their own link. They are shown now and not stored, so copy or download them before you leave.'),
      h('ul', { class: 'links' }, [...issued.values()].map((i) => h('li', null, h('b', null, i.label), h('code', null, inviteUrl(i.code)),
        act('Copy', () => copy(inviteUrl(i.code), 'Link copied'), 'btn ghost small')))),
      h('button', { class: 'btn', type: 'button', onclick: () => download('invitations.csv', csv()) }, 'Download CSV')),
    e.voters.length ? h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, ['Seat', 'Claimed by', 'Ballot', ''].map((t) => h('th', null, t)))),
      h('tbody', null, e.voters.map((v) => h('tr', null,
        h('td', null, v.label),
        h('td', null, v.claimedBy ? `${v.claimedBy} (${v.claimedEmail})` : h('span', { class: 'muted' }, 'Not yet')),
        h('td', null, v.hasVoted ? 'Cast' : '–'),
        h('td', { class: 'right' },
          !v.claimedBy && act('New link', async () => { const i = await api(`elections/${e.id}/voters/${v.id}/reissue`, 'POST'); issued.set(i.id, i); reload(); }, 'btn ghost small'),
          draft && confirmAct('Remove', 'Confirm', async () => { await api(`elections/${e.id}/voters/${v.id}`, 'DELETE'); issued.delete(v.id); reload(); }, 'btn ghost small')))))))
      : h('p', { class: 'muted' }, 'No seats yet.'),
    draft && h('section', { class: 'card narrow-card' }, h('h2', null, 'Add voters'),
      form({}, field('Names, one per line', 'names', { tag: 'textarea', rows: 5, required: true }), 'Create invitations', async (v) => {
        const out = await api(`elections/${e.id}/voters`, 'POST', { names: v.names.split('\n').map((n) => n.trim()).filter(Boolean) });
        out.invites.forEach((i) => issued.set(i.id, i));
        reload();
      }),
      !e.you && act('Add myself as a voter', async () => { await api(`elections/${e.id}/voters/me`, 'POST'); reload(); }, 'btn ghost')));
}

function ballot(e, reload) {
  if (e.you.hasVoted) {
    return h('section', { class: 'card receipt' }, h('p', { class: 'stamp' }, 'Ballot cast'),
      h('h2', null, 'Your receipt'), h('p', null, 'Keep it. It is the proof that your ballot is in the ledger.'),
      h('code', null, e.you.receipt),
      h('div', { class: 'actions' }, act('Copy receipt', () => copy(e.you.receipt, 'Receipt copied')), h('a', { class: 'btn ghost', href: `#/verify/${e.you.receipt}` }, 'Check it')));
  }
  if (e.phase !== 'voting') return h('p', { class: 'muted' }, e.phase === 'setup' ? 'The ballot opens when the organiser starts voting.' : 'Voting closed before you cast a ballot.');
  const paper = h('form', { class: 'paper', onsubmit: (ev) => ev.preventDefault() });
  const error = h('p', { class: 'error', role: 'alert' });
  const cast = confirmAct('Cast ballot', 'Press again: this is final', async () => {
    const choice = paper.querySelector('input:checked');
    if (!choice) { error.textContent = 'Mark one candidate first.'; return; }
    await api(`elections/${e.id}/vote`, 'POST', { candidateId: choice.value });
    paper.classList.add('posted');
    setTimeout(reload, 900);
  }, 'btn');
  paper.append(h('p', { class: 'paper-head' }, `Ballot paper · seat ${e.you.seat}`), h('h2', null, e.title),
    h('fieldset', null, h('legend', null, 'Mark one'),
      e.candidates.map((c) => h('label', null, h('input', { type: 'radio', name: 'c', value: c.id, onchange: () => { error.textContent = ''; } }), h('span', null, h('b', null, c.name), c.statement && h('small', null, c.statement))))),
    error, cast, h('small', { class: 'muted' }, 'Ballots cannot be changed. They are recorded against a pseudonymous address.'));
  return paper;
}

function results(e) {
  if (e.phase !== 'closed') {
    return h('section', { class: 'card sealed' }, h('h2', null, 'The count is sealed'),
      h('p', null, e.phase === 'setup' ? 'Results appear after voting closes.' : `${e.ballots} of ${e.registered} ballots are in. The tally is released when voting closes.`),
      e.phase === 'voting' && h('p', { class: 'big' }, countdown(e.closesAt, () => render({ keepScroll: true }))));
  }
  const data = e.candidates.map((c, i) => ({ name: c.name, votes: e.results.tally[i], winner: e.results.winners.includes(i) }));
  const winners = data.filter((d) => d.winner).map((d) => d.name);
  const el = h('div', { class: 'three tally-3d', role: 'img', 'aria-label': data.map((d) => `${d.name}: ${d.votes} votes`).join(', ') }, h('p', { class: 'fallback' }, 'The table below has the full count.'));
  scene(el, 'tally', data);
  const total = data.reduce((s, d) => s + d.votes, 0);
  return h('div', null,
    h('p', { class: 'verdict' }, !winners.length ? 'No ballots were cast.' : winners.length > 1 ? `Tie between ${winners.join(' and ')}.` : `${winners[0]} is elected.`),
    el,
    h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Candidate'), h('th', null, 'Votes'), h('th', null, 'Share'))),
      h('tbody', null, [...data].sort((a, b) => b.votes - a.votes).map((d) => h('tr', { class: d.winner ? 'won' : null },
        h('td', null, d.name), h('td', { class: 'mono' }, d.votes), h('td', null, h('div', { class: 'share' }, h('i', { style: `width:${total ? (d.votes / total) * 100 : 0}%` }), h('span', null, `${total ? Math.round((d.votes / total) * 100) : 0}%`)))))))),
    h('p', { class: 'muted' }, `Turnout ${e.ballots} of ${e.registered}.`),
    h('div', { class: 'actions' },
      act('Download ledger', async () => download(`ledger-${e.id}.json`, JSON.stringify(await api(`public/${e.id}`), null, 2))),
      act('Copy public verification link', () => copy(`${location.origin}/#/verify/${e.id}`, 'Link copied'), 'btn ghost'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => print() }, 'Print result')));
}

async function ledger(e) {
  if (e.phase !== 'closed') return h('section', { class: 'card sealed' }, h('h2', null, 'Published at close'), h('p', null, 'The ledger is released when voting closes, so that no running tally can be read from it.'));
  const record = await api(`public/${e.id}`);
  const inspector = h('pre', { class: 'inspect', tabindex: 0 }, JSON.stringify(record.ledger.at(-1), null, 2));
  const el = h('div', { class: 'three chain-3d', role: 'img', 'aria-label': `${record.ledger.length} linked ledger entries` }, h('p', { class: 'fallback' }, 'Entries are listed below.'));
  let handle;
  const pick = (i) => { inspector.textContent = JSON.stringify(record.ledger[i], null, 2); handle?.select(i); };
  scene(el, 'chain', record.ledger, pick).then((v) => { handle = v; });
  return h('div', null, el, inspector,
    h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, ['#', 'Call', 'Time', 'Hash'].map((t) => h('th', null, t)))),
      h('tbody', null, record.ledger.map((r) => h('tr', null, h('td', null, r.seq),
        h('td', null, h('button', { class: 'link', type: 'button', onclick: () => { pick(r.seq); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }, r.method)),
        h('td', null, when(r.time)), h('td', { class: 'mono' }, `${r.hash.slice(0, 18)}…`)))))));
}

export async function activity() {
  const list = await api('notices');
  if (list.some((n) => !n.read)) await api('notices/read', 'POST');
  return shell('app/activity', 'Activity', null, list.length
    ? h('ul', { class: 'activity' }, list.map((n, i) => h('li', { class: n.read ? '' : 'new', style: `--i:${i}` },
      h('a', { href: `#/app/e/${n.electionId}` }, n.text), h('time', null, when(new Date(n.createdAt) / 1000)))))
    : h('div', { class: 'empty card' }, h('h2', null, 'Nothing yet'), h('p', null, 'Seat claims, ballots and results will be listed here.')));
}

export async function settings() {
  return shell('app/settings', 'Settings', null,
    h('div', { class: 'grid2' },
      h('section', { class: 'card' }, h('h2', null, 'Profile'), h('p', { class: 'muted' }, session.user.email),
        form({}, field('Name', 'name', { required: true, value: session.user.name, maxlength: 80 }), 'Save name', async (v) => { session.user = (await api('me', 'PATCH', v)).user; toast('Saved'); render(); })),
      h('section', { class: 'card' }, h('h2', null, 'Password'),
        form({}, [field('Current password', 'currentPassword', { type: 'password', required: true, autocomplete: 'current-password' }), field('New password', 'newPassword', { type: 'password', required: true, minlength: 10, autocomplete: 'new-password' })], 'Change password',
          async (v, el) => { await api('me', 'PATCH', v); el.reset(); toast('Password changed. Other devices were signed out.'); })),
      h('section', { class: 'card' }, h('h2', null, 'Sessions'), h('p', null, 'Sign out on every device, including this one.'),
        confirmAct('Sign out everywhere', 'Press again to sign out', async () => { await api('auth/logout-all', 'POST'); session.user = null; go('signin'); })),
      h('section', { class: 'card danger' }, h('h2', null, 'Delete account'), h('p', null, 'Also deletes the elections you organise. Seats you hold elsewhere are released.'),
        form({}, field('Your password', 'password', { type: 'password', required: true, autocomplete: 'current-password' }), 'Delete my account', async (v) => { await api('me', 'DELETE', v); session.user = null; toast('Account deleted'); go(''); }))));
}
