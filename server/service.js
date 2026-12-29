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
const ABSTAIN = 'Abstain';
const MAX_SEATS = 200;
const maskEmail = (e) => e.replace(/^(.)[^@]*(@.*)$/, '$1***$2');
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
const quorum = (value) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 100) fail(400, 'Quorum is a whole percentage from 0 to 100.');
  return n;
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

  const ledgerRows = async (electionId, q = db.query) =>
    (await q('select seq, sender, method, args, time, prev, hash from ledger where election_id = $1 order by seq', [electionId]))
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

  const audit = (q, electionId, actor, action, detail = '') =>
    q('insert into audit(election_id, actor, action, detail) values($1,$2,$3,$4)', [electionId, actor, action, detail]);

  // Every change to a running election goes through one row lock, so two requests
  // can never act on the same stale state. Only `q` may be used inside `fn`.
  async function locked(electionId, fn) {
    try {
      return await db.tx(async (q) => {
        const [election] = await q('select * from elections where id = $1 for update', [electionId]);
        if (!election) fail(404, 'Election not found.');
        return fn(q, election);
      });
    } catch (error) {
      chains.delete(electionId);
      if (error instanceof ContractError) fail(409, CONTRACT_MESSAGES[error.code] ?? 'The contract rejected that action.');
      throw error;
    }
  }

  // Run calls on the contract and append them to the ledger, inside a locked transaction.
  async function apply(q, electionId, calls) {
    const entries = await ledgerRows(electionId, q);
    let chain = entries.length ? await chainFor(electionId, entries) : null;
    chains.delete(electionId); // the cached state is about to move ahead of the database
    const added = [];
    for (const call of calls) {
      const entry = nextEntry(electionId, added.at(-1) ?? entries.at(-1), call.sender, call.method, call.args, call.time);
      if (!chain) chain = await replay(electionId, [entry]);
      else await chain.send(entry.sender, entry.method, entry.args, entry.time);
      added.push(entry);
    }
    for (const e of added) {
      await q('insert into ledger(election_id, seq, sender, method, args, time, prev, hash) values($1,$2,$3,$4,$5,$6,$7,$8)',
        [electionId, e.seq, e.sender, e.method, JSON.stringify(e.args), e.time, e.prev, e.hash]);
    }
    return added;
  }

  const phaseOf = (e) => {
    if (!e.opened_at) return 'setup';
    return e.closed_at || now() >= Number(e.closes_at) ? 'closed' : 'voting';
  };

  /** Freeze the ballot and register and start voting at `at` (seconds). */
  async function openAt(q, election, at, actor) {
    const eid = election.id;
    const candidates = await q('select name from candidates where election_id = $1 order by position', [eid]);
    const seats = await q('select user_id from voters where election_id = $1', [eid]);
    if (candidates.length < 2) fail(409, CONTRACT_MESSAGES.NeedTwoCandidates);
    if (!seats.length) fail(409, CONTRACT_MESSAGES.NoVoters);
    const sender = election.admin_address;
    const names = [...candidates.map((c) => c.name), ...(election.abstain ? [ABSTAIN] : [])];
    // Ballot papers get their own random addresses, one per seat and tied to none.
    const papers = seats.map(newAddress).sort();
    for (const address of papers) await q('insert into ballots(election_id, address) values($1, $2)', [eid, address]);
    await apply(q, eid, [
      { sender, method: 'constructor', args: [election.title] },
      ...names.map((n) => ({ sender, method: 'addCandidate', args: [n] })),
      { sender, method: 'registerVoters', args: [papers] },
      { sender, method: 'open', args: [election.duration_seconds] },
    ].map((c) => ({ ...c, time: at })));
    await q('update elections set opened_at = $2, closes_at = $3, secret = true, scheduled_at = null where id = $1', [eid, at, at + election.duration_seconds]);
    await audit(q, eid, actor, 'Voting opened', `${seats.length} seats, register frozen`);
    for (const s of seats) {
      if (s.user_id) await q('insert into notices(user_id, election_id, text) values($1, $2, $3)', [s.user_id, eid, `Voting is open: ${election.title}`]);
    }
  }

  // There is no background worker: a due schedule takes effect on the next request
  // that touches the election, backdated to the scheduled second.
  async function openDue(electionId) {
    try {
      await locked(electionId, async (q, election) => {
        if (election.opened_at || !election.scheduled_at || Number(election.scheduled_at) > now()) return;
        await openAt(q, election, Number(election.scheduled_at), 'Schedule');
      });
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 409) throw error;
      // The ballot was made incomplete after scheduling: cancel and tell the organiser.
      await locked(electionId, async (q, election) => {
        if (!election.scheduled_at) return;
        await q('update elections set scheduled_at = null where id = $1', [electionId]);
        await audit(q, electionId, 'Schedule', 'Scheduled opening cancelled', error.message);
        await q('insert into notices(user_id, election_id, text) values($1, $2, $3)', [election.owner_id, electionId, `${election.title} did not open as scheduled. ${error.message}`]);
      });
    }
  }

  /**
   * Count a closed secret ballot: run the papers through the contract in address
   * order, which has nothing to do with the order they were cast in.
   */
  async function count(q, election, at) {
    const papers = await q('select address, choice from ballots where election_id = $1 and choice is not null order by address', [election.id]);
    if (papers.length) await apply(q, election.id, papers.map((p) => ({ sender: p.address, method: 'vote', args: [p.choice], time: at })));
    await q('update elections set finalised = true where id = $1', [election.id]);
  }

  async function settle(election) {
    if (election.scheduled_at && !election.opened_at && Number(election.scheduled_at) <= now()) {
      await openDue(election.id);
      election = await one('select * from elections where id = $1', [election.id]);
    }
    if (election.secret && !election.finalised && phaseOf(election) === 'closed') {
      await locked(election.id, async (q, fresh) => {
        if (fresh.finalised) return;
        await count(q, fresh, Number(fresh.closes_at) - 1);
        await audit(q, fresh.id, 'Contract', 'Voting closed at the deadline', 'Ballots counted');
      });
      election = await one('select * from elections where id = $1', [election.id]);
    }
    return election;
  }

  async function find(electionId) {
    const election = await one('select * from elections where id = $1', [electionId]);
    return election ? settle(election) : null;
  }

  async function load(electionId, user) {
    const election = await find(electionId);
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
  /** Owner-only change to a draft, holding the lock so it cannot race an opening. */
  async function draft(electionId, user, fn) {
    await owned(electionId, user, { draft: true });
    return locked(electionId, async (q, election) => {
      if (election.opened_at) fail(409, 'The ballot is locked once voting has opened.');
      return fn(q, election);
    });
  }

  // Elections opened by the first release recorded ballots straight into the ledger.
  const legacyVoted = (entries) => new Set(entries.filter((e) => e.method === 'vote').map((e) => e.sender));

  /** Winners, abstentions and quorum from a final tally. */
  async function outcome(election, entries) {
    const state = await (await chainFor(election.id, entries)).state(Math.max(now(), Number(election.closes_at)));
    const tally = state.candidates.map((c) => c.votes);
    const names = state.candidates.map((c) => c.name);
    const abstained = election.abstain ? tally.pop() : 0;
    if (election.abstain) names.pop();
    const best = Math.max(0, ...tally);
    const quorumMet = state.ballots * 100 >= election.quorum * state.registered;
    return {
      names, tally, abstained, quorum: election.quorum, quorumMet,
      winners: best && quorumMet ? tally.flatMap((v, i) => (v === best ? [i] : [])) : [],
      ballots: state.ballots, registered: state.registered,
    };
  }

  async function view(electionId, user) {
    const { election, seat, owner } = await load(electionId, user);
    const phase = phaseOf(election);
    const candidates = await db.query('select id, name, statement from candidates where election_id = $1 order by position', [electionId]);
    const roster = await db.query(
      `select v.id, v.label, v.address, v.email, v.voted, v.user_id, u.name as claimed_by, u.email as claimed_email
       from voters v left join users u on u.id = v.user_id where v.election_id = $1 order by v.label, v.id`, [electionId]);
    const entries = election.opened_at && (!election.secret || phase === 'closed') ? await ledgerRows(electionId) : [];
    const old = election.opened_at && !election.secret ? legacyVoted(entries) : null;
    const hasVoted = (v) => (old ? old.has(v.address) : v.voted);
    const out = {
      id: election.id,
      title: election.title,
      description: election.description,
      durationSeconds: election.duration_seconds,
      quorum: election.quorum,
      abstain: election.abstain,
      // A draft becomes a secret ballot when it opens.
      secret: !election.opened_at || election.secret,
      scheduledAt: election.scheduled_at ? Number(election.scheduled_at) : null,
      phase,
      opensAt: election.opened_at ? Number(election.opened_at) : null,
      closesAt: election.closes_at ? Number(election.closes_at) : null,
      role: owner ? 'organiser' : 'voter',
      registered: roster.length,
      claimed: roster.filter((v) => v.user_id).length,
      ballots: roster.filter(hasVoted).length,
      candidates,
      you: seat ? {
        seat: seat.label, hasVoted: hasVoted(seat),
        // A secret ballot's receipt is shown once when cast and never linked to the account.
        receipt: old ? entries.find((e) => e.method === 'vote' && e.sender === seat.address)?.hash ?? null : null,
      } : null,
      results: null,
    };
    if (owner) {
      out.voters = roster.map((v) => ({ id: v.id, label: v.label, email: v.email, claimedBy: v.claimed_by, claimedEmail: v.claimed_email, hasVoted: hasVoted(v) }));
    }
    // Tallies stay sealed until the contract reports the election closed.
    if (phase === 'closed') out.results = await outcome(election, entries);
    return out;
  }

  async function addSeat(q, electionId, label, mail = null) {
    const code = id(12);
    const seatId = id();
    await q('insert into voters(id, election_id, label, address, invite_hash, email) values($1,$2,$3,$4,$5,$6)', [seatId, electionId, label, newAddress(), sha(code), mail]);
    return { id: seatId, label, email: mail, code };
  }

  async function insertElection(q, user, fields) {
    const eid = id();
    await q('insert into elections(id, owner_id, title, description, duration_seconds, admin_address, quorum, abstain) values($1,$2,$3,$4,$5,$6,$7,$8)',
      [eid, user.id, fields.title, fields.description, fields.durationSeconds, newAddress(), fields.quorum ?? 0, !!fields.abstain]);
    await audit(q, eid, user.name, 'Election created', fields.title);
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
      const due = await db.query(
        `select e.* from elections e
         where (e.owner_id = $1 or exists(select 1 from voters v where v.election_id = e.id and v.user_id = $1))
           and ((e.opened_at is null and e.scheduled_at <= $2) or (e.secret and not e.finalised and (e.closed_at is not null or e.closes_at <= $2)))`,
        [user.id, now()]);
      for (const e of due) await settle(e);
      const rows = await db.query(
        `select e.*, (e.owner_id = $1) as is_owner,
           (select count(*)::int from voters v where v.election_id = e.id) as registered,
           (select count(*)::int from candidates c where c.election_id = e.id) as candidate_count,
           case when e.secret then (select count(*)::int from voters v where v.election_id = e.id and v.voted)
             else (select count(*)::int from ledger l where l.election_id = e.id and l.method = 'vote') end as ballots,
           exists(select 1 from voters v where v.election_id = e.id and v.user_id = $1) as seated,
           case when e.secret then exists(select 1 from voters v where v.election_id = e.id and v.user_id = $1 and v.voted)
             else exists(select 1 from ledger l join voters v on v.election_id = e.id and v.address = l.sender
               where l.election_id = e.id and l.method = 'vote' and v.user_id = $1) end as i_voted
         from elections e
         where e.owner_id = $1 or exists(select 1 from voters v where v.election_id = e.id and v.user_id = $1)
         order by e.created_at desc`, [user.id]);
      return rows.map((e) => ({
        id: e.id, title: e.title, phase: phaseOf(e), role: e.is_owner ? 'organiser' : 'voter',
        opensAt: e.opened_at ? Number(e.opened_at) : null, scheduledAt: e.scheduled_at ? Number(e.scheduled_at) : null,
        closesAt: e.closes_at ? Number(e.closes_at) : null, registered: e.registered, ballots: e.ballots,
        candidates: e.candidate_count, awaitingYourVote: e.seated && !e.i_voted && phaseOf(e) === 'voting',
      }));
    },

    view,

    async create(user, body) {
      await limit(`create:${user.id}`, 30, 3600);
      const fields = {
        title: text(body.title, 'Title', 120),
        description: body.description ? text(body.description, 'Description', 2000) : '',
        durationSeconds: duration(body.durationSeconds ?? 86400),
        quorum: quorum(body.quorum ?? 0),
        abstain: body.abstain === true,
      };
      return { id: await db.tx((q) => insertElection(q, user, fields)) };
    },

    async createExample(user) {
      await limit(`create:${user.id}`, 30, 3600);
      const people = [
        ['Amara Okafor', 'Publish the maintenance budget every quarter.'],
        ['Daniel Reyes', 'Fix the courtyard lighting before winter.'],
        ['Mei Tanaka', 'A shared calendar for repairs and room bookings.'],
      ];
      return {
        id: await db.tx(async (q) => {
          const eid = await insertElection(q, user, {
            title: 'Residents committee chair', description: 'Example election. Rename or delete anything here.', durationSeconds: 3600, abstain: true,
          });
          for (const [i, [name, statement]] of people.entries()) {
            await q('insert into candidates(id, election_id, position, name, statement) values($1,$2,$3,$4,$5)', [id(), eid, i, name, statement]);
          }
          return eid;
        }),
      };
    },

    async edit(user, eid, body) {
      await draft(eid, user, async (q, e) => {
        const next = {
          title: body.title === undefined ? e.title : text(body.title, 'Title', 120),
          description: body.description === undefined ? e.description : (body.description ? text(body.description, 'Description', 2000) : ''),
          seconds: body.durationSeconds === undefined ? e.duration_seconds : duration(body.durationSeconds),
          quorum: body.quorum === undefined ? e.quorum : quorum(body.quorum),
          abstain: body.abstain === undefined ? e.abstain : body.abstain === true,
        };
        if (next.abstain && (await q('select 1 from candidates where election_id = $1 and lower(name) = $2', [eid, ABSTAIN.toLowerCase()])).length) {
          fail(409, 'Remove the candidate called Abstain before offering abstention.');
        }
        await q('update elections set title = $2, description = $3, duration_seconds = $4, quorum = $5, abstain = $6 where id = $1',
          [eid, next.title, next.description, next.seconds, next.quorum, next.abstain]);
        await audit(q, eid, user.name, 'Settings changed', `quorum ${next.quorum}%, abstention ${next.abstain ? 'offered' : 'not offered'}`);
      });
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
      const statement = body.statement ? text(body.statement, 'Statement', 400) : '';
      await draft(eid, user, async (q, e) => {
        const existing = await q('select name, position from candidates where election_id = $1', [eid]);
        // The abstain option takes one of the contract's twenty places.
        if (existing.length >= (e.abstain ? 19 : 20)) fail(409, CONTRACT_MESSAGES.TooManyCandidates);
        if (existing.some((c) => c.name === name)) fail(409, CONTRACT_MESSAGES.DuplicateCandidate);
        if (e.abstain && name.toLowerCase() === ABSTAIN.toLowerCase()) fail(409, 'Abstain is already on the ballot.');
        await q('insert into candidates(id, election_id, position, name, statement) values($1,$2,$3,$4,$5)',
          [id(), eid, Math.max(-1, ...existing.map((c) => c.position)) + 1, name, statement]);
        await audit(q, eid, user.name, 'Candidate added', name);
      });
      return view(eid, user);
    },

    async removeCandidate(user, eid, candidateId) {
      await draft(eid, user, async (q) => {
        const [gone] = await q('delete from candidates where id = $1 and election_id = $2 returning name', [candidateId, eid]);
        if (gone) await audit(q, eid, user.name, 'Candidate removed', gone.name);
      });
      return view(eid, user);
    },

    async addVoters(user, eid, body) {
      await owned(eid, user, { draft: true });
      const list = Array.isArray(body.voters) ? body.voters
        : (Array.isArray(body.names) ? body.names.filter((n) => typeof n === 'string' && n.trim()).map((name) => ({ name })) : []);
      if (!list.length) fail(400, 'Enter at least one voter name.');
      if (list.length > MAX_SEATS) fail(409, `An election can register at most ${MAX_SEATS} voters.`);
      // Check the whole list before writing any of it.
      const seen = new Set();
      const clean = list.map((v, i) => {
        const at = `Row ${i + 1}: `;
        const name = text(v?.name, `${at}voter name`, 80);
        const mail = v.email ? email(v.email) : null;
        if (mail && seen.has(mail)) fail(409, `${at}${mail} is listed twice.`);
        if (mail) seen.add(mail);
        return { name, mail };
      });
      const invites = await draft(eid, user, async (q) => {
        const existing = await q('select email from voters where election_id = $1', [eid]);
        if (existing.length + clean.length > MAX_SEATS) fail(409, `An election can register at most ${MAX_SEATS} voters.`);
        const taken = clean.find((c) => c.mail && existing.some((x) => x.email === c.mail));
        if (taken) fail(409, `${taken.mail} already has a seat.`);
        const out = [];
        for (const c of clean) out.push(await addSeat(q, eid, c.name, c.mail));
        await audit(q, eid, user.name, 'Seats issued', `${out.length} added, ${out.filter((s) => s.email).length} locked to an email`);
        return out;
      });
      return { invites, election: await view(eid, user) };
    },

    async addSelf(user, eid) {
      await draft(eid, user, async (q) => {
        const seats = await q('select user_id, email from voters where election_id = $1', [eid]);
        if (seats.some((s) => s.user_id === user.id)) fail(409, 'You are already on the register.');
        if (seats.some((s) => s.email === user.email)) fail(409, 'A seat is already addressed to your email. Use its invitation link.');
        if (seats.length >= MAX_SEATS) fail(409, `An election can register at most ${MAX_SEATS} voters.`);
        const added = await addSeat(q, eid, user.name, user.email);
        await q('update voters set user_id = $2, claimed_at = now() where id = $1', [added.id, user.id]);
        await audit(q, eid, user.name, 'Organiser took a seat', user.name);
      });
      return view(eid, user);
    },

    async removeVoter(user, eid, voterId) {
      await draft(eid, user, async (q) => {
        const [gone] = await q('delete from voters where id = $1 and election_id = $2 returning label', [voterId, eid]);
        if (gone) await audit(q, eid, user.name, 'Seat removed', gone.label);
      });
      return view(eid, user);
    },

    async reissue(user, eid, voterId) {
      await owned(eid, user);
      const code = id(12);
      return locked(eid, async (q) => {
        // A seat that has voted stays used, whoever holds its link.
        const [row] = await q('update voters set invite_hash = $3 where id = $1 and election_id = $2 and user_id is null and not voted returning label, email', [voterId, eid, sha(code)]);
        if (!row) fail(409, 'That seat has already been used.');
        await audit(q, eid, user.name, 'Invitation link replaced', row.label);
        return { id: voterId, label: row.label, email: row.email, code };
      });
    },

    /** New links for every unclaimed seat, for a fresh mail-out or printed slips. */
    async reissueAll(user, eid) {
      await owned(eid, user);
      const invites = await locked(eid, async (q) => {
        const seats = await q('select id, label, email from voters where election_id = $1 and user_id is null and not voted order by label, id', [eid]);
        if (!seats.length) fail(409, 'Every seat has already been claimed.');
        const out = [];
        for (const seat of seats) {
          const code = id(12);
          await q('update voters set invite_hash = $2 where id = $1', [seat.id, sha(code)]);
          out.push({ ...seat, code });
        }
        await audit(q, eid, user.name, 'Invitation links replaced', `${out.length} unclaimed seats`);
        return out;
      });
      return { invites };
    },

    async open(user, eid) {
      await draft(eid, user, (q, election) => openAt(q, election, now(), user.name));
      return view(eid, user);
    },

    async schedule(user, eid, body) {
      await owned(eid, user, { draft: true });
      const at = Number(body.opensAt);
      if (!Number.isInteger(at) || at < now() + 60 || at > now() + 180 * 86400) fail(400, 'Pick an opening time between one minute and 180 days from now.');
      await draft(eid, user, async (q) => {
        const { n: candidates } = (await q('select count(*)::int as n from candidates where election_id = $1', [eid]))[0];
        const { n: seats } = (await q('select count(*)::int as n from voters where election_id = $1', [eid]))[0];
        if (candidates < 2) fail(409, CONTRACT_MESSAGES.NeedTwoCandidates);
        if (!seats) fail(409, CONTRACT_MESSAGES.NoVoters);
        await q('update elections set scheduled_at = $2 where id = $1', [eid, at]);
        await audit(q, eid, user.name, 'Opening scheduled', new Date(at * 1000).toISOString());
      });
      return view(eid, user);
    },

    async unschedule(user, eid) {
      await draft(eid, user, async (q, e) => {
        if (!e.scheduled_at) fail(409, 'No opening is scheduled.');
        await q('update elections set scheduled_at = null where id = $1', [eid]);
        await audit(q, eid, user.name, 'Scheduled opening cancelled');
      });
      return view(eid, user);
    },

    async close(user, eid) {
      await owned(eid, user);
      await locked(eid, async (q, election) => {
        if (phaseOf(election) !== 'voting') fail(409, 'This election is not open.');
        const at = now();
        if (election.secret) {
          const { n } = (await q('select count(*)::int as n from voters where election_id = $1 and not voted', [eid]))[0];
          if (n) fail(409, CONTRACT_MESSAGES.CannotCloseEarly);
          await count(q, election, at);
        }
        await apply(q, eid, [{ sender: election.admin_address, method: 'close', args: [], time: at }]);
        await q('update elections set closed_at = $2 where id = $1', [eid, at]);
        await audit(q, eid, user.name, 'Voting closed early', 'Every seat had voted');
        const seats = await q('select user_id from voters where election_id = $1 and user_id is not null', [eid]);
        for (const s of seats) await q('insert into notices(user_id, election_id, text) values($1, $2, $3)', [s.user_id, eid, `Results are in: ${election.title}`]);
      });
      return view(eid, user);
    },

    /** In-app reminder to claimed seats that have not voted. No email is sent. */
    async remind(user, eid) {
      const { election } = await owned(eid, user);
      if (phaseOf(election) !== 'voting') fail(409, 'Reminders can be sent while voting is open.');
      if (!election.secret) fail(409, 'Reminders are not available for this election.');
      await limit(`remind:${eid}`, 3, 3600);
      return locked(eid, async (q) => {
        const seats = await q('select user_id from voters where election_id = $1 and not voted', [eid]);
        const claimed = seats.filter((s) => s.user_id);
        for (const s of claimed) await q('insert into notices(user_id, election_id, text) values($1, $2, $3)', [s.user_id, eid, `Reminder: your ballot in ${election.title} has not been cast`]);
        await audit(q, eid, user.name, 'Reminder sent', `${claimed.length} voters`);
        return { reminded: claimed.length, unclaimed: seats.length - claimed.length };
      });
    },

    /** A new draft with the same ballot, rules and register, for the next round. */
    async duplicate(user, eid) {
      const { election } = await owned(eid, user);
      await limit(`create:${user.id}`, 30, 3600);
      return db.tx(async (q) => {
        const copy = await insertElection(q, user, {
          title: `${election.title.slice(0, 113)} (copy)`, description: election.description,
          durationSeconds: election.duration_seconds, quorum: election.quorum, abstain: election.abstain,
        });
        const candidates = await q('select position, name, statement from candidates where election_id = $1 order by position', [eid]);
        for (const c of candidates) await q('insert into candidates(id, election_id, position, name, statement) values($1,$2,$3,$4,$5)', [id(), copy, c.position, c.name, c.statement]);
        const seats = await q('select label, email from voters where election_id = $1 order by label, id', [eid]);
        const invites = [];
        for (const s of seats) invites.push(await addSeat(q, copy, s.label, s.email));
        return { id: copy, invites };
      });
    },

    async auditLog(user, eid) {
      await owned(eid, user);
      return db.query('select id, actor, action, detail, created_at as "at" from audit where election_id = $1 order by id desc limit 500', [eid]);
    },

    async vote(user, eid, body) {
      await limit(`vote:${user.id}`, 30, 600);
      const { election, seat } = await load(eid, user);
      if (!seat) fail(403, CONTRACT_MESSAGES.NotRegistered);
      if (!election.opened_at) fail(409, 'Voting has not opened yet.');
      const candidates = await db.query('select id from candidates where election_id = $1 order by position', [eid]);
      const index = election.abstain && body.candidateId === 'abstain' ? candidates.length : candidates.findIndex((c) => c.id === body.candidateId);
      if (index < 0) fail(400, CONTRACT_MESSAGES.UnknownCandidate);
      return locked(eid, async (q, fresh) => {
        if (phaseOf(fresh) !== 'voting') fail(409, CONTRACT_MESSAGES.WrongPhase);
        if (!fresh.secret) {
          const [entry] = await apply(q, eid, [{ sender: seat.address, method: 'vote', args: [index], time: now() }]);
          return { receipt: entry.hash };
        }
        // Marking the seat and filling the paper happen together or not at all.
        const [mine] = await q('update voters set voted = true where id = $1 and user_id = $2 and not voted returning id', [seat.id, user.id]);
        if (!mine) fail(409, CONTRACT_MESSAGES.AlreadyVoted);
        const [paper] = await q(
          `update ballots set choice = $2 where election_id = $1 and choice is null and address =
             (select address from ballots where election_id = $1 and choice is null order by random() limit 1)
           returning address`, [eid, index]);
        if (!paper) fail(409, CONTRACT_MESSAGES.AlreadyVoted);
        // Rewrite every paper in the same transaction, so the row versions Postgres keeps
        // cannot be matched to the seat that was just marked.
        await q('update ballots set choice = choice where election_id = $1', [eid]);
        return { receipt: paper.address };
      });
    },

    async invite(code, user) {
      const found = await one('select id, election_id, label, email, user_id from voters where invite_hash = $1', [sha(String(code))]);
      if (!found) fail(404, 'This invitation link is not valid. Ask the organiser for a new one.');
      const e = await find(found.election_id);
      return {
        electionId: e.id, title: e.title, description: e.description, seat: found.label, phase: phaseOf(e),
        claimed: !!found.user_id, mine: !!user && found.user_id === user.id,
        emailHint: found.email ? maskEmail(found.email) : null,
        wrongAccount: !!(found.email && user && found.email !== user.email),
      };
    },

    async claim(user, code) {
      const info = await this.invite(code, user);
      if (info.mine) return { electionId: info.electionId };
      if (info.claimed) fail(409, 'This invitation has already been used.');
      if (info.wrongAccount) fail(403, `This seat is reserved for ${info.emailHint}. Sign in with that email.`);
      const election = await one('select owner_id, title from elections where id = $1', [info.electionId]);
      try {
        await locked(info.electionId, async (q) => {
          const [row] = await q('update voters set user_id = $2, claimed_at = now() where invite_hash = $1 and user_id is null returning id', [sha(String(code)), user.id]);
          if (!row) fail(409, 'This invitation has already been used.');
          await audit(q, info.electionId, user.name, 'Seat claimed', info.seat);
        });
      } catch (error) {
        if (error.code === '23505') fail(409, 'You already hold a seat in this election.');
        throw error;
      }
      await notify(election.owner_id, info.electionId, `${user.name} claimed the seat "${info.seat}" in ${election.title}`);
      return { electionId: info.electionId };
    },

    /** Public record, released only after close so no running tally can leak. */
    async publicRecord(eid) {
      const election = await find(eid);
      if (!election) fail(404, 'No election with that reference.');
      if (phaseOf(election) !== 'closed') fail(403, 'The ledger is published when voting closes.');
      const ledger = await ledgerRows(eid);
      const owner = await one('select name from users where id = $1', [election.owner_id]);
      return {
        id: eid, title: election.title, description: election.description, organiser: owner?.name ?? '',
        opensAt: Number(election.opened_at), closesAt: Number(election.closed_at ?? election.closes_at),
        secret: election.secret, abstain: election.abstain, quorum: election.quorum,
        results: await outcome(election, ledger), ledger,
      };
    },

    async receipt(hash) {
      const paper = /^0x[0-9a-f]{40}$/.test(hash);
      if (!paper && !/^0x[0-9a-f]{64}$/.test(hash)) fail(400, 'A receipt is 0x followed by 40 characters.');
      const row = await one(
        paper ? 'select election_id from ballots where address = $1 and choice is not null'
          : "select election_id from ledger where hash = $1 and method = 'vote'", [hash]);
      if (!row) fail(404, 'No ballot with that receipt has been cast.');
      const e = await find(row.election_id);
      return { electionId: e.id, title: e.title, phase: phaseOf(e) };
    },

    notices: (user) => db.query('select id, election_id as "electionId", text, is_read as read, created_at as "createdAt" from notices where user_id = $1 order by id desc limit 40', [user.id]),
    readNotices: (user) => db.query('update notices set is_read = true where user_id = $1', [user.id]),
  };
}
