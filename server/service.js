// Application rules around the contract: accounts, sessions, rosters, ledger.
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { replay, nextEntry, ContractError } from './engine.js';

const scryptAsync = promisify(scrypt);
export const SESSION_DAYS = 14;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => { throw new HttpError(status, message); };

const CONTRACT_MESSAGES = {
  NotAdmin: 'Only the organiser can do that.',
  WrongPhase: 'That is not possible at this stage of the election.',
  BadName: 'Names must be between 1 and 80 characters (titles up to 120).',
  DuplicateCandidate: 'Two candidates cannot have the same name.',
  TooManyCandidates: 'An election can have at most 20 candidates.',
  NeedTwoCandidates: 'Add at least two candidates before opening voting.',
  NoVoters: 'Add at least one voter before opening voting.',
  BadDuration: 'Voting must last between 1 minute and 90 days.',
  NotRegistered: 'You are not on the voter register for this election.',
  AlreadyVoted: 'A ballot has already been cast from your seat.',
  UnknownCandidate: 'That candidate is not on the ballot.',
  CannotCloseEarly: 'Voting can only be closed early once every registered voter has voted.',
  LedgerTampered: 'The stored ledger failed its integrity check.',
};

const id = (bytes = 9) => randomBytes(bytes).toString('base64url');
const newAddress = () => '0x' + randomBytes(20).toString('hex');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const now = () => Math.floor(Date.now() / 1000);

function text(value, label, max, min = 1) {
  if (typeof value !== 'string') fail(400, `${label} is required.`);
  const clean = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (clean.length < min) fail(400, min > 1 ? `${label} must be at least ${min} characters.` : `${label} is required.`);
  if (clean.length > max) fail(400, `${label} must be ${max} characters or fewer.`);
  return clean;
}
const email = (value) => {
  const clean = text(value, 'Email', 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) fail(400, 'Enter a valid email address.');
  return clean;
};
const password = (value) => {
  if (typeof value !== 'string' || value.length < 10 || value.length > 200) fail(400, 'Passwords need at least 10 characters.');
  return value;
};
const duration = (value) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 60 || n > 90 * 86400) fail(400, CONTRACT_MESSAGES.BadDuration);
  return n;
};

async function hashPassword(plain) {
  const salt = randomBytes(16);
  const key = await scryptAsync(plain, salt, 32);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}
async function checkPassword(plain, stored) {
  const [salt, key] = stored.split(':');
  const candidate = await scryptAsync(String(plain ?? ''), Buffer.from(salt, 'hex'), 32);
  return timingSafeEqual(candidate, Buffer.from(key, 'hex'));
}
// Compared against when the email is unknown, so both paths take as long.
const DUMMY = `${'0'.repeat(32)}:${'0'.repeat(64)}`;

export function createService(db) {
  const one = async (sql, params) => (await db.query(sql, params))[0];
  const chains = new Map(); // electionId -> { length, head, chain }

  async function limit(key, max, seconds) {
    const t = now();
    const row = await one(
      `insert into rate_limits(key, hits, resets_at) values($1, 1, $2)
       on conflict(key) do update set
         hits = case when rate_limits.resets_at <= $3 then 1 else rate_limits.hits + 1 end,
         resets_at = case when rate_limits.resets_at <= $3 then $2 else rate_limits.resets_at end
       returning hits`,
      [key, t + seconds, t]);
    if (row.hits > max) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  }

  async function startSession(userId) {
    const token = id(32);
    await db.query(`insert into sessions(token_hash, user_id, expires_at) values($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha(token), userId]);
    await db.query('delete from sessions where expires_at < now()');
    return token;
  }

  const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email });

  const notify = (userId, electionId, message) =>
    db.query('insert into notices(user_id, election_id, text) values($1, $2, $3)', [userId, electionId, message]);

  const ledgerRows = async (electionId) =>
    (await db.query('select seq, sender, method, args, time, prev, hash from ledger where election_id = $1 order by seq', [electionId]))
      .map((r) => ({ ...r, time: Number(r.time), args: JSON.parse(r.args) }));

  async function chainFor(electionId, entries) {
    const head = entries.at(-1)?.hash;
    const cached = chains.get(electionId);
    if (cached && cached.head === head && cached.length === entries.length) return cached.chain;
    const chain = await replay(electionId, entries);
    if (chains.size > 50) chains.clear();
    chains.set(electionId, { head, length: entries.length, chain });
    return chain;
  }

  // Apply calls to the contract, then store them. A rejected call stores nothing;
  // a concurrent writer makes the insert collide, and we retry on fresh state.
  async function transact(electionId, calls, after) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const entries = await ledgerRows(electionId);
      const added = [];
      try {
        let chain = entries.length ? await chainFor(electionId, entries) : null;
        chains.delete(electionId); // the cached state is about to move ahead of the database
        for (const call of calls) {
          const entry = nextEntry(electionId, added.at(-1) ?? entries.at(-1), call.sender, call.method, call.args, now());
          if (!chain) chain = await replay(electionId, [entry]);
          else await chain.send(entry.sender, entry.method, entry.args, entry.time);
          added.push(entry);
        }
        await db.tx(async (q) => {
          for (const e of added) {
            await q('insert into ledger(election_id, seq, sender, method, args, time, prev, hash) values($1,$2,$3,$4,$5,$6,$7,$8)',
              [electionId, e.seq, e.sender, e.method, JSON.stringify(e.args), e.time, e.prev, e.hash]);
          }
          if (after) await after(q, added);
        });
        chains.set(electionId, { head: added.at(-1).hash, length: entries.length + added.length, chain });
        return added;
      } catch (error) {
        chains.delete(electionId);
        if (error instanceof ContractError) fail(409, CONTRACT_MESSAGES[error.code] ?? 'The contract rejected that action.');
        if (error.code !== '23505') throw error;
      }
    }
    fail(409, 'The ledger is busy. Try again.');
  }

  const phaseOf = (e) => {
    if (!e.opened_at) return 'setup';
    return e.closed_at || now() >= Number(e.closes_at) ? 'closed' : 'voting';
  };

  async function load(electionId, user) {
    const election = await one('select * from elections where id = $1', [electionId]);
    const seat = election && await one('select * from voters where election_id = $1 and user_id = $2', [electionId, user.id]);
    const owner = election?.owner_id === user.id;
    if (!election || (!owner && !seat)) fail(404, 'Election not found.');
    return { election, seat, owner };
  }
  async function owned(electionId, user, { draft = false } = {}) {
    const found = await load(electionId, user);
    if (!found.owner) fail(403, CONTRACT_MESSAGES.NotAdmin);
    if (draft && found.election.opened_at) fail(409, 'The ballot is locked once voting has opened.');
    return found;
  }

  async function view(electionId, user) {
    const { election, seat, owner } = await load(electionId, user);
    const phase = phaseOf(election);
    const candidates = await db.query('select id, name, statement, position from candidates where election_id = $1 order by position', [electionId]);
    const roster = await db.query(
      `select v.id, v.label, v.address, v.claimed_at, u.name as claimed_by, u.email as claimed_email
       from voters v left join users u on u.id = v.user_id where v.election_id = $1 order by v.label, v.id`, [electionId]);
    const entries = await ledgerRows(electionId);
    const voted = new Set(entries.filter((e) => e.method === 'vote').map((e) => e.sender));
    const out = {
      id: election.id,
      title: election.title,
      description: election.description,
      durationSeconds: election.duration_seconds,
      phase,
      opensAt: election.opened_at ? Number(election.opened_at) : null,
      closesAt: election.closes_at ? Number(election.closes_at) : null,
      role: owner ? 'organiser' : 'voter',
      registered: roster.length,
      ballots: voted.size,
      candidates: candidates.map(({ id: cid, name, statement }) => ({ id: cid, name, statement })),
      you: seat ? { seat: seat.label, hasVoted: voted.has(seat.address), receipt: entries.find((e) => e.method === 'vote' && e.sender === seat.address)?.hash ?? null } : null,
      results: null,
    };
    if (owner) {
      out.voters = roster.map((v) => ({ id: v.id, label: v.label, claimedBy: v.claimed_by, claimedEmail: v.claimed_email, hasVoted: voted.has(v.address) }));
    }
    // Tallies stay sealed until the contract reports the election closed.
    if (phase === 'closed') {
      const chain = await chainFor(electionId, entries);
      const state = await chain.state(Math.max(now(), Number(election.closes_at)));
      out.results = { tally: state.candidates.map((c) => c.votes), winners: state.winners };
    }
    return out;
  }

  async function addSeat(q, electionId, label) {
    const code = id(12);
    const seatId = id();
    await q('insert into voters(id, election_id, label, address, invite_hash) values($1,$2,$3,$4,$5)', [seatId, electionId, label, newAddress(), sha(code)]);
    return { id: seatId, label, code };
  }

  async function insertElection(user, { title, description, durationSeconds }) {
    const eid = id();
    await db.query('insert into elections(id, owner_id, title, description, duration_seconds, admin_address) values($1,$2,$3,$4,$5,$6)',
      [eid, user.id, title, description, durationSeconds, newAddress()]);
    return eid;
  }

  return {
    limit,

    async userForToken(token) {
      if (!token) return null;
      return (await one('select u.* from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()', [sha(token)])) ?? null;
    },

    async register(body) {
      const name = text(body.name, 'Name', 80);
      const address = email(body.email);
      const hash = await hashPassword(password(body.password));
      const uid = id();
      try {
        await db.query('insert into users(id, email, name, password) values($1,$2,$3,$4)', [uid, address, name, hash]);
      } catch (error) {
        if (error.code === '23505') fail(409, 'An account with that email already exists.');
        throw error;
      }
      return { user: { id: uid, name, email: address }, token: await startSession(uid) };
    },

    async login(body) {
      const address = email(body.email);
      const user = await one('select * from users where email = $1', [address]);
      const ok = await checkPassword(body.password, user?.password ?? DUMMY);
      if (!user || !ok) fail(401, 'Email or password is not correct.');
      return { user: publicUser(user), token: await startSession(user.id) };
    },

    logout: (token) => db.query('delete from sessions where token_hash = $1', [sha(token ?? '')]),
    logoutAll: (user) => db.query('delete from sessions where user_id = $1', [user.id]),
    publicUser,

    async updateAccount(user, body) {
      const name = body.name === undefined ? user.name : text(body.name, 'Name', 80);
      let hash = user.password;
      if (body.newPassword) {
        if (!(await checkPassword(body.currentPassword, user.password))) fail(401, 'Your current password is not correct.');
        hash = await hashPassword(password(body.newPassword));
      }
      await db.query('update users set name = $2, password = $3 where id = $1', [user.id, name, hash]);
      let token = null;
      if (body.newPassword) {
        await db.query('delete from sessions where user_id = $1', [user.id]);
        token = await startSession(user.id);
      }
      return { user: { id: user.id, name, email: user.email }, token };
    },

    async deleteAccount(user, body) {
      if (!(await checkPassword(body.password, user.password))) fail(401, 'Your password is not correct.');
      const running = await one('select 1 as x from elections where owner_id = $1 and opened_at is not null and closed_at is null and closes_at > $2', [user.id, now()]);
      if (running) fail(409, 'You still organise an election that is open for voting.');
      await db.query('delete from users where id = $1', [user.id]);
    },

    async list(user) {
      const rows = await db.query(
        `select e.*, (e.owner_id = $1) as is_owner,
           (select count(*)::int from voters v where v.election_id = e.id) as registered,
           (select count(*)::int from ledger l where l.election_id = e.id and l.method = 'vote') as ballots,
           (select count(*)::int from candidates c where c.election_id = e.id) as candidate_count,
           (select count(*)::int from ledger l join voters v on v.election_id = e.id and v.address = l.sender
              where l.election_id = e.id and l.method = 'vote' and v.user_id = $1) as my_ballots
         from elections e
         where e.owner_id = $1 or exists(select 1 from voters v where v.election_id = e.id and v.user_id = $1)
         order by e.created_at desc`, [user.id]);
      const seats = new Set((await db.query('select election_id from voters where user_id = $1', [user.id])).map((r) => r.election_id));
      return rows.map((e) => ({
        id: e.id, title: e.title, phase: phaseOf(e), role: e.is_owner ? 'organiser' : 'voter',
        closesAt: e.closes_at ? Number(e.closes_at) : null, registered: e.registered, ballots: e.ballots,
        candidates: e.candidate_count, awaitingYourVote: seats.has(e.id) && e.my_ballots === 0 && phaseOf(e) === 'voting',
      }));
    },

    view,

    async create(user, body) {
      await limit(`create:${user.id}`, 30, 3600);
      const eid = await insertElection(user, {
        title: text(body.title, 'Title', 120),
        description: body.description ? text(body.description, 'Description', 2000) : '',
        durationSeconds: duration(body.durationSeconds ?? 86400),
      });
      return { id: eid };
    },

    async createExample(user) {
      await limit(`create:${user.id}`, 30, 3600);
      const eid = await insertElection(user, {
        title: 'Residents committee chair',
        description: 'Example election. Rename or delete anything here.',
        durationSeconds: 3600,
      });
      const people = [
        ['Amara Okafor', 'Publish the maintenance budget every quarter.'],
        ['Daniel Reyes', 'Fix the courtyard lighting before winter.'],
        ['Mei Tanaka', 'A shared calendar for repairs and room bookings.'],
      ];
      for (const [i, [name, statement]] of people.entries()) {
        await db.query('insert into candidates(id, election_id, position, name, statement) values($1,$2,$3,$4,$5)', [id(), eid, i, name, statement]);
      }
      return { id: eid };
    },

    async edit(user, eid, body) {
      const { election } = await owned(eid, user, { draft: true });
      await db.query('update elections set title = $2, description = $3, duration_seconds = $4 where id = $1', [
        eid,
        body.title === undefined ? election.title : text(body.title, 'Title', 120),
        body.description === undefined ? election.description : (body.description ? text(body.description, 'Description', 2000) : ''),
        body.durationSeconds === undefined ? election.duration_seconds : duration(body.durationSeconds),
      ]);
      return view(eid, user);
    },

    async remove(user, eid) {
      const { election } = await owned(eid, user);
      if (phaseOf(election) === 'voting') fail(409, 'An election cannot be deleted while voting is open.');
      chains.delete(eid);
      await db.query('delete from elections where id = $1', [eid]);
    },

    async addCandidate(user, eid, body) {
      await owned(eid, user, { draft: true });
      const name = text(body.name, 'Candidate name', 80);
      if (Buffer.byteLength(name) > 80) fail(400, 'Candidate name is too long.');
      const existing = await db.query('select name, position from candidates where election_id = $1', [eid]);
      if (existing.length >= 20) fail(409, CONTRACT_MESSAGES.TooManyCandidates);
      if (existing.some((c) => c.name === name)) fail(409, CONTRACT_MESSAGES.DuplicateCandidate);
      await db.query('insert into candidates(id, election_id, position, name, statement) values($1,$2,$3,$4,$5)', [
        id(), eid, Math.max(-1, ...existing.map((c) => c.position)) + 1, name,
        body.statement ? text(body.statement, 'Statement', 400) : '',
      ]);
      return view(eid, user);
    },

    async removeCandidate(user, eid, candidateId) {
      await owned(eid, user, { draft: true });
      await db.query('delete from candidates where id = $1 and election_id = $2', [candidateId, eid]);
      return view(eid, user);
    },

    async addVoters(user, eid, body) {
      await owned(eid, user, { draft: true });
      const names = Array.isArray(body.names) ? body.names.filter((n) => typeof n === 'string' && n.trim()) : [];
      if (!names.length) fail(400, 'Enter at least one voter name.');
      const { n } = await one('select count(*)::int as n from voters where election_id = $1', [eid]);
      if (n + names.length > 200) fail(409, 'An election can register at most 200 voters.');
      const invites = [];
      for (const name of names) invites.push(await addSeat(db.query, eid, text(name, 'Voter name', 80)));
      return { invites, election: await view(eid, user) };
    },

    async addSelf(user, eid) {
      const { seat } = await owned(eid, user, { draft: true });
      if (seat) fail(409, 'You are already on the register.');
      const added = await addSeat(db.query, eid, user.name);
      await db.query('update voters set user_id = $2, claimed_at = now() where id = $1', [added.id, user.id]);
      return view(eid, user);
    },

    async removeVoter(user, eid, voterId) {
      await owned(eid, user, { draft: true });
      await db.query('delete from voters where id = $1 and election_id = $2', [voterId, eid]);
      return view(eid, user);
    },

    async reissue(user, eid, voterId) {
      await owned(eid, user);
      const code = id(12);
      const row = await one('update voters set invite_hash = $3 where id = $1 and election_id = $2 and user_id is null returning label', [voterId, eid, sha(code)]);
      if (!row) fail(409, 'That seat has already been claimed.');
      return { id: voterId, label: row.label, code };
    },

    async open(user, eid) {
      const { election } = await owned(eid, user, { draft: true });
      const candidates = await db.query('select name from candidates where election_id = $1 order by position', [eid]);
      const seats = await db.query('select address, user_id from voters where election_id = $1 order by id', [eid]);
      if (candidates.length < 2) fail(409, CONTRACT_MESSAGES.NeedTwoCandidates);
      if (!seats.length) fail(409, CONTRACT_MESSAGES.NoVoters);
      const sender = election.admin_address;
      await transact(eid, [
        { sender, method: 'constructor', args: [election.title] },
        ...candidates.map((c) => ({ sender, method: 'addCandidate', args: [c.name] })),
        { sender, method: 'registerVoters', args: [seats.map((s) => s.address)] },
        { sender, method: 'open', args: [election.duration_seconds] },
      ], async (q, added) => {
        const at = added.at(-1).time;
        await q('update elections set opened_at = $2, closes_at = $3 where id = $1', [eid, at, at + election.duration_seconds]);
      });
      for (const s of seats) if (s.user_id) await notify(s.user_id, eid, `Voting is open: ${election.title}`);
      return view(eid, user);
    },

    async close(user, eid) {
      const { election } = await owned(eid, user);
      if (phaseOf(election) !== 'voting') fail(409, 'This election is not open.');
      await transact(eid, [{ sender: election.admin_address, method: 'close', args: [] }],
        (q, added) => q('update elections set closed_at = $2 where id = $1', [eid, added[0].time]));
      const seats = await db.query('select user_id from voters where election_id = $1 and user_id is not null', [eid]);
      for (const s of seats) await notify(s.user_id, eid, `Results are in: ${election.title}`);
      return view(eid, user);
    },

    async vote(user, eid, body) {
      await limit(`vote:${user.id}`, 30, 600);
      const { election, seat } = await load(eid, user);
      if (!seat) fail(403, CONTRACT_MESSAGES.NotRegistered);
      if (!election.opened_at) fail(409, 'Voting has not opened yet.');
      const candidates = await db.query('select id from candidates where election_id = $1 order by position', [eid]);
      const index = candidates.findIndex((c) => c.id === body.candidateId);
      if (index < 0) fail(400, CONTRACT_MESSAGES.UnknownCandidate);
      const [entry] = await transact(eid, [{ sender: seat.address, method: 'vote', args: [index] }]);
      await notify(election.owner_id, eid, `A ballot was cast in ${election.title}`);
      return { receipt: entry.hash, position: entry.seq };
    },

    async invite(code, user) {
      const row = await one(
        `select v.label, v.user_id, e.id, e.title, e.description, e.opened_at, e.closes_at, e.closed_at
         from voters v join elections e on e.id = v.election_id where v.invite_hash = $1`, [sha(String(code))]);
      if (!row) fail(404, 'This invitation link is not valid. Ask the organiser for a new one.');
      return { electionId: row.id, title: row.title, description: row.description, seat: row.label, phase: phaseOf(row), claimed: !!row.user_id, mine: !!user && row.user_id === user.id };
    },

    async claim(user, code) {
      const info = await this.invite(code, user);
      if (info.mine) return { electionId: info.electionId };
      if (info.claimed) fail(409, 'This invitation has already been used.');
      try {
        const row = await one('update voters set user_id = $2, claimed_at = now() where invite_hash = $1 and user_id is null returning election_id', [sha(String(code)), user.id]);
        if (!row) fail(409, 'This invitation has already been used.');
      } catch (error) {
        if (error.code === '23505') fail(409, 'You already hold a seat in this election.');
        throw error;
      }
      const election = await one('select owner_id, title from elections where id = $1', [info.electionId]);
      await notify(election.owner_id, info.electionId, `${user.name} claimed the seat "${info.seat}" in ${election.title}`);
      return { electionId: info.electionId };
    },

    /** Public record, released only after close so no running tally can leak. */
    async publicRecord(eid) {
      const election = await one('select id, title, description, opened_at, closes_at, closed_at from elections where id = $1', [eid]);
      if (!election) fail(404, 'No election with that reference.');
      if (phaseOf(election) !== 'closed') fail(403, 'The ledger is published when voting closes.');
      return { id: eid, title: election.title, description: election.description, closesAt: Number(election.closes_at), ledger: await ledgerRows(eid) };
    },

    async receipt(hash) {
      if (!/^0x[0-9a-f]{64}$/.test(hash)) fail(400, 'A receipt is 0x followed by 64 characters.');
      const row = await one(
        `select l.election_id, l.seq, l.time, l.method, e.title, e.opened_at, e.closes_at, e.closed_at
         from ledger l join elections e on e.id = l.election_id where l.hash = $1`, [hash]);
      if (!row || row.method !== 'vote') fail(404, 'No ballot with that receipt is in any ledger.');
      return { electionId: row.election_id, title: row.title, position: row.seq, time: Number(row.time), phase: phaseOf(row) };
    },

    notices: (user) => db.query('select id, election_id as "electionId", text, is_read as read, created_at as "createdAt" from notices where user_id = $1 order by id desc limit 40', [user.id]),
    readNotices: (user) => db.query('update notices set is_read = true where user_id = $1', [user.id]),
  };
}
