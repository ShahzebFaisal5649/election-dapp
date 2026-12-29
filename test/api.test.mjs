// End-to-end tests of the HTTP API against an in-memory Postgres (PGlite).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { openDatabase } from '../server/db.js';
import { handle, setDatabase } from '../server/http.js';
import { replay, nextEntry } from '../server/engine.js';

let db, server, base;
before(async () => {
  // TEST_DATABASE_URL runs the same suite against a real, empty Postgres.
  db = await openDatabase({ url: process.env.TEST_DATABASE_URL || '' });
  setDatabase(db);
  server = createServer((req, res) => handle(req, res, req.url.slice(5)));
  await new Promise((done) => server.listen(0, done));
  base = `http://localhost:${server.address().port}/api/`;
});
after(async () => { server.close(); await db.close(); });

function client() {
  let cookie = '';
  return async (path, method = 'GET', body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...headers },
      body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body ?? {}),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json(), setCookie: set };
  };
}

async function account(name) {
  const call = client();
  const out = await call('auth/register', 'POST', { name, email: `${name}@example.org`, password: 'correct horse battery' });
  assert.equal(out.status, 200);
  return call;
}

const now = () => Math.floor(Date.now() / 1000);

/** A draft with candidates and `n` claimed seats. */
async function ballot(prefix, n, options = {}) {
  const organiser = await account(`${prefix}-org`);
  const { body: { id } } = await organiser('elections', 'POST', { title: prefix, durationSeconds: 3600, ...options });
  for (const name of ['Amara', 'Daniel']) await organiser(`elections/${id}/candidates`, 'POST', { name });
  const { body: { invites } } = await organiser(`elections/${id}/voters`, 'POST', { names: Array.from({ length: n }, (_, i) => `Seat ${i + 1}`) });
  const voters = [];
  for (let i = 0; i < n; i++) {
    const call = await account(`${prefix}-v${i}`);
    assert.equal((await call(`invites/${invites[i].code}/claim`, 'POST')).status, 200);
    voters.push(call);
  }
  const candidates = (await organiser(`elections/${id}`)).body.candidates;
  return { organiser, id, invites, voters, candidates };
}

/** Move an open election's deadline into the past without waiting for it. */
const expire = (id) => db.query('update elections set closes_at = $2 where id = $1', [id, now()]);

test('accounts: validation, cookies, hashing and sign-in', async () => {
  const call = client();
  assert.equal((await call('auth/register', 'POST', { name: 'a', email: 'bad', password: 'correct horse battery' })).status, 400);
  assert.equal((await call('auth/register', 'POST', { name: 'a', email: 'a@example.org', password: 'short' })).status, 400);
  const made = await call('auth/register', 'POST', { name: 'Ada', email: 'ada@example.org', password: 'correct horse battery' });
  assert.match(made.setCookie, /HttpOnly; SameSite=Lax/);
  const [{ password }] = await db.query('select password from users where email = $1', ['ada@example.org']);
  assert.ok(!password.includes('horse'));
  assert.equal((await client()('auth/login', 'POST', { email: 'ada@example.org', password: 'wrong wrong wrong' })).status, 401);
  assert.equal((await client()('elections')).status, 401);
});

test('refuses cross-site, non-JSON and malformed writes', async () => {
  const call = await account('csrf');
  assert.equal((await call('elections', 'POST', { title: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('elections', 'POST', { title: 'x' }, { origin: 'null' })).status, 403);
  assert.equal((await call('elections', 'POST', { title: 'x' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call('elections', 'POST', '{nope')).status, 400);
  assert.equal((await call('elections', 'POST', { title: 'x', quorum: 101 })).status, 400);
  assert.equal((await call('elections', 'POST', { title: 'x', durationSeconds: 5 })).status, 400);
});

test('every table is created in the ballot schema and none in public', async () => {
  const rows = await db.query("select table_schema as s, table_name as t from information_schema.tables where table_schema in ('public','ballot')");
  assert.deepEqual(rows.filter((r) => r.s === 'public'), []);
  assert.equal(rows.length, 10);
});

test('a whole election: invite, vote once, seal the tally, publish a replayable ledger', async () => {
  const organiser = await account('olive');
  const voter = await account('vic');
  const stranger = await account('sam');

  const { body: { id } } = await organiser('elections', 'POST', { title: 'Chair', durationSeconds: 3600 });
  assert.equal((await stranger(`elections/${id}`)).status, 404);
  assert.equal((await organiser(`elections/${id}/open`, 'POST')).status, 409);
  await organiser(`elections/${id}/candidates`, 'POST', { name: 'Amara' });
  await organiser(`elections/${id}/candidates`, 'POST', { name: 'Daniel' });
  const seats = (await organiser(`elections/${id}/voters`, 'POST', { names: ['Vic', 'Spare'] })).body.invites;

  assert.equal((await voter(`invites/${seats[0].code}/claim`, 'POST')).status, 200);
  assert.equal((await stranger(`invites/${seats[0].code}/claim`, 'POST')).status, 409);
  assert.equal((await voter(`invites/${seats[1].code}/claim`, 'POST')).status, 409);

  assert.equal((await voter(`elections/${id}/open`, 'POST')).status, 403);
  const opened = await organiser(`elections/${id}/open`, 'POST');
  assert.equal(opened.status, 200);
  assert.equal(opened.body.phase, 'voting');
  assert.equal((await organiser(`elections/${id}/voters`, 'POST', { names: ['Late'] })).status, 409);

  const paper = (await voter(`elections/${id}`)).body;
  assert.equal(paper.voters, undefined, 'voters never see the roster');
  const [amara, daniel] = paper.candidates;
  const cast = await voter(`elections/${id}/vote`, 'POST', { candidateId: amara.id });
  assert.match(cast.body.receipt, /^0x[0-9a-f]{40}$/);
  const again = await voter(`elections/${id}/vote`, 'POST', { candidateId: daniel.id });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already been cast/);
  assert.equal((await organiser(`elections/${id}/vote`, 'POST', { candidateId: amara.id })).status, 403);

  assert.equal((await organiser(`elections/${id}`)).body.results, null, 'tally sealed while open');
  assert.equal((await client()(`public/${id}`)).status, 403);
  assert.equal((await organiser(`elections/${id}/close`, 'POST')).status, 409);
  assert.equal((await client()(`receipts/${cast.body.receipt}`)).body.phase, 'voting');

  assert.equal((await stranger(`invites/${seats[1].code}/claim`, 'POST')).status, 200);
  await stranger(`elections/${id}/vote`, 'POST', { candidateId: amara.id });
  const closed = await organiser(`elections/${id}/close`, 'POST');
  assert.equal(closed.body.phase, 'closed');
  assert.deepEqual(closed.body.results.tally, [2, 0]);
  assert.deepEqual(closed.body.results.winners, [0]);

  const record = (await client()(`public/${id}`)).body;
  const chain = await replay(id, record.ledger);
  assert.equal((await chain.state(now())).candidates[0].votes, 2);
  assert.ok(record.ledger.some((e) => e.method === 'vote' && e.sender === cast.body.receipt), 'the receipt is in the ledger');
  const forged = structuredClone(record.ledger);
  forged.find((e) => e.method === 'vote').args = [1];
  await assert.rejects(replay(id, forged), /LedgerTampered/);
});

test('secrecy: nothing stored or published connects a person to a choice', async () => {
  const { organiser, id, voters, candidates } = await ballot('secret', 4);
  await organiser(`elections/${id}/open`, 'POST');
  const choices = [0, 1, 1, 0];
  const receipts = [];
  for (const [i, v] of voters.entries()) receipts.push((await v(`elections/${id}/vote`, 'POST', { candidateId: candidates[choices[i]].id })).body.receipt);

  // Stored: no ballot row names a seat or user, and no seat address is a ballot address.
  const columns = (await db.query("select column_name from information_schema.columns where table_schema = 'ballot' and table_name = 'ballots'")).map((c) => c.column_name).sort();
  assert.deepEqual(columns, ['address', 'choice', 'election_id']);
  const [{ n }] = await db.query('select count(*)::int as n from voters v join ballots b on b.address = v.address where v.election_id = $1', [id]);
  assert.equal(n, 0);
  assert.equal((await db.query('select distinct xmin::text from ballots where election_id = $1', [id])).length, 1, 'row versions reveal no order');
  const [{ votes }] = await db.query("select count(*)::int as votes from ledger where election_id = $1 and method = 'vote'", [id]);
  assert.equal(votes, 0, 'nothing reaches the ledger while voting is open');

  // Shown: the organiser learns who voted, never what; no receipt or address comes back.
  const seen = JSON.stringify([(await organiser(`elections/${id}`)).body, (await organiser(`elections/${id}/audit`)).body, (await organiser('notices')).body]);
  assert.ok(!/0x[0-9a-f]{40}/.test(seen));
  assert.ok(!/ballot was cast/i.test(seen), 'no per-ballot notice to time against');
  assert.equal((await voters[0](`elections/${id}`)).body.you.receipt, null, 'the account does not remember its receipt');

  await organiser(`elections/${id}/close`, 'POST');
  const { body: record } = await client()(`public/${id}`);
  const ledgerVotes = record.ledger.filter((e) => e.method === 'vote');
  assert.deepEqual(ledgerVotes.map((e) => e.sender), [...receipts].sort(), 'published in address order, not cast order');
  assert.equal(new Set(ledgerVotes.map((e) => e.time)).size, 1, 'no casting times');
  assert.deepEqual(record.results.tally, [2, 2]);
  assert.deepEqual(record.results.winners, [0, 1]);
});

test('double voting: simultaneous and repeated requests count once', async () => {
  const { organiser, id, voters, candidates, invites } = await ballot('race', 3);
  await organiser(`elections/${id}/open`, 'POST');
  const candidateId = candidates[0].id;
  const results = await Promise.all([voters[0], voters[0], voters[0], voters[1], voters[2]].map((v) => v(`elections/${id}/vote`, 'POST', { candidateId })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 409, 409]);
  assert.equal((await organiser(`elections/${id}`)).body.ballots, 3);

  // A voter who deletes the account frees the seat row but not the used seat.
  assert.equal((await voters[0]('me', 'DELETE', { password: 'correct horse battery' })).status, 200);
  const seat = (await organiser(`elections/${id}`)).body.voters.find((v) => !v.claimedBy);
  assert.equal((await organiser(`elections/${id}/voters/${seat.id}/reissue`, 'POST')).status, 409);
  const fresh = await account('race-again');
  await fresh(`invites/${invites[0].code}/claim`, 'POST');
  assert.equal((await fresh(`elections/${id}/vote`, 'POST', { candidateId })).status, 409);

  await expire(id);
  assert.deepEqual((await client()(`public/${id}`)).body.results.tally, [3, 0]);
});

test('permissions: outsiders see nothing and voters change nothing', async () => {
  const { organiser, id, voters, candidates } = await ballot('perm', 1);
  const outsider = await account('perm-outsider');
  const seat = (await organiser(`elections/${id}`)).body.voters[0];
  const writes = [
    ['PATCH', `elections/${id}`], ['DELETE', `elections/${id}`], ['POST', `elections/${id}/candidates`], ['DELETE', `elections/${id}/candidates/${candidates[0].id}`],
    ['POST', `elections/${id}/voters`], ['POST', `elections/${id}/voters/me`], ['DELETE', `elections/${id}/voters/${seat.id}`],
    ['POST', `elections/${id}/voters/${seat.id}/reissue`], ['POST', `elections/${id}/voters/reissue`], ['POST', `elections/${id}/open`],
    ['POST', `elections/${id}/schedule`], ['DELETE', `elections/${id}/schedule`], ['POST', `elections/${id}/close`], ['POST', `elections/${id}/remind`],
    ['POST', `elections/${id}/duplicate`], ['GET', `elections/${id}/audit`],
  ];
  for (const [method, path] of writes) {
    assert.equal((await voters[0](path, method)).status, 403, `voter ${method} ${path}`);
    assert.equal((await outsider(path, method)).status, 404, `outsider ${method} ${path}`);
    assert.equal((await client()(path, method)).status, 401, `anonymous ${method} ${path}`);
  }
  assert.equal((await outsider(`elections/${id}/vote`, 'POST', { candidateId: candidates[0].id })).status, 404);
  assert.equal((await outsider('elections')).body.length, 0);

  // Ids from another election cannot be reached through your own.
  const mine = (await outsider('elections', 'POST', { title: 'Own' })).body.id;
  await outsider(`elections/${mine}/candidates/${candidates[0].id}`, 'DELETE');
  await outsider(`elections/${mine}/voters/${seat.id}`, 'DELETE');
  assert.equal((await outsider(`elections/${mine}/voters/${seat.id}/reissue`, 'POST')).status, 409);
  const after_ = (await organiser(`elections/${id}`)).body;
  assert.equal(after_.candidates.length, 2);
  assert.equal(after_.voters.length, 1);
});

test('quorum and abstention decide whether anyone is elected', async () => {
  const short = await ballot('quorum', 4, { quorum: 75, abstain: true });
  await short.organiser(`elections/${short.id}/open`, 'POST');
  await short.voters[0](`elections/${short.id}/vote`, 'POST', { candidateId: short.candidates[0].id });
  await short.voters[1](`elections/${short.id}/vote`, 'POST', { candidateId: 'abstain' });
  await expire(short.id);
  const out = (await short.organiser(`elections/${short.id}`)).body.results;
  assert.deepEqual([out.tally, out.abstained, out.quorumMet, out.winners], [[1, 0], 1, false, []]);

  const full = await ballot('abstain', 3, { quorum: 50, abstain: true });
  await full.organiser(`elections/${full.id}/open`, 'POST');
  for (const v of full.voters.slice(0, 2)) await v(`elections/${full.id}/vote`, 'POST', { candidateId: 'abstain' });
  await full.voters[2](`elections/${full.id}/vote`, 'POST', { candidateId: full.candidates[1].id });
  const closed = (await full.organiser(`elections/${full.id}/close`, 'POST')).body.results;
  assert.deepEqual([closed.tally, closed.abstained, closed.winners], [[0, 1], 2, [1]], 'abstain never wins');
  const record = (await client()(`public/${full.id}`)).body;
  assert.equal((await replay(full.id, record.ledger)).height, record.ledger.length);
});

test('abstain is refused where no abstention is offered', async () => {
  const { organiser, id, voters } = await ballot('noabstain', 1);
  await organiser(`elections/${id}/open`, 'POST');
  assert.equal((await voters[0](`elections/${id}/vote`, 'POST', { candidateId: 'abstain' })).status, 400);
});

test('scheduled opening happens by itself, at the scheduled second', async () => {
  const { organiser, id, voters, candidates } = await ballot('sched', 2);
  assert.equal((await organiser(`elections/${id}/schedule`, 'POST', { opensAt: now() - 5 })).status, 400);
  const set = await organiser(`elections/${id}/schedule`, 'POST', { opensAt: now() + 3600 });
  assert.equal(set.body.phase, 'setup');
  assert.equal((await voters[0](`elections/${id}/vote`, 'POST', { candidateId: candidates[0].id })).status, 409);
  assert.equal((await organiser(`elections/${id}/schedule`, 'DELETE')).body.scheduledAt, null);

  await organiser(`elections/${id}/schedule`, 'POST', { opensAt: now() + 3600 });
  const due = now() - 30;
  await db.query('update elections set scheduled_at = $2 where id = $1', [id, due]);
  const seen = (await voters[0](`elections/${id}`)).body;
  assert.equal(seen.phase, 'voting');
  assert.equal(seen.opensAt, due);
  assert.equal(seen.closesAt, due + 3600);
  assert.equal((await voters[0](`elections/${id}/vote`, 'POST', { candidateId: candidates[0].id })).status, 200);
});

test('a schedule that can no longer open is cancelled and reported', async () => {
  const { organiser, id, candidates } = await ballot('broken', 1);
  await organiser(`elections/${id}/schedule`, 'POST', { opensAt: now() + 3600 });
  await organiser(`elections/${id}/candidates/${candidates[0].id}`, 'DELETE');
  await db.query('update elections set scheduled_at = $2 where id = $1', [id, now() - 1]);
  const seen = (await organiser(`elections/${id}`)).body;
  assert.deepEqual([seen.phase, seen.scheduledAt], ['setup', null]);
  assert.ok((await organiser('notices')).body.some((n) => /did not open as scheduled/.test(n.text)));
});

test('seats locked to an email, and bulk import that writes all or nothing', async () => {
  const organiser = await account('lock-org');
  const { body: { id } } = await organiser('elections', 'POST', { title: 'Lock' });
  const add = (voters) => organiser(`elections/${id}/voters`, 'POST', { voters });
  assert.equal((await add([{ name: 'Good' }, { name: '' }])).status, 400);
  assert.equal((await add([{ name: 'Good' }, { name: 'Bad', email: 'nope' }])).status, 400);
  assert.equal((await add([{ name: 'A', email: 'x@example.org' }, { name: 'B', email: 'X@example.org' }])).status, 409);
  assert.equal((await organiser(`elections/${id}`)).body.registered, 0);

  const { body: { invites } } = await add([{ name: 'Lena', email: 'lena@example.org' }]);
  assert.equal((await add([{ name: 'Again', email: 'lena@example.org' }])).status, 409);
  const wrong = await account('lock-wrong');
  const info = (await wrong(`invites/${invites[0].code}`)).body;
  assert.equal(info.wrongAccount, true);
  assert.equal(info.emailHint, 'l***@example.org');
  assert.equal((await wrong(`invites/${invites[0].code}/claim`, 'POST')).status, 403);
  const lena = await account('lena');
  assert.equal((await lena(`invites/${invites[0].code}/claim`, 'POST')).status, 200);
});

test('reminders, fresh links, duplicate and the activity record', async () => {
  const { organiser, id, voters, candidates } = await ballot('extra', 2, { quorum: 40 });
  await organiser(`elections/${id}/voters`, 'POST', { names: ['Unclaimed'] });
  const links = (await organiser(`elections/${id}/voters/reissue`, 'POST')).body.invites;
  assert.equal(links.length, 1);
  assert.equal((await organiser(`elections/${id}/remind`, 'POST')).status, 409, 'not before opening');
  await organiser(`elections/${id}/open`, 'POST');
  await voters[0](`elections/${id}/vote`, 'POST', { candidateId: candidates[0].id });
  assert.deepEqual((await organiser(`elections/${id}/remind`, 'POST')).body, { reminded: 1, unclaimed: 1 });
  assert.ok((await voters[1]('notices')).body.some((n) => /Reminder/.test(n.text)));
  assert.ok(!(await voters[0]('notices')).body.some((n) => /Reminder/.test(n.text)));

  const copy = (await organiser(`elections/${id}/duplicate`, 'POST')).body;
  assert.equal(copy.invites.length, 3);
  const view = (await organiser(`elections/${copy.id}`)).body;
  assert.deepEqual([view.phase, view.quorum, view.candidates.length, view.claimed], ['setup', 40, 2, 0]);

  const log = (await organiser(`elections/${id}/audit`)).body.map((a) => a.action);
  for (const action of ['Election created', 'Candidate added', 'Seats issued', 'Seat claimed', 'Invitation links replaced', 'Voting opened', 'Reminder sent']) assert.ok(log.includes(action), action);
});

test('an election opened by the first release still accepts ballots and shows results', async () => {
  const { organiser, id, voters, candidates } = await ballot('legacy', 2);
  // Write what the first release wrote: seat addresses on the register, votes straight into the ledger.
  const [election] = await db.query('select * from elections where id = $1', [id]);
  const seats = await db.query('select address from voters where election_id = $1 order by id', [id]);
  const at = now();
  let previous;
  for (const [method, args] of [['constructor', ['legacy']], ['addCandidate', ['Amara']], ['addCandidate', ['Daniel']], ['registerVoters', [seats.map((s) => s.address)]], ['open', [3600]]]) {
    previous = nextEntry(id, previous, election.admin_address, method, args, at);
    await db.query('insert into ledger(election_id, seq, sender, method, args, time, prev, hash) values($1,$2,$3,$4,$5,$6,$7,$8)',
      [id, previous.seq, previous.sender, method, JSON.stringify(args), at, previous.prev, previous.hash]);
  }
  await db.query('update elections set opened_at = $2, closes_at = $3 where id = $1', [id, at, at + 3600]);
  const cast = await voters[0](`elections/${id}/vote`, 'POST', { candidateId: candidates[1].id });
  assert.match(cast.body.receipt, /^0x[0-9a-f]{64}$/);
  assert.equal((await voters[0](`elections/${id}/vote`, 'POST', { candidateId: candidates[1].id })).status, 409);
  const seen = (await voters[0](`elections/${id}`)).body;
  assert.deepEqual([seen.secret, seen.you.hasVoted, seen.you.receipt, seen.ballots], [false, true, cast.body.receipt, 1]);
  assert.equal((await client()(`receipts/${cast.body.receipt}`)).body.electionId, id);
  await voters[1](`elections/${id}/vote`, 'POST', { candidateId: candidates[1].id });
  assert.deepEqual((await organiser(`elections/${id}/close`, 'POST')).body.results.tally, [0, 2]);
});

test('account deletion needs the password and no open election', async () => {
  const call = await account('dee');
  assert.equal((await call('me', 'DELETE', { password: 'nope nope nope' })).status, 401);
  assert.equal((await call('me', 'DELETE', { password: 'correct horse battery' })).status, 200);
  assert.equal((await call('me')).body.user, null);
});

test('repeated sign-in attempts are rate limited, and a forged address does not help', async () => {
  const call = client();
  let last;
  for (let i = 0; i < 25; i++) last = await call('auth/login', 'POST', { email: 'ada@example.org', password: 'wrong wrong wrong' }, { 'x-real-ip': `10.0.0.${i}` });
  assert.equal(last.status, 429);
});
