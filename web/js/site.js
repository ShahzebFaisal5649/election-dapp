// Public pages: landing, method, verification, contract workbench, sign in, invitations.
import { h, api, form, field, toast, when, copy } from './ui.js';
import { session, go, scene, signOut, openPalette, onLeave } from './app.js';

export const mark = () => h('a', { class: 'mark', href: '#/' }, h('img', { src: '/favicon.svg', alt: '', width: 28, height: 28 }), 'Ballotline');

export function page(...content) {
  return h('div', { class: 'public' },
    h('header', { class: 'top' }, mark(),
      h('nav', { 'aria-label': 'Main' },
        h('a', { href: '#/security' }, 'Method'),
        h('a', { href: '#/verify' }, 'Verify'),
        h('a', { href: '#/contract' }, 'Contract'),
        h('button', { class: 'link hide-s', type: 'button', onclick: openPalette, 'aria-label': 'Search (Ctrl K)' }, 'Search'),
        session.user
          ? h('a', { class: 'btn small', href: '#/app' }, 'Open workspace')
          : [h('a', { href: '#/signin' }, 'Sign in'), h('a', { class: 'btn small hide-s', href: '#/signup' }, 'Create account')])),
    h('main', { id: 'main' }, content),
    h('footer', { class: 'foot' },
      h('div', null, mark(), h('p', null, 'Elections for boards, clubs, committees and classrooms.')),
      h('nav', { 'aria-label': 'Footer' },
        h('a', { href: '#/security' }, 'Method and limits'), h('a', { href: '#/verify' }, 'Verify a ballot'),
        h('a', { href: '#/contract' }, 'Contract workbench'),
        h('a', { href: 'https://github.com/ShahzebFaisal5649/election-dapp', rel: 'noopener' }, 'Source code'))));
}

const threeD = (cls, name, label, fallback, ...args) => {
  const el = h('div', { class: `three ${cls}`, role: 'img', 'aria-label': label }, h('p', { class: 'fallback' }, fallback));
  scene(el, name, ...args);
  return el;
};

export function landing() {
  const step = (n, title, body) => h('li', { 'data-reveal': true }, h('b', null, n), h('h3', null, title), h('p', null, body));
  return page(
    h('section', { class: 'hero' },
      h('div', { class: 'hero-copy' },
        h('h1', null, 'Hold the vote. ', h('em', null, 'Keep the record.')),
        h('p', { class: 'lede' }, 'Ballotline runs board, club and committee elections with rules written in a Solidity contract: a fixed register, one ballot per seat, and no tally until voting ends.'),
        h('div', { class: 'actions' },
          h('a', { class: 'btn', href: session.user ? '#/app/new' : '#/signup' }, 'Start an election'),
          h('a', { class: 'btn ghost', href: '#/verify' }, 'Check a receipt')),
        session.offline && h('p', { class: 'notice' }, session.offline)),
      threeD('hero-3d', 'hero', 'A ballot box with marked ballots dropping into it', 'Ballots go into a sealed box.')),
    h('section', { class: 'band' },
      h('h2', { 'data-reveal': true }, 'From register to result'),
      h('ol', { class: 'steps' },
        step('01', 'Draw up the ballot', 'Name the election, add candidates and their statements, and choose how long voting stays open.'),
        step('02', 'Issue the seats', 'Each voter gets a single-use invitation link. Once voting opens, the register is frozen.'),
        step('03', 'Voters cast once', 'Every accepted ballot returns a receipt. A second attempt from the same seat is rejected by the contract.'),
        step('04', 'Publish and check', 'At the deadline the tally and full ledger are released. Anyone can re-run it in their own browser.'))),
    h('section', { class: 'split' },
      h('div', { 'data-reveal': true },
        h('h2', null, 'The organiser cannot bend the rules'),
        h('p', null, 'The same contract that counts the ballots also limits the person running the election.'),
        h('a', { href: '#/security' }, 'Read the method and its limits')),
      h('dl', { class: 'rules' },
        [['Register after opening', 'Refused. No seats can be added once ballots are arriving.'],
          ['Closing early while ahead', 'Refused unless every registered voter has already voted.'],
          ['A second ballot', 'Refused. Each address is marked the moment it votes.'],
          ['Peeking at the count', 'The service releases no tally until the contract reports the election closed.'],
          ['Editing history', 'Each ledger entry carries the hash of the one before, so receipts stop matching.']]
          .map(([t, d]) => h('div', { 'data-reveal': true }, h('dt', null, t), h('dd', null, d))))),
    h('section', { class: 'band code' },
      h('div', { 'data-reveal': true },
        h('h2', null, 'Read the rule that stops double voting'),
        h('p', null, 'No summary stands in for the code. Run it yourself, without a wallet, in the contract workbench.'),
        h('a', { class: 'btn', href: '#/contract' }, 'Open the workbench')),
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
      h('h2', null, 'Your next AGM, without the shoebox of paper slips.'),
      h('a', { class: 'btn', href: session.user ? '#/app/new' : '#/signup' }, 'Start an election')));
}

export function security() {
  const block = (title, ...body) => h('section', { 'data-reveal': true }, h('h2', null, title), body);
  return page(h('article', { class: 'prose' },
    h('h1', null, 'Method and limits'),
    block('How a ballot is counted',
      h('p', null, 'Each election is one instance of Election.sol. The service executes it in an Ethereum virtual machine and stores every accepted call in an ordered, hash-chained ledger. Replaying that ledger rebuilds the exact same state.'),
      h('p', null, 'The service is not a public blockchain. You are trusting the operator to keep the database, and the ledger and receipts are what let you catch a change. The same contract can be deployed to an Ethereum network with the script in the repository.')),
    block('What you can check yourself',
      h('ul', null,
        h('li', null, 'Keep your receipt. If your ballot were removed or altered, it would no longer be found.'),
        h('li', null, 'After close, download the ledger and replay it in your browser from the Verify page.'),
        h('li', null, 'Compare the number of ballots with the number of people who say they voted.'))),
    block('What this does not protect against',
      h('ul', null,
        h('li', null, 'Ballots are pseudonymous, not secret. The ledger shows which address chose which candidate, and the operator of the database can link an address to an account.'),
        h('li', null, 'The organiser issues invitations, so could claim an unused seat themselves. The voter register shows which account claimed each seat.'),
        h('li', null, 'Nothing here can stop someone watching a voter vote. Do not use it for public office or any election where coercion is a risk.'))),
    block('Accounts',
      h('p', null, 'Passwords are stored as salted scrypt hashes. Sessions are random tokens in an HttpOnly cookie, and only their hashes are kept. Sign-in attempts are rate limited.'))));
}

export function verify(prefill) {
  const receiptOut = h('div', { class: 'result', 'aria-live': 'polite' });
  const recordOut = h('div', { class: 'result', 'aria-live': 'polite' });
  async function checkRecord(record) {
    recordOut.replaceChildren(h('p', { class: 'muted' }, 'Replaying the contract in your browser…'));
    const { replay } = await import('./engine.bundle.js');
    const chain = await replay(record.id, record.ledger);
    const last = record.ledger.at(-1);
    const state = await chain.state(Math.max(Math.floor(Date.now() / 1000), last.time));
    recordOut.replaceChildren(
      h('p', { class: 'stamp' }, 'Ledger intact'),
      h('h3', null, record.title),
      h('p', null, `${record.ledger.length} entries re-executed. ${state.ballots} of ${state.registered} registered voters cast a ballot.`),
      h('table', null, h('thead', null, h('tr', null, h('th', null, 'Candidate'), h('th', null, 'Votes'))),
        h('tbody', null, state.candidates.map((c) => h('tr', { class: state.winners.includes(c.id) ? 'won' : null }, h('td', null, c.name), h('td', { class: 'mono' }, c.votes))))));
  }
  const failed = (error) => recordOut.replaceChildren(h('p', { class: 'error' },
    error.code === 'LedgerTampered' ? `Integrity check failed at entry ${error.details[0]}. This ledger has been altered.` : error.message || 'That file is not a Ballotline ledger.'));
  const file = h('input', { type: 'file', accept: '.json,application/json', onchange: async (e) => {
    try {
      const record = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(record.ledger) || !record.ledger.length) throw new Error('That file is not a Ballotline ledger.');
      await checkRecord(record);
    } catch (error) { failed(error); }
  } });
  const receipt = form({ class: 'inline' }, field('Receipt', 'hash', { required: true, value: prefill, placeholder: '0x…', class: 'mono', spellcheck: 'false' }), 'Find ballot', async ({ hash }) => {
    receiptOut.replaceChildren();
    const found = await api(`receipts/${encodeURIComponent(hash.trim())}`);
    receiptOut.replaceChildren(h('p', { class: 'stamp' }, 'Ballot found'),
      h('p', null, `Entry ${found.position} in the ledger of “${found.title}”, recorded ${when(found.time)}.`),
      found.phase === 'closed'
        ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => { try { await checkRecord(await api(`public/${found.electionId}`)); recordOut.scrollIntoView({ block: 'center' }); } catch (error) { failed(error); } } }, 'Replay this election')
        : h('p', { class: 'muted' }, 'The full ledger is released when voting closes.'));
  });
  if (prefill?.length && !prefill.startsWith('0x')) api(`public/${prefill}`).then(checkRecord).catch(failed);
  return page(h('div', { class: 'narrow' },
    h('h1', null, 'Verify'),
    h('p', { class: 'lede' }, 'Look up a receipt, or replay a downloaded ledger on your own machine.'),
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
      localStorage.setItem(BENCH, JSON.stringify(entries));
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
  const act = (label, run) => h('button', { class: 'btn ghost small', type: 'button', onclick: run }, label);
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
    h('h1', null, title), h('p', { class: 'lede' }, lede),
    session.offline && h('p', { class: 'notice' }, session.offline),
    form({}, [
      isNew && field('Your name', 'name', { required: true, autocomplete: 'name', maxlength: 80 }),
      field('Email', 'email', { required: true, type: 'email', autocomplete: 'email' }),
      field('Password', 'password', { required: true, type: 'password', autocomplete: isNew ? 'new-password' : 'current-password', minlength: isNew ? 10 : null }, isNew && 'At least 10 characters.'),
    ], title, async (values) => {
      session.user = (await api(path, 'POST', values)).user;
      const after = sessionStorage.getItem('after');
      sessionStorage.removeItem('after');
      go(after || 'app');
    }),
    h('p', null, isNew ? ['Already registered? ', h('a', { href: '#/signin' }, 'Sign in')] : ['New here? ', h('a', { href: '#/signup' }, 'Create an account')])));
}

export async function join(code) {
  const info = await api(`invites/${code}`);
  const claim = async () => {
    try {
      const { electionId } = await api(`invites/${code}/claim`, 'POST');
      toast('Seat claimed');
      go(`app/e/${electionId}`);
    } catch (error) { toast(error.message, true); }
  };
  return page(h('div', { class: 'auth' },
    h('p', { class: 'muted' }, 'You are invited to vote'),
    h('h1', null, info.title),
    info.description && h('p', null, info.description),
    h('p', { class: 'seat' }, 'Seat: ', h('b', null, info.seat)),
    info.mine ? h('a', { class: 'btn', href: `#/app/e/${info.electionId}` }, 'Go to your ballot')
      : info.claimed ? h('p', { class: 'notice' }, 'This invitation has already been used. If that was not you, tell the organiser.')
        : session.user ? h('button', { class: 'btn', type: 'button', onclick: claim }, 'Claim this seat')
          : h('div', { class: 'actions' },
            h('a', { class: 'btn', href: '#/signup', onclick: () => sessionStorage.setItem('after', `join/${code}`) }, 'Create account to vote'),
            h('a', { class: 'btn ghost', href: '#/signin', onclick: () => sessionStorage.setItem('after', `join/${code}`) }, 'Sign in'))));
}

export const missing = () => page(h('div', { class: 'auth' }, h('h1', null, 'Page not found'), h('p', null, 'That address does not lead anywhere.'), h('a', { class: 'btn', href: '#/' }, 'Back to the start')));
export const problem = (error) => page(h('div', { class: 'auth' }, h('h1', null, error.status === 404 ? 'Not found' : 'That did not load'),
  h('p', { class: 'error' }, error.message), h('a', { class: 'btn', href: session.user ? '#/app' : '#/' }, 'Go back')));
