// Signed-in screens: dashboard, elections, one election, activity, settings.
import { h, api, form, field, toast, ring, countdown, when, copy, download, csv, receiptFor, keepReceipt, trustNote } from './ui.js';
import { session, go, render, scene, signOut, openPalette, onLeave } from './app.js';
import { mark, threeD, resultBody } from './site.js';

const PHASE = { setup: 'Draft', voting: 'Voting open', closed: 'Closed' };
const tag = (e) => (e.phase === 'setup' && e.scheduledAt
  ? h('span', { class: 'phase scheduled' }, 'Scheduled')
  : h('span', { class: `phase ${e.phase}` }, PHASE[e.phase]));

async function shell(current, title, actions, ...content) {
  const notices = await api('notices');
  const unread = notices.filter((n) => !n.read).length;
  const link = (to, label, extra) => h('a', { href: `#/${to}`, 'aria-current': current === to ? 'page' : null }, label, extra);
  return h('div', { class: 'app' },
    h('header', { class: 'banner' }, mark(),
      h('div', { class: 'who' },
        h('button', { class: 'navbtn hide-s', type: 'button', onclick: openPalette }, 'Search ', h('kbd', null, 'Ctrl K')),
        h('span', { class: 'hide-s' }, session.user.name),
        h('button', { class: 'btn invert small', type: 'button', onclick: signOut }, 'Sign out'))),
    h('nav', { class: 'folders', 'aria-label': 'Workspace' },
      link('app', 'Dashboard'), link('app/elections', 'Elections'), link('app/new', 'New election'),
      link('app/activity', 'Notices', unread ? h('b', { class: 'count' }, unread) : null),
      link('app/settings', 'Settings'),
      h('a', { href: '#/verify' }, 'Verify')),
    h('main', { id: 'main' },
      h('header', { class: 'page-head' }, h('h1', null, title), h('div', { class: 'actions' }, actions)),
      content));
}

const act = (label, run, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  try { await run(b); } catch (error) { toast(error.message, true); }
  b.disabled = false;
} }, label);

/** Two-step confirmation without a browser dialog. */
function confirmAct(label, sure, run, cls = 'btn line') {
  let armed = false;
  const b = act(label, async () => {
    if (!armed) { armed = true; b.textContent = sure; b.classList.add('armed'); setTimeout(() => { armed = false; b.textContent = label; b.classList.remove('armed'); }, 4000); return; }
    armed = false;
    await run();
  }, cls);
  return b;
}

const exampleButton = () => act('Add example data', async () => {
  const { id } = await api('elections/example', 'POST');
  go(`app/e/${id}`);
}, 'btn line');

const empty = () => h('div', { class: 'empty card' },
  h('h2', null, 'No elections yet'),
  h('p', null, 'Create your first ballot, or open an invitation link someone sent you.'),
  h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#/app/new' }, 'New election'), exampleButton()));

const rows = (list) => h('ul', { class: 'elections' }, list.map((e, i) => h('li', { style: `--i:${i}` },
  h('a', { href: `#/app/e/${e.id}${e.awaitingYourVote ? '/ballot' : ''}` },
    h('div', null, h('h3', null, e.title),
      h('p', { class: 'muted' }, e.role === 'organiser' ? 'You organise' : 'You vote', ` · ${e.candidates} candidates · ${e.registered} seats`,
        e.phase === 'setup' && e.scheduledAt ? ` · opens ${when(e.scheduledAt)}` : '', e.phase === 'voting' ? ` · closes ${when(e.closesAt)}` : '')),
    e.phase !== 'setup' ? h('div', { class: 'turnout' }, h('span', { class: 'mono' }, `${e.ballots}/${e.registered} voted`), h('i', null, h('i', { style: `width:${e.registered ? (e.ballots / e.registered) * 100 : 0}%` }))) : h('div'),
    e.awaitingYourVote ? h('span', { class: 'phase due' }, 'Your vote is due') : tag(e)))));

/** Chairs for the chamber scene. Voters only get counts, so theirs are anonymous. */
function seatList(e) {
  if (e.voters) return e.voters.map((v) => ({ label: v.label, state: v.hasVoted ? 'voted' : v.claimedBy ? 'claimed' : 'open' }));
  return Array.from({ length: e.registered }, (_, i) => ({ label: '', state: i < e.ballots ? 'voted' : i < e.claimed ? 'claimed' : 'open' }));
}
const STATE = { voted: 'voted', claimed: 'claimed, not yet voted', open: 'not yet claimed' };
function chamberPanel(e) {
  const seats = seatList(e);
  if (!seats.length) return null;
  const count = (s) => seats.filter((x) => x.state === s).length;
  const caption = h('p', { class: 'hovered', 'aria-live': 'polite' }, e.voters ? 'Point at a chair to see whose it is.' : 'One chair for every seat on the register.');
  const el = threeD('chamber-3d', 'chamber', `Register: ${count('voted')} voted, ${count('claimed')} claimed and waiting, ${count('open')} unclaimed`, 'The counts are listed beside this view.',
    seats, e.voters ? (i) => { caption.textContent = i < 0 ? 'Point at a chair to see whose it is.' : `${seats[i].label}: ${STATE[seats[i].state]}`; } : null);
  return h('figure', { class: 'chamber' }, el,
    h('figcaption', null,
      h('ul', { class: 'legend' }, [['voted', 'Voted'], ['claimed', 'Claimed'], ['open', 'Unclaimed']].map(([k, l]) => h('li', { class: k }, `${l} ${count(k)}`))),
      caption));
}

export async function dashboard() {
  const list = await api('elections');
  const due = list.filter((e) => e.awaitingYourVote);
  const open = list.filter((e) => e.phase === 'voting');
  const stat = (n, label) => h('div', { class: 'stat' }, h('b', { 'data-count': n }, n), h('span', null, label));
  const live = open.find((e) => e.role === 'organiser') ?? open[0];
  const detail = live ? await api(`elections/${live.id}`) : null;
  return shell('app', `Hello, ${session.user.name.split(' ')[0]}`, h('a', { class: 'btn', href: '#/app/new' }, 'New election'),
    !list.length ? empty() : [
      h('div', { class: 'stats' }, stat(due.length, 'ballots waiting for you'), stat(open.length, 'polls open now'),
        stat(list.filter((e) => e.phase === 'setup').length, 'drafts'), stat(list.filter((e) => e.phase === 'closed').length, 'results declared')),
      due.length ? h('section', null, h('h2', null, 'Waiting for your vote'), rows(due)) : null,
      detail ? h('section', { class: 'card live' },
        h('div', { class: 'live-head' }, h('div', null, h('p', { class: 'overline' }, 'Open now'), h('h2', null, detail.title)),
          h('div', null, h('p', { class: 'big' }, 'Closes in ', countdown(detail.closesAt, () => render({ keepScroll: true }))), h('a', { href: `#/app/e/${detail.id}` }, 'Manage'))),
        chamberPanel(detail)) : null,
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
  h('div', { class: 'pair' },
    h('label', { class: 'field' }, h('span', null, 'Voting stays open for'),
      h('select', { name: 'durationSeconds' }, DURATIONS.map(([v, l]) => h('option', { value: v, selected: v === (e.durationSeconds ?? 86400) }, l)))),
    field('Quorum, % of seats', 'quorum', { type: 'number', min: 0, max: 100, step: 1, value: e.quorum ?? 0 }, 'Below this turnout nobody is elected. 0 means no minimum.')),
  h('label', { class: 'tick' }, h('input', { type: 'checkbox', name: 'abstain', checked: e.abstain }), h('span', null, h('b', null, 'Offer “Abstain” on the ballot'), h('small', null, 'Counts towards turnout and can never win.'))),
];
const read = (v) => ({ ...v, durationSeconds: Number(v.durationSeconds), quorum: Number(v.quorum || 0), abstain: v.abstain === 'on' });

export async function create() {
  return shell('app/new', 'New election', null,
    h('div', { class: 'card narrow-card' },
      h('p', { class: 'muted' }, 'Start with the rules. Candidates and voters come next, and everything stays editable until voting opens.'),
      trustNote(),
      form({}, details(), 'Create draft', async (v) => {
        const { id } = await api('elections', 'POST', read(v));
        go(`app/e/${id}/candidates`);
      })));
}

const freshInvites = new Map(); // links are shown once; kept only while the page is open
const issued = (id) => freshInvites.get(id) ?? freshInvites.set(id, new Map()).get(id);

export async function election(id, tabName) {
  const e = await api(`elections/${id}`);
  const organiser = e.role === 'organiser';
  const tabs = [['overview', 'Overview'], ['candidates', 'Candidates'], organiser && ['voters', 'Voters'], e.you && ['ballot', 'Your ballot'], ['results', 'Results'], e.phase !== 'setup' && ['ledger', 'Ledger'], organiser && ['log', 'Activity log']].filter(Boolean);
  const current = tabs.some(([t]) => t === tabName) ? tabName : 'overview';
  const reload = () => render({ keepScroll: true });
  if (e.phase === 'voting' || e.scheduledAt) {
    const timer = setInterval(async () => {
      try {
        const next = await api(`elections/${id}`);
        // Never redraw a half-marked ballot just because someone else voted.
        if (next.phase !== e.phase || (current === 'overview' && (next.ballots !== e.ballots || next.claimed !== e.claimed))) reload();
      } catch { /* try again on the next tick */ }
    }, 8000);
    onLeave(() => clearInterval(timer));
  }
  const views = { overview, candidates, voters, ballot, results, ledger, log };
  return shell('app/elections', e.title, tag(e),
    h('nav', { class: 'tabs', 'aria-label': 'Election sections' }, tabs.map(([t, l]) => h('a', { href: `#/app/e/${id}/${t}`, 'aria-current': t === current ? 'page' : null }, l))),
    h('div', { class: 'tab' }, await views[current](e, reload)));
}

const localInput = (seconds) => {
  const d = new Date(seconds * 1000);
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function openPanel(e, reload, checks) {
  if (e.role !== 'organiser') {
    return e.scheduledAt ? h('p', { class: 'big' }, `Opens ${when(e.scheduledAt)}`) : h('p', { class: 'muted' }, 'The organiser has not opened voting yet.');
  }
  if (!checks.every(([ok]) => ok)) return h('a', { class: 'btn line', href: `#/app/e/${e.id}/${checks[0][0] ? 'voters' : 'candidates'}` }, 'Finish setting up');
  const openNow = confirmAct('Open voting now', 'Press again to open for good', async () => { await api(`elections/${e.id}/open`, 'POST'); toast('Voting is open'); reload(); }, 'btn');
  if (e.scheduledAt) {
    return [h('p', { class: 'big' }, `Opens ${when(e.scheduledAt)}`), h('p', { class: 'muted' }, 'The register and ballot freeze at that moment. You can still edit them until then.'),
      h('div', { class: 'actions' }, openNow, act('Cancel schedule', async () => { await api(`elections/${e.id}/schedule`, 'DELETE'); reload(); }, 'btn line'))];
  }
  return [h('p', { class: 'muted' }, 'Opening writes the ballot and register to the contract. After that neither can change.'),
    h('div', { class: 'actions' }, openNow),
    form({ class: 'schedule' }, field('Or open at a set time', 'at', { type: 'datetime-local', required: true, min: localInput(Date.now() / 1000 + 120) }), 'Schedule opening', async (v) => {
      await api(`elections/${e.id}/schedule`, 'POST', { opensAt: Math.floor(new Date(v.at).getTime() / 1000) });
      toast('Opening scheduled');
      reload();
    })];
}

function overview(e, reload) {
  const organiser = e.role === 'organiser';
  const checks = [[e.candidates.length >= 2, `At least two candidates (${e.candidates.length})`], [e.registered >= 1, `At least one voter seat (${e.registered})`]];
  const needed = Math.ceil((e.quorum * e.registered) / 100);
  return h('div', { class: 'grid2' },
    h('section', { class: 'card' },
      h('h2', null, 'About'), h('p', null, e.description || 'No description.'),
      h('ul', { class: 'terms' },
        h('li', null, `Open for ${DURATIONS.find(([v]) => v === e.durationSeconds)?.[1] ?? `${e.durationSeconds} seconds`}`),
        h('li', null, e.quorum ? `Quorum ${e.quorum}% (${needed} of ${e.registered} seats)` : 'No quorum'),
        h('li', null, e.abstain ? 'Voters may abstain' : 'No abstain option'),
        h('li', null, e.secret ? 'Secret ballot' : 'Opened before secret ballots')),
      e.phase === 'voting' && h('p', { class: 'big' }, 'Closes in ', countdown(e.closesAt, reload), h('br'), h('small', { class: 'muted' }, when(e.closesAt))),
      e.phase === 'closed' && h('p', null, 'Voting has ended. ', h('a', { href: `#/app/e/${e.id}/results` }, 'See the result')),
      e.you && e.phase === 'voting' && !e.you.hasVoted && h('a', { class: 'btn', href: `#/app/e/${e.id}/ballot` }, 'Vote now')),
    h('section', { class: 'card' },
      e.phase === 'setup' ? [
        h('h2', null, 'Before you open'),
        h('ul', { class: 'checks' }, checks.map(([ok, label]) => h('li', { class: ok ? 'done' : '' }, label))),
        openPanel(e, reload, checks),
      ] : [
        h('h2', null, 'Turnout'), ring(e.ballots, e.registered, `${e.ballots} of ${e.registered} seats`),
        e.quorum ? h('p', { class: 'center' }, e.ballots >= needed ? 'Quorum reached.' : `${needed - e.ballots} more needed for quorum.`) : null,
        organiser && e.phase === 'voting' && h('div', { class: 'actions center' },
          e.ballots === e.registered
            ? confirmAct('Close voting now', 'Press again to close', async () => { await api(`elections/${e.id}/close`, 'POST'); reload(); }, 'btn')
            : e.secret && act('Remind those yet to vote', async () => {
              const r = await api(`elections/${e.id}/remind`, 'POST');
              toast(`${r.reminded} reminded in their notices. ${r.unclaimed ? `${r.unclaimed} have not claimed a seat, so send their link again.` : ''}`);
            }, 'btn line')),
        organiser && e.phase === 'voting' && e.ballots < e.registered && h('p', { class: 'muted center' }, 'Early closing unlocks only when every seat has voted. Reminders appear in the app; no email is sent.'),
      ]),
    e.registered ? h('section', { class: 'card span' }, h('h2', null, 'The register'), chamberPanel(e)) : null,
    organiser && e.phase === 'setup' && h('section', { class: 'card span' }, h('h2', null, 'Rules and details'),
      form({}, details(e), 'Save changes', async (v) => { await api(`elections/${e.id}`, 'PATCH', read(v)); toast('Saved'); reload(); })),
    organiser && h('section', { class: 'card span' }, h('h2', null, 'Run it again'),
      h('p', null, 'Makes a new draft with the same rules, candidates and register, and a fresh invitation link for every seat.'),
      act('Duplicate election', async () => {
        const out = await api(`elections/${e.id}/duplicate`, 'POST');
        out.invites.forEach((i) => issued(out.id).set(i.id, i));
        toast('Copy created');
        go(out.invites.length ? `app/e/${out.id}/voters` : `app/e/${out.id}`);
      }, 'btn line')),
    organiser && e.phase !== 'voting' && h('section', { class: 'card span danger' }, h('h2', null, 'Delete'),
      h('p', null, 'Removes the election, its register, its ledger and its activity log. This cannot be undone.'),
      confirmAct('Delete election', 'Press again to delete', async () => { await api(`elections/${e.id}`, 'DELETE'); toast('Election deleted'); go('app/elections'); })));
}

const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function candidates(e, reload) {
  const editable = e.role === 'organiser' && e.phase === 'setup';
  return h('div', null,
    e.candidates.length ? h('ol', { class: 'candidates' }, e.candidates.map((c, i) => h('li', { class: 'card', style: `--i:${i}` },
      h('span', { class: 'portrait', 'aria-hidden': 'true' }, initials(c.name)),
      h('div', null, h('h3', null, c.name), h('p', null, c.statement || h('span', { class: 'muted' }, 'No statement.'))),
      editable && confirmAct('Remove', 'Confirm', async () => { await api(`elections/${e.id}/candidates/${c.id}`, 'DELETE'); reload(); }, 'btn line small'))))
      : h('p', { class: 'muted' }, 'No candidates yet.'),
    editable && h('section', { class: 'card narrow-card' }, h('h2', null, 'Add a candidate'),
      form({}, [field('Name', 'name', { required: true, maxlength: 80 }), field('Statement', 'statement', { tag: 'textarea', rows: 2, maxlength: 400 })], 'Add candidate',
        async (v) => { await api(`elections/${e.id}/candidates`, 'POST', v); reload(); })));
}

const inviteUrl = (code) => `${location.origin}/#/join/${code}`;

/** One row per voter: "Name", "Name, email" or a CSV export with those two columns. */
export function parseVoters(input) {
  const out = [];
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [];
    let cell = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (quoted && line[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
      else if (!quoted && /[,;\t]/.test(ch)) { cells.push(cell); cell = ''; }
      else cell += ch;
    }
    cells.push(cell);
    const parts = cells.map((c) => c.trim());
    if (!out.length && /^(full )?name$/i.test(parts[0]) && /e-?mail/i.test(parts[1] ?? '')) continue;
    const angle = /^(.*?)<([^<>]+)>$/.exec(parts[0]);
    const name = angle ? angle[1].trim() || angle[2] : parts[0];
    const mail = angle ? angle[2].trim() : parts.slice(1).find((p) => p.includes('@')) ?? '';
    out.push({ name, email: mail });
  }
  return out;
}

function importer(e, reload) {
  const area = h('textarea', { rows: 6, 'aria-label': 'Voters, one per line', placeholder: 'Priya Nair, priya@example.org\nTom Becker\n…' });
  const preview = h('p', { class: 'muted', 'aria-live': 'polite' });
  const error = h('p', { class: 'error', role: 'alert' });
  const count = () => {
    const list = parseVoters(area.value);
    preview.textContent = list.length ? `${list.length} ${list.length === 1 ? 'seat' : 'seats'}, ${list.filter((v) => v.email).length} locked to an email` : '';
  };
  area.addEventListener('input', () => { error.textContent = ''; count(); });
  const file = h('input', { type: 'file', accept: '.csv,.txt,text/csv', 'aria-label': 'Import a CSV file', onchange: async (ev) => {
    const chosen = ev.target.files[0];
    if (!chosen) return;
    if (chosen.size > 100_000) { error.textContent = 'That file is too large for a register of 200 seats.'; return; }
    area.value = await chosen.text();
    count();
  } });
  return h('section', { class: 'card' }, h('h2', null, 'Add voters'),
    h('p', { class: 'muted' }, 'One person per line: a name, optionally followed by a comma and their email. A seat with an email can only be claimed by an account using it.'),
    area, h('label', { class: 'field file' }, h('span', null, 'Or import a CSV with name and email columns'), file), preview, error,
    h('div', { class: 'actions' },
      act('Create invitations', async () => {
        const list = parseVoters(area.value);
        if (!list.length) { error.textContent = 'Enter at least one voter.'; return; }
        try {
          const out = await api(`elections/${e.id}/voters`, 'POST', { voters: list });
          out.invites.forEach((i) => issued(e.id).set(i.id, i));
          reload();
        } catch (err) { error.textContent = err.message; }
      }),
      !e.you && act('Add myself as a voter', async () => { await api(`elections/${e.id}/voters/me`, 'POST'); reload(); }, 'btn line')));
}

function slips(e, list) {
  return h('div', { class: 'slips' }, list.map((i) => h('article', null,
    h('p', { class: 'overline' }, 'Invitation to vote'), h('h3', null, e.title),
    h('p', null, 'For ', h('b', null, i.label), i.email ? ` (${i.email})` : ''),
    h('p', null, 'Open this address, sign in and claim your seat. The link works once; do not pass it on.'),
    h('code', null, inviteUrl(i.code)))));
}

function voters(e, reload) {
  const draft = e.phase === 'setup';
  const fresh = [...issued(e.id).values()];
  const search = h('input', { type: 'search', placeholder: 'Find a seat by name or email', 'aria-label': 'Find a seat' });
  const state = h('select', { 'aria-label': 'Filter seats' }, [['', 'All seats'], ['open', 'Unclaimed'], ['claimed', 'Claimed, not voted'], ['voted', 'Voted']].map(([v, l]) => h('option', { value: v }, l)));
  const body = h('tbody');
  const kind = (v) => (v.hasVoted ? 'voted' : v.claimedBy ? 'claimed' : 'open');
  const draw = () => {
    const found = e.voters.filter((v) => `${v.label} ${v.email ?? ''} ${v.claimedEmail ?? ''}`.toLowerCase().includes(search.value.toLowerCase()) && (!state.value || kind(v) === state.value));
    body.replaceChildren(...(found.length ? found.map((v) => h('tr', null,
      h('td', null, v.label, v.email && h('small', { class: 'muted' }, v.email)),
      h('td', null, v.claimedBy ? [v.claimedBy, h('small', { class: 'muted' }, v.claimedEmail)] : h('span', { class: 'muted' }, 'Not yet')),
      h('td', null, v.hasVoted ? h('span', { class: 'chip maroon' }, 'Voted') : h('span', { class: 'muted' }, 'No')),
      h('td', { class: 'right' },
        !v.claimedBy && !v.hasVoted && act('New link', async () => { const i = await api(`elections/${e.id}/voters/${v.id}/reissue`, 'POST'); issued(e.id).set(i.id, i); reload(); }, 'btn line small'),
        draft && confirmAct('Remove', 'Confirm', async () => { await api(`elections/${e.id}/voters/${v.id}`, 'DELETE'); issued(e.id).delete(v.id); reload(); }, 'btn line small'))))
      : [h('tr', null, h('td', { colspan: 4, class: 'muted' }, 'No seat matches.'))]));
  };
  search.addEventListener('input', draw);
  state.addEventListener('change', draw);
  draw();
  const unclaimed = e.voters.filter((v) => !v.claimedBy && !v.hasVoted).length;
  const register = () => download(`register-${e.id}.csv`, csv([['seat', 'reserved email', 'claimed by', 'claimed email', 'voted'],
    ...e.voters.map((v) => [v.label, v.email, v.claimedBy, v.claimedEmail, v.hasVoted ? 'yes' : 'no'])]), 'text/csv');
  return h('div', null,
    fresh.length > 0 && h('section', { class: 'card fresh' },
      h('h2', null, 'New invitation links'),
      h('p', null, 'Send each person their own link. They are shown now and not stored, so copy, download or print them before you leave. No email is sent for you.'),
      h('ul', { class: 'links' }, fresh.map((i) => h('li', null, h('b', null, i.label), h('code', null, inviteUrl(i.code)),
        act('Copy', () => copy(inviteUrl(i.code), 'Link copied'), 'btn line small')))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => download('invitations.csv', csv([['seat', 'email', 'invitation link'], ...fresh.map((i) => [i.label, i.email, inviteUrl(i.code)])]), 'text/csv') }, 'Download CSV'),
        h('button', { class: 'btn line', type: 'button', onclick: () => { document.body.classList.add('print-slips'); print(); setTimeout(() => document.body.classList.remove('print-slips'), 500); } }, 'Print invitation slips')),
      slips(e, fresh)),
    e.voters.length ? h('section', { class: 'card' },
      h('div', { class: 'section-head' }, h('h2', null, `Register, ${e.voters.length} ${e.voters.length === 1 ? 'seat' : 'seats'}`),
        h('div', { class: 'actions' },
          unclaimed > 0 && confirmAct(`New links for ${unclaimed} unclaimed`, 'Old links stop working. Press again', async () => {
            const out = await api(`elections/${e.id}/voters/reissue`, 'POST');
            out.invites.forEach((i) => issued(e.id).set(i.id, i));
            reload();
          }, 'btn line small'),
          h('button', { class: 'btn line small', type: 'button', onclick: register }, 'Export register'))),
      h('div', { class: 'filters' }, search, state),
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, ['Seat', 'Claimed by', 'Voted', ''].map((t) => h('th', null, t)))), body)))
      : h('p', { class: 'muted' }, 'No seats yet.'),
    draft && importer(e, reload));
}

function receiptPanel(e, receipt) {
  if (!receipt) {
    return h('div', { class: 'receipt' }, h('p', { class: 'stamp' }, 'Ballot cast'),
      h('p', null, 'Your seat has voted. A secret ballot’s receipt is not stored with your account, and this browser does not have a copy.'),
      h('a', { href: '#/verify' }, 'Check a receipt you saved'));
  }
  return h('div', { class: 'receipt' }, h('p', { class: 'stamp' }, 'Ballot cast'),
    h('h2', null, 'Your receipt'),
    h('p', null, e.secret ? 'Save it now. It is not stored with your account. A copy is saved on this device.' : 'Keep it. It is the proof that your ballot is in the ledger.'),
    h('code', null, receipt),
    h('div', { class: 'actions center' },
      act('Copy receipt', () => copy(receipt, 'Receipt copied')),
      h('button', { class: 'btn line', type: 'button', onclick: () => download(`receipt-${e.id}.txt`, `Ballotline receipt\n${e.title}\n${receipt}\n\nCheck it at ${location.origin}/#/verify/${receipt}\nAnyone with this receipt can see how the ballot was marked.\n`) }, 'Download'),
      h('a', { class: 'btn line', href: `#/verify/${receipt}` }, 'Check it'),
      e.secret && h('button', { class: 'linkbtn', type: 'button', onclick: (ev) => { keepReceipt(session.user.id, e.id, null); ev.target.replaceWith('Removed from this device.'); } }, 'Remove from this device')),
    e.secret && h('p', { class: 'muted small' }, 'Anyone you give this receipt to can see how you voted.'));
}

function ballot(e) {
  const done = e.you.hasVoted;
  if (!done && e.phase !== 'voting') return h('p', { class: 'muted' }, e.phase === 'setup' ? 'The ballot opens when the organiser starts voting.' : 'Voting closed before you cast a ballot.');
  const stageEl = h('div', { class: 'three urn-3d', role: 'img', 'aria-label': done ? 'Your ballot is in the box' : 'Your ballot paper waiting above the ballot box' }, h('p', { class: 'fallback' }, done ? 'Your ballot is in the box.' : 'Mark your paper beside this.'));
  let box3d;
  scene(stageEl, 'urnDrop', { done }).then((v) => { box3d = v; });
  const side = h('div', { class: 'ballot-side' });
  const wrap = h('div', { class: 'ballot-grid' }, side, stageEl);
  if (done) {
    side.append(h('section', { class: 'card' }, receiptPanel(e, e.you.receipt ?? receiptFor(session.user.id, e.id))));
    return wrap;
  }
  const error = h('p', { class: 'error', role: 'alert' });
  const options = [...e.candidates, ...(e.abstain ? [{ id: 'abstain', name: 'Abstain', statement: 'Count me present without backing anyone.' }] : [])];
  const paper = h('form', { class: 'paper', onsubmit: (ev) => ev.preventDefault() });
  const confirm = h('div', { class: 'confirm', hidden: true });
  const review = h('button', { class: 'btn', type: 'button', onclick: () => {
    const choice = paper.querySelector('input:checked');
    if (!choice) { error.textContent = 'Mark one box first.'; return; }
    const picked = options.find((o) => o.id === choice.value);
    paper.hidden = true;
    confirm.hidden = false;
    confirm.replaceChildren(
      h('p', { class: 'overline' }, 'Check before you post it'),
      h('h2', null, picked.id === 'abstain' ? 'You are abstaining' : `Your mark is for ${picked.name}`),
      h('p', null, 'A ballot cannot be changed or withdrawn once it is in the box.'),
      h('div', { class: 'actions' },
        act('Cast ballot', async () => {
          const out = await api(`elections/${e.id}/vote`, 'POST', { candidateId: picked.id });
          e.you.hasVoted = true;
          keepReceipt(session.user.id, e.id, out.receipt);
          box3d?.cast();
          confirm.replaceChildren(receiptPanel(e, out.receipt));
        }),
        h('button', { class: 'btn line', type: 'button', onclick: () => { confirm.hidden = true; paper.hidden = false; } }, 'Change my mark')));
  } }, 'Review ballot');
  paper.append(h('p', { class: 'paper-head' }, h('span', null, 'Ballot paper'), h('span', null, `Seat ${e.you.seat}`)), h('h2', null, e.title),
    h('fieldset', null, h('legend', null, 'Mark one box only'),
      options.map((c) => h('label', null, h('span', null, h('b', null, c.name), c.statement && h('small', null, c.statement)), h('input', { type: 'radio', name: 'c', value: c.id, onchange: () => { error.textContent = ''; } })))),
    error, review, h('small', { class: 'muted' }, 'Secret ballot: your choice is stored on a paper that carries no name, seat or time. Whoever runs this service is trusted with it: this is not a public blockchain.'));
  if (!e.secret) paper.querySelector('small.muted:last-child').textContent = 'This election was opened before secret ballots: your choice is recorded against a pseudonymous address. The count runs on this service, not on a public blockchain.';
  side.append(paper, confirm);
  return wrap;
}

function results(e) {
  if (e.phase !== 'closed') {
    return h('section', { class: 'card sealed' }, h('h2', null, 'The count is sealed'),
      h('p', null, e.phase === 'setup' ? 'Results appear after voting closes.' : `${e.ballots} of ${e.registered} ballots are in. The tally is released when voting closes.`),
      e.phase === 'voting' && h('p', { class: 'big' }, countdown(e.closesAt, () => render({ keepScroll: true }))));
  }
  return h('div', null, resultBody(e.results),
    h('div', { class: 'actions' },
      h('a', { class: 'btn', href: `#/results/${e.id}` }, 'Declaration of result'),
      act('Copy public result link', () => copy(`${location.origin}/#/results/${e.id}`, 'Link copied'), 'btn line'),
      act('Export CSV', () => download(`result-${e.id}.csv`, csv([['candidate', 'votes', 'elected'],
        ...e.results.names.map((n, i) => [n, e.results.tally[i], e.results.winners.includes(i) ? 'yes' : 'no']),
        ['Abstained', e.results.abstained, ''], ['Seats', e.results.registered, ''], ['Ballots', e.results.ballots, ''], ['Quorum %', e.results.quorum, e.results.quorumMet ? 'met' : 'not met']]), 'text/csv'), 'btn line')));
}

async function ledger(e) {
  if (e.phase !== 'closed') return h('section', { class: 'card sealed' }, h('h2', null, 'Published at close'), h('p', null, 'The ledger is released when voting closes, so that no running tally can be read from it.'));
  const record = await api(`public/${e.id}`);
  const inspector = h('pre', { class: 'inspect', tabindex: 0 }, JSON.stringify(record.ledger.at(-1), null, 2));
  const el = h('div', { class: 'three chain-3d', role: 'img', 'aria-label': `${record.ledger.length} linked ledger entries` }, h('p', { class: 'fallback' }, 'Entries are listed below.'));
  let handle;
  const pick = (i) => { inspector.textContent = JSON.stringify(record.ledger[i], null, 2); handle?.select(i); };
  scene(el, 'chain', record.ledger, pick).then((v) => { handle = v; });
  return h('div', null,
    h('p', { class: 'muted' }, 'Drag to look along the chain, or press a block to read it.'), el, inspector,
    h('div', { class: 'actions' }, act('Download ledger', () => download(`ledger-${e.id}.json`, JSON.stringify(record, null, 2), 'application/json'))),
    h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, ['#', 'Call', 'Hash'].map((t) => h('th', null, t)))),
      h('tbody', null, record.ledger.map((r) => h('tr', null, h('td', null, r.seq),
        h('td', null, h('button', { class: 'linkbtn', type: 'button', onclick: () => { pick(r.seq); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }, r.method)),
        h('td', { class: 'mono' }, `${r.hash.slice(0, 18)}…`)))))));
}

async function log(e) {
  const list = await api(`elections/${e.id}/audit`);
  const stamp = (a) => when(new Date(a.at) / 1000);
  return h('section', { class: 'card' },
    h('div', { class: 'section-head' }, h('h2', null, 'Activity log'),
      h('button', { class: 'btn line small', type: 'button', onclick: () => download(`activity-${e.id}.csv`, csv([['time', 'who', 'action', 'detail'], ...list.map((a) => [new Date(a.at).toISOString(), a.actor, a.action, a.detail])]), 'text/csv') }, 'Export CSV')),
    h('p', { class: 'muted' }, 'Setup and running of this election. Ballots are never logged, to keep them secret.'),
    list.length ? h('ol', { class: 'timeline' }, list.map((a, i) => h('li', { style: `--i:${Math.min(i, 12)}` },
      h('time', null, stamp(a)), h('div', null, h('b', null, a.action), h('span', null, [a.actor, a.detail !== a.actor && a.detail].filter(Boolean).join(' · ')))))) : h('p', null, 'Nothing recorded for this election.'));
}

export async function activity() {
  const list = await api('notices');
  if (list.some((n) => !n.read)) await api('notices/read', 'POST');
  return shell('app/activity', 'Notices', null, list.length
    ? h('ul', { class: 'activity' }, list.map((n, i) => h('li', { class: n.read ? '' : 'new', style: `--i:${i}` },
      h('a', { href: `#/app/e/${n.electionId}` }, n.text), h('time', null, when(new Date(n.createdAt) / 1000)))))
    : h('div', { class: 'empty card' }, h('h2', null, 'Nothing yet'), h('p', null, 'Seat claims, openings, reminders and results will be listed here.')));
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
