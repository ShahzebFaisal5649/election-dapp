// Public pages: landing, method, verification, public result, contract workbench, sign in, invitations.
import { h, api, form, field, toast, when, copy, download, trustNote } from './ui.js';
import { session, go, scene, openPalette } from './app.js';

export const mark = () => h('a', { class: 'mark', href: '#/' }, h('img', { src: '/favicon.svg', alt: '', width: 30, height: 30 }), h('span', null, 'Ballotline'));

const current = (path) => (location.hash.replace(/^#\/?/, '').startsWith(path) ? 'page' : null);
export function page(...content) {
  const link = (to, label, cls) => h('a', { href: `#/${to}`, 'aria-current': current(to), class: cls }, label);
  return h('div', { class: 'public' },
    h('header', { class: 'banner' }, mark(),
      h('nav', { 'aria-label': 'Main' },
        link('security', 'Secrecy'), link('verify', 'Verify'), link('contract', 'Contract'),
        h('button', { class: 'navbtn hide-s', type: 'button', onclick: openPalette, 'aria-label': 'Search (Ctrl K)' }, 'Search'),
        session.user
          ? h('a', { class: 'btn invert small', href: '#/app' }, 'Workspace')
          : [link('signin', 'Sign in'), h('a', { class: 'btn invert small hide-s', href: '#/signup' }, 'Create account')])),
    h('main', { id: 'main' }, content),
    h('footer', { class: 'foot' },
      h('div', null, mark(), h('p', null, 'Elections for boards, clubs, committees and classrooms.')),
      h('nav', { 'aria-label': 'Footer' },
        h('a', { href: '#/security' }, 'Secrecy and limits'), h('a', { href: '#/verify' }, 'Verify a ballot'),
        h('a', { href: '#/contract' }, 'Contract workbench'),
        h('a', { href: 'https://github.com/ShahzebFaisal5649/election-dapp', rel: 'noopener' }, 'Source code'))));
}

export const threeD = (cls, name, label, fallback, ...args) => {
  const el = h('div', { class: `three ${cls}`, role: 'img', 'aria-label': label }, h('p', { class: 'fallback' }, fallback));
  scene(el, name, ...args);
  return el;
};

/* ---- Results, shared by the election screen and the public certificate ---- */
export function verdict(r) {
  if (!r.ballots) return 'No ballots were cast.';
  if (!r.quorumMet) return 'Quorum not met. No one is elected.';
  if (!r.winners.length) return 'Every ballot abstained. No one is elected.';
  const names = r.winners.map((i) => r.names[i]);
  return names.length > 1 ? `Tie between ${names.join(' and ')}.` : `${names[0]} is elected.`;
}
const pct = (n, of) => (of ? Math.round((n / of) * 100) : 0);

export function resultBody(r) {
  const data = r.names.map((name, i) => ({ name, votes: r.tally[i], winner: r.winners.includes(i) }));
  const valid = r.tally.reduce((s, v) => s + v, 0);
  const label = data.map((d) => `${d.name}: ${d.votes} votes`).join(', ');
  return [
    h('p', { class: 'verdict' }, verdict(r)),
    h('dl', { class: 'figures' },
      [['Turnout', `${pct(r.ballots, r.registered)}%`, `${r.ballots} of ${r.registered} seats`],
        ['Quorum', r.quorum ? `${r.quorum}%` : 'None', r.quorum ? (r.quorumMet ? 'Met' : 'Not met') : 'No minimum turnout'],
        ['Votes for candidates', String(valid), r.abstained ? `${r.abstained} abstained` : 'No abstentions']]
        .map(([t, v, s]) => h('div', null, h('dt', null, t), h('dd', null, v), h('dd', { class: 'muted' }, s)))),
    threeD('tally-3d', 'tally', `Counting table. ${label}`, 'The table below has the full count.', data),
    h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Candidate'), h('th', null, 'Votes'), h('th', null, 'Share of votes'))),
      h('tbody', null, [...data].sort((a, b) => b.votes - a.votes).map((d) => h('tr', { class: d.winner ? 'won' : null },
        h('td', null, d.name, d.winner && h('span', { class: 'chip maroon' }, r.winners.length > 1 ? 'Tied first' : 'Elected')),
        h('td', { class: 'mono' }, d.votes),
        h('td', null, h('div', { class: 'share' }, h('i', { style: `width:${pct(d.votes, valid) * 0.7}%` }), h('span', null, `${pct(d.votes, valid)}%`))))),
        r.abstained ? h('tr', { class: 'quiet' }, h('td', null, 'Abstained'), h('td', { class: 'mono' }, r.abstained), h('td', null, 'Counts towards turnout only')) : null))),
  ];
}

export async function publicResults(id) {
  const record = await api(`public/${id}`);
  const head = record.ledger.at(-1).hash;
  const link = `${location.origin}/#/results/${id}`;
  return page(h('div', { class: 'result-page' },
    h('article', { class: 'certificate' },
      h('header', null, h('img', { src: '/favicon.svg', alt: '', width: 46, height: 46 }),
        h('div', null, h('p', { class: 'overline' }, 'Declaration of result'), h('h1', null, record.title))),
      record.description && h('p', { class: 'muted' }, record.description),
      h('p', { class: 'period' }, `Voting ran from ${when(record.opensAt)} to ${when(record.closesAt)}. Organised by ${record.organiser}.`),
      resultBody(record.results),
      h('footer', null,
        h('p', null, 'Ledger head ', h('code', null, head)),
        h('p', { class: 'muted' }, `${record.ledger.length} entries, executed by Election.sol. ${record.secret ? 'Ballots are listed without names, times or casting order.' : 'This election predates secret ballots; its ledger lists ballots in casting order.'} Anyone can replay it from the Verify page.`),
        h('p', { class: 'muted' }, 'Counted by this service, not on a public blockchain. The result depends on trusting whoever runs it.'),
        h('div', { class: 'sign' }, h('span', null, 'Returning officer'), h('span', null, 'Date')))),
    h('div', { class: 'actions center' },
      h('button', { class: 'btn', type: 'button', onclick: () => print() }, 'Print or save as PDF'),
      h('button', { class: 'btn line', type: 'button', onclick: () => copy(link, 'Link copied') }, 'Copy result link'),
      h('button', { class: 'btn line', type: 'button', onclick: () => download(`ledger-${id}.json`, JSON.stringify(record, null, 2), 'application/json') }, 'Download ledger'),
      h('a', { class: 'btn line', href: `#/verify/${id}` }, 'Replay it yourself'))));
}

export function landing() {
  const step = (n, title, body) => h('li', { 'data-reveal': true, style: `--i:${n}` }, h('b', null, n), h('h3', null, title), h('p', null, body));
  const start = session.user ? '#/app/new' : '#/signup';
  return page(
    h('section', { class: 'hero' },
      threeD('hero-3d', 'hero', 'A polling table with a clear ballot box, ballot papers dropping into it and voting booths behind', 'Ballots go into a sealed box.'),
      h('div', { class: 'hero-copy' },
        h('h1', null, 'Secret ballot.', h('br'), 'Open count.'),
        h('p', { class: 'lede' }, 'Run a board, club or committee election with a fixed register, one ballot per seat and no tally until the poll closes.'),
        h('div', { class: 'actions' },
          h('a', { class: 'btn', href: start }, 'Start an election'),
          h('a', { class: 'btn line', href: '#/verify' }, 'Check a receipt')),
        trustNote(),
        session.offline && h('p', { class: 'notice' }, session.offline))),
    h('section', { class: 'stages' },
      h('h2', { 'data-reveal': true }, 'An election in four stages'),
      h('ol', null,
        step(1, 'Draw up the ballot', 'Candidates and their statements, an optional abstention, and the turnout needed for a valid result.'),
        step(2, 'Issue the seats', 'Paste or import your members. Each gets a one-use invitation link, which you can lock to their email.'),
        step(3, 'Open the poll', 'Now or at a set time. The register freezes and each voter casts once, in private.'),
        step(4, 'Declare the result', 'The count, a printable declaration and a ledger anyone can replay in their own browser.'))),
    h('section', { class: 'sheets' },
      h('div', { 'data-reveal': true, class: 'sheet private' },
        h('h2', null, 'What stays private'),
        h('dl', null,
          [['Your choice', 'No record joins your name or seat to the candidate you marked.'],
            ['When you voted', 'Published ballots carry no casting time and are not in casting order.'],
            ['The running count', 'Nobody, the organiser included, sees a tally while the poll is open.']].map(([t, d]) => [h('dt', null, t), h('dd', null, d)]))),
      h('div', { 'data-reveal': true, class: 'sheet public-sheet' },
        h('h2', null, 'What anyone can check'),
        h('dl', null,
          [['That your ballot counted', 'Your receipt is one line in the published ledger.'],
            ['That the totals add up', 'Replaying the ledger recounts it with the same contract.'],
            ['Who did what, and when', 'The organiser’s setup actions are recorded in an activity log.']].map(([t, d]) => [h('dt', null, t), h('dd', null, d)])))),
    h('section', { class: 'code' },
      h('div', { 'data-reveal': true },
        h('h2', null, 'The rules are code you can run'),
        h('p', null, 'A Solidity contract refuses a second ballot, a late voter and an early close while anyone is still to vote. Try to break it in the workbench, no wallet needed.'),
        h('a', { class: 'btn invert', href: '#/contract' }, 'Open the workbench'),
        h('p', { class: 'fine' }, 'The contract runs on this service, not on a public blockchain. ', h('a', { href: '#/security' }, 'What that means'), '.')),
      h('pre', { 'data-reveal': true, tabindex: 0 }, h('code', null, `function vote(uint256 candidateId) external inPhase(Phase.Voting) {
    if (!isRegistered[msg.sender]) revert NotRegistered();
    if (hasVoted[msg.sender]) revert AlreadyVoted();
    if (candidateId >= candidates.length) revert UnknownCandidate();
    hasVoted[msg.sender] = true;
    candidates[candidateId].votes += 1;
    ballotsCast += 1;
    emit BallotCast(msg.sender, candidateId, ballotsCast);
}`))),
    h('section', { class: 'closing', 'data-reveal': true },
      h('h2', null, 'Hold your next AGM vote here'),
      h('a', { class: 'btn', href: start }, 'Start an election')));
}

export function security() {
  const block = (title, ...body) => h('section', { 'data-reveal': true }, h('h2', null, title), body);
  return page(h('article', { class: 'prose' },
    h('h1', null, 'Secrecy, method and limits'),
    block('How a ballot stays secret',
      h('p', null, 'When voting opens, one blank ballot paper is created per seat, each with a random address that belongs to nobody. Casting marks your seat as voted and fills a random blank paper. The two records share nothing: no seat number, no name, no time.'),
      h('p', null, 'After the poll closes the filled papers are run through the contract in address order, which has nothing to do with the order they were cast in.')),
    block('How it is counted',
      h('p', null, 'Each election is one instance of Election.sol, executed in an Ethereum virtual machine by this service. Every accepted call is stored in a hash-chained ledger, and replaying the ledger rebuilds the same state. Quorum and abstention are applied to the contract’s totals by the service, and shown with them.')),
    block('What you can check yourself',
      h('ul', null,
        h('li', null, 'Keep your receipt. After close, your paper should be in the ledger, marked the way you marked it.'),
        h('li', null, 'Download the ledger and replay it in your browser from the Verify page.'),
        h('li', null, 'Compare the number of ballots with the number of people who say they voted.'))),
    block('What this does not protect against',
      h('ul', null,
        h('li', null, 'This is not a public blockchain. You trust whoever runs the service and its database. They could add or alter papers before the count, or watch votes arrive; your receipt is how an alteration to your own ballot would show.'),
        h('li', null, 'A receipt shows how that paper was marked. Anyone you hand it to can see your choice, so it cannot protect you from coercion or vote buying.'),
        h('li', null, 'Very small or unanimous elections reveal choices through the result itself.'),
        h('li', null, 'The organiser issues the invitations and could claim an unused seat. The register and activity log show which account holds each one. Email addresses are not verified.'),
        h('li', null, 'Do not use it for public office.'))),
    block('Accounts',
      h('p', null, 'Passwords are stored as salted scrypt hashes. Sessions are random tokens in an HttpOnly cookie, and only their hashes are kept. Sign-in attempts are rate limited.'))));
}

export function verify(prefill) {
  const receiptOut = h('div', { class: 'result', 'aria-live': 'polite' });
  const recordOut = h('div', { class: 'result', 'aria-live': 'polite' });
  async function checkRecord(record, receipt) {
    recordOut.replaceChildren(h('p', { class: 'muted' }, 'Replaying the contract in your browser…'));
    if (!Array.isArray(record?.ledger) || !record.ledger.length) throw new Error('That file is not a Ballotline ledger.');
    const { replay } = await import('./engine.bundle.js');
    const chain = await replay(record.id, record.ledger);
    const last = record.ledger.at(-1);
    const state = await chain.state(Math.max(Math.floor(Date.now() / 1000), last.time));
    const own = receipt && record.ledger.find((e) => e.method === 'vote' && (e.sender === receipt || e.hash === receipt));
    const shown = h('p', { class: 'muted' }, 'Anyone who can see this screen will see your choice.');
    recordOut.replaceChildren(
      h('p', { class: 'stamp' }, 'Ledger intact'),
      h('h3', null, record.title),
      h('p', null, `${record.ledger.length} entries re-executed. ${state.ballots} of ${state.registered} registered voters cast a ballot.`),
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'On the ballot'), h('th', null, 'Votes'))),
        h('tbody', null, state.candidates.map((c) => h('tr', null, h('td', null, c.name), h('td', { class: 'mono' }, c.votes)))))),
      own ? h('div', { class: 'own' },
        h('p', null, `Your ballot is entry ${own.seq} of this ledger.`),
        shown,
        h('button', { class: 'btn line small', type: 'button', onclick: (e) => { shown.textContent = `It was recorded for ${state.candidates[own.args[0]].name}.`; e.target.remove(); } }, 'Show how it was recorded'))
        : receipt ? h('p', { class: 'error' }, 'Your receipt is not in this ledger. Tell the organiser and keep the receipt.') : null);
  }
  const failed = (error) => recordOut.replaceChildren(h('p', { class: 'error' },
    error.code === 'LedgerTampered' ? `Integrity check failed at entry ${error.details[0]}. This ledger has been altered.`
      : error instanceof SyntaxError ? 'That file is not a Ballotline ledger.' : error.message || 'That file is not a Ballotline ledger.'));
  const file = h('input', { type: 'file', accept: '.json,application/json', onchange: async (e) => {
    try { await checkRecord(JSON.parse(await e.target.files[0].text())); } catch (error) { failed(error); }
  } });
  const isReceipt = prefill?.startsWith('0x');
  const receipt = form({}, field('Receipt', 'hash', { required: true, value: isReceipt ? prefill : '', placeholder: '0x…', class: 'mono', spellcheck: 'false', autocomplete: 'off' }), 'Find ballot', async ({ hash }) => {
    receiptOut.replaceChildren();
    recordOut.replaceChildren();
    const code = hash.trim().toLowerCase();
    const found = await api(`receipts/${encodeURIComponent(code)}`);
    receiptOut.replaceChildren(h('p', { class: 'stamp' }, 'Ballot found'),
      h('p', null, `A ballot with this receipt was cast in “${found.title}”.`),
      found.phase === 'closed'
        ? h('button', { class: 'btn line', type: 'button', onclick: async () => { try { await checkRecord(await api(`public/${found.electionId}`), code); recordOut.scrollIntoView({ block: 'center' }); } catch (error) { failed(error); } } }, 'Replay this election')
        : h('p', { class: 'muted' }, 'It will be counted, and the ledger released, when voting closes.'));
  });
  if (prefill && !isReceipt) api(`public/${prefill}`).then(checkRecord).catch(failed);
  return page(h('div', { class: 'narrow' },
    h('h1', null, 'Verify'),
    h('p', { class: 'lede' }, 'Look up your receipt, or replay a downloaded ledger on your own machine.'),
    h('section', { class: 'card' }, h('h2', null, 'Ballot receipt'), receipt, receiptOut),
    h('section', { class: 'card' }, h('h2', null, 'Ledger file'), h('label', { class: 'field' }, h('span', null, 'Ledger JSON downloaded from a closed election'), file), recordOut)));
}

/* ---- Contract workbench: the real contract, executed on this device ---- */
const BENCH = 'ballotline.bench';
const addr = (n) => '0x' + n.toString(16).padStart(40, '0');
const PEOPLE = ['Organiser', 'Voter A', 'Voter B', 'Voter C', 'Outsider'];

export async function contractLab() {
  const { replay, nextEntry, ContractError } = await import('./engine.bundle.js');
  let entries = [];
  try { entries = JSON.parse(localStorage.getItem(BENCH) || '[]'); } catch { /* start fresh */ }
  let chain = null;
  let skew = 0;
  const now = () => Math.floor(Date.now() / 1000) + skew;
  const log = h('ol', { class: 'log', 'aria-live': 'polite' });
  const stateBox = h('div', { class: 'card' });
  const holder = h('div', { class: 'three chain-3d', role: 'img', 'aria-label': 'The ledger drawn as linked blocks' }, h('p', { class: 'fallback' }, 'Each call adds one block.'));
  const inspector = h('pre', { class: 'inspect', tabindex: 0 }, 'Select a block to read its entry.');
  let view = null;

  const draw = async () => {
    view?.then?.((v) => v?.dispose());
    holder.querySelector('canvas')?.remove();
    holder.hidden = !entries.length;
    view = entries.length ? scene(holder, 'chain', entries, (i) => { inspector.textContent = JSON.stringify(entries[i], null, 2); }) : null;
    if (!chain) { stateBox.replaceChildren(h('h2', null, 'Contract state'), h('p', { class: 'muted' }, 'Not deployed. Start with “Deploy contract”.')); return; }
    const s = await chain.state(now());
    stateBox.replaceChildren(h('h2', null, 'Contract state'),
      h('dl', { class: 'facts' },
        [['phase', s.phase], ['registered', s.registered], ['ballots', s.ballots], ['ledger entries', entries.length]].map(([k, v]) => h('div', null, h('dt', null, k), h('dd', { class: 'mono' }, v)))),
      h('ul', { class: 'bars' }, s.candidates.map((c) => h('li', null, h('span', null, c.name), h('b', { class: 'mono' }, c.votes)))),
      s.candidates.length ? '' : h('p', { class: 'muted' }, 'No candidates yet.'));
  };

  const line = (ok, text) => { log.prepend(h('li', { class: ok ? 'ok' : 'no' }, text)); };
  async function call(sender, method, args) {
    if (method !== 'constructor' && !chain) return line(false, 'Deploy the contract first.');
    const entry = nextEntry('bench', entries.at(-1), addr(sender + 1), method, args, now());
    const label = `${PEOPLE[sender]}: ${method}(${method === 'registerVoters' ? '3 addresses' : args.join(', ')})`;
    try {
      let gas;
      if (method === 'constructor') { chain = await replay('bench', [entry]); gas = Number(chain.gas); }
      else gas = (await chain.send(entry.sender, method, args, entry.time)).gas;
      entries.push(entry);
      try { localStorage.setItem(BENCH, JSON.stringify(entries)); } catch { /* not kept between visits */ }
      line(true, `${label} accepted, ${gas.toLocaleString()} gas`);
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
      line(false, `${label} reverted: ${error.code}`);
    }
    await draw();
  }

  const who = h('select', { 'aria-label': 'Send as' }, PEOPLE.map((p, i) => h('option', { value: i }, p)));
  const name = h('input', { 'aria-label': 'Candidate name', placeholder: 'Candidate name', maxlength: 60 });
  const pick = h('input', { 'aria-label': 'Candidate number', type: 'number', min: 0, value: '0' });
  const act = (label, run) => h('button', { class: 'btn line small', type: 'button', onclick: run }, label);
  const reset = () => { entries = []; chain = null; skew = 0; localStorage.removeItem(BENCH); log.replaceChildren(); inspector.textContent = 'Select a block to read its entry.'; draw(); };

  if (entries.length) {
    try {
      chain = await replay('bench', entries);
      skew = Math.max(0, entries.at(-1).time - Math.floor(Date.now() / 1000));
    } catch { entries = []; }
  }
  const el = page(h('div', { class: 'bench' },
    h('h1', null, 'Contract workbench'),
    h('p', { class: 'lede' }, 'Election.sol, compiled and executing on this device. No wallet, no gas money, nothing sent anywhere. Try to break a rule and read the revert.'),
    h('div', { class: 'bench-grid' },
      h('section', { class: 'card' }, h('h2', null, 'Calls'),
        h('label', { class: 'field' }, h('span', null, 'Send as'), who),
        h('div', { class: 'row' }, act('Deploy contract', () => (chain ? line(false, 'Already deployed. Reset to start again.') : call(Number(who.value), 'constructor', ['Workbench election'])))),
        h('div', { class: 'row' }, name, act('addCandidate', () => call(Number(who.value), 'addCandidate', [name.value]).then(() => { name.value = ''; }))),
        h('div', { class: 'row' }, act('registerVoters (A, B, C)', () => call(Number(who.value), 'registerVoters', [[addr(2), addr(3), addr(4)]])), act('open(1 hour)', () => call(Number(who.value), 'open', [3600]))),
        h('div', { class: 'row' }, pick, act('vote', () => call(Number(who.value), 'vote', [Number(pick.value) || 0])), act('close', () => call(Number(who.value), 'close', []))),
        h('div', { class: 'row' }, act('Move clock forward 1 hour', async () => { skew += 3601; line(true, 'Clock moved forward one hour.'); await draw(); }), act('Reset', reset)),
        h('h3', null, 'Results of your calls'), log),
      h('div', null, stateBox, holder, inspector))));
  await draw();
  return el;
}

export function signIn() { return auth('Sign in', 'Welcome back.', 'auth/login', false); }
export function signUp() { return auth('Create account', 'One account for organising and voting.', 'auth/register', true); }
function auth(title, lede, path, isNew) {
  if (session.user) { queueMicrotask(() => go('app')); }
  return page(h('div', { class: 'auth' },
    h('div', { class: 'card ticket' },
      h('h1', null, title), h('p', { class: 'lede' }, lede),
      session.offline && h('p', { class: 'notice' }, session.offline),
      form({}, [
        isNew && field('Your name', 'name', { required: true, autocomplete: 'name', maxlength: 80 }),
        field('Email', 'email', { required: true, type: 'email', autocomplete: 'email' }),
        field('Password', 'password', { required: true, type: 'password', autocomplete: isNew ? 'new-password' : 'current-password', minlength: isNew ? 10 : null }, isNew && 'At least 10 characters. There is no password reset, so keep it safe.'),
      ], title, async (values) => {
        session.user = (await api(path, 'POST', values)).user;
        const after = sessionStorage.getItem('after');
        sessionStorage.removeItem('after');
        go(after || 'app');
      }),
      h('p', null, isNew ? ['Already registered? ', h('a', { href: '#/signin' }, 'Sign in')] : ['New here? ', h('a', { href: '#/signup' }, 'Create an account')]))));
}

export async function join(code) {
  const info = await api(`invites/${code}`);
  const claim = async (e) => {
    e.target.disabled = true;
    try {
      const { electionId } = await api(`invites/${code}/claim`, 'POST');
      toast('Seat claimed');
      go(`app/e/${electionId}`);
    } catch (error) { toast(error.message, true); e.target.disabled = false; }
  };
  const after = () => sessionStorage.setItem('after', `join/${code}`);
  return page(h('div', { class: 'auth' }, h('div', { class: 'card ticket' },
    h('p', { class: 'overline' }, 'You are invited to vote'),
    h('h1', null, info.title),
    info.description && h('p', null, info.description),
    trustNote(),
    h('p', { class: 'seat' }, 'Seat: ', h('b', null, info.seat)),
    info.emailHint && !info.mine && !info.claimed && h('p', { class: 'muted' }, `This seat is reserved for ${info.emailHint}.`),
    info.mine ? h('a', { class: 'btn', href: `#/app/e/${info.electionId}` }, 'Go to your ballot')
      : info.claimed ? h('p', { class: 'notice' }, 'This invitation has already been used. If that was not you, tell the organiser.')
        : info.wrongAccount ? h('p', { class: 'notice' }, `You are signed in as ${session.user.email}. Sign out and use the reserved email address.`)
          : session.user ? h('button', { class: 'btn', type: 'button', onclick: claim }, 'Claim this seat')
            : h('div', { class: 'actions' },
              h('a', { class: 'btn', href: '#/signup', onclick: after }, 'Create account to vote'),
              h('a', { class: 'btn line', href: '#/signin', onclick: after }, 'Sign in')))));
}

export const missing = () => page(h('div', { class: 'auth' }, h('div', { class: 'card ticket' }, h('h1', null, 'Page not found'), h('p', null, 'That address does not lead anywhere.'), h('a', { class: 'btn', href: '#/' }, 'Back to the start'))));
export const problem = (error) => page(h('div', { class: 'auth' }, h('div', { class: 'card ticket' }, h('h1', null, error.status === 404 ? 'Not found' : error.status === 403 ? 'Not yet published' : 'That did not load'),
  h('p', { class: 'error' }, error.message), h('a', { class: 'btn', href: session.user ? '#/app' : '#/' }, 'Go back'))));
