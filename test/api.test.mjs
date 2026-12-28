// End-to-end tests of the HTTP API against an in-memory Postgres (PGlite).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { openDatabase } from '../server/db.js';
import { handle, setDatabase } from '../server/http.js';
import { replay } from '../server/engine.js';

let db, server, base;
before(async () => {
  db = await openDatabase({ url: '' });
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
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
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

test('refuses cross-site and non-JSON writes', async () => {
  const call = await account('csrf');
  assert.equal((await call('elections', 'POST', { title: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('elections', 'POST', { title: 'x' }, { 'content-type': 'text/plain' })).status, 415);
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
  assert.equal(seats.length, 2);

  assert.equal((await voter(`invites/${seats[0].code}/claim`, 'POST')).status, 200);
  assert.equal((await stranger(`invites/${seats[0].code}/claim`, 'POST')).status, 409);
  assert.equal((await voter(`invites/${seats[1].code}/claim`, 'POST')).status, 409);

  assert.equal((await voter(`elections/${id}/open`, 'POST')).status, 403);
  const opened = await organiser(`elections/${id}/open`, 'POST');
  assert.equal(opened.status, 200);
  assert.equal(opened.body.phase, 'voting');
  assert.equal((await organiser(`elections/${id}/voters`, 'POST', { names: ['Late'] })).status, 409);

  const ballot = (await voter(`elections/${id}`)).body;
  assert.equal(ballot.voters, undefined, 'voters never see the roster');
  const [amara, daniel] = ballot.candidates;
  const cast = await voter(`elections/${id}/vote`, 'POST', { candidateId: amara.id });
  assert.match(cast.body.receipt, /^0x[0-9a-f]{64}$/);
  const again = await voter(`elections/${id}/vote`, 'POST', { candidateId: daniel.id });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already been cast/);
  assert.equal((await organiser(`elections/${id}/vote`, 'POST', { candidateId: amara.id })).status, 403);

  assert.equal((await organiser(`elections/${id}`)).body.results, null, 'tally sealed while open');
  assert.equal((await client()(`public/${id}`)).status, 403);
  assert.equal((await organiser(`elections/${id}/close`, 'POST')).status, 409);
  assert.equal((await client()(`receipts/${cast.body.receipt}`)).body.phase, 'voting');

  // The second seat is claimed and votes, after which early close is allowed.
  assert.equal((await stranger(`invites/${seats[1].code}/claim`, 'POST')).status, 200);
  await stranger(`elections/${id}/vote`, 'POST', { candidateId: amara.id });
  const closed = await organiser(`elections/${id}/close`, 'POST');
  assert.equal(closed.body.phase, 'closed');
  assert.deepEqual(closed.body.results, { tally: [2, 0], winners: [0] });

  const record = (await client()(`public/${id}`)).body;
  const chain = await replay(id, record.ledger);
  assert.equal((await chain.state(Math.floor(Date.now() / 1000))).candidates[0].votes, 2);
  const forged = structuredClone(record.ledger);
  forged.find((e) => e.method === 'vote').args = [1];
  await assert.rejects(replay(id, forged), /LedgerTampered/);
  assert.ok((await organiser('notices')).body.some((n) => /claimed the seat/.test(n.text)));
});

test('simultaneous ballots are all recorded, and a double click counts once', async () => {
  const organiser = await account('rita');
  const { body: { id } } = await organiser('elections/example', 'POST');
  const seats = (await organiser(`elections/${id}/voters`, 'POST', { names: ['a', 'b', 'c'] })).body.invites;
  const voters = [];
  for (const [i, seat] of seats.entries()) {
    const call = await account(`racer${i}`);
    await call(`invites/${seat.code}/claim`, 'POST');
    voters.push(call);
  }
  await organiser(`elections/${id}/open`, 'POST');
  const candidateId = (await voters[0](`elections/${id}`)).body.candidates[0].id;
  const results = await Promise.all([voters[0], voters[0], voters[1], voters[2]].map((v) => v(`elections/${id}/vote`, 'POST', { candidateId })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 409]);
  assert.equal((await organiser(`elections/${id}`)).body.ballots, 3);
});

test('account deletion needs the password and no open election', async () => {
  const call = await account('dee');
  assert.equal((await call('me', 'DELETE', { password: 'nope nope nope' })).status, 401);
  assert.equal((await call('me', 'DELETE', { password: 'correct horse battery' })).status, 200);
  assert.equal((await call('me')).body.user, null);
});

test('repeated sign-in attempts are rate limited', async () => {
  const call = client();
  let last;
  for (let i = 0; i < 25; i++) last = await call('auth/login', 'POST', { email: 'ada@example.org', password: 'wrong wrong wrong' });
  assert.equal(last.status, 429);
});
