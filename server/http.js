// HTTP layer shared by the Vercel function and the local dev server.
import { createService, HttpError, SESSION_DAYS } from './service.js';
import { openDatabase } from './db.js';

let servicePromise;
export function setDatabase(db) {
  servicePromise = Promise.resolve(createService(db));
}
function service() {
  if (!servicePromise) {
    if (process.env.VERCEL && !process.env.DATABASE_URL) {
      throw new HttpError(503, 'Accounts are not available yet: no database is connected to this deployment.');
    }
    servicePromise = openDatabase({ dataDir: process.env.PGLITE_DIR }).then(createService);
    servicePromise.catch(() => { servicePromise = undefined; });
  }
  return servicePromise;
}

const ROUTES = [
  ['POST', 'auth/register', false, (s, c) => s.register(c.body)],
  ['POST', 'auth/login', false, (s, c) => s.login(c.body)],
  ['POST', 'auth/logout', false, (s, c) => s.logout(c.token).then(() => ({ clear: true }))],
  ['POST', 'auth/logout-all', true, (s, c) => s.logoutAll(c.user).then(() => ({ clear: true }))],
  ['GET', 'me', false, (s, c) => ({ user: c.user ? s.publicUser(c.user) : null })],
  ['PATCH', 'me', true, (s, c) => s.updateAccount(c.user, c.body)],
  ['DELETE', 'me', true, (s, c) => s.deleteAccount(c.user, c.body).then(() => ({ clear: true }))],
  ['GET', 'elections', true, (s, c) => s.list(c.user)],
  ['POST', 'elections', true, (s, c) => s.create(c.user, c.body)],
  ['POST', 'elections/example', true, (s, c) => s.createExample(c.user)],
  ['GET', 'elections/:id', true, (s, c) => s.view(c.p.id, c.user)],
  ['PATCH', 'elections/:id', true, (s, c) => s.edit(c.user, c.p.id, c.body)],
  ['DELETE', 'elections/:id', true, (s, c) => s.remove(c.user, c.p.id)],
  ['POST', 'elections/:id/candidates', true, (s, c) => s.addCandidate(c.user, c.p.id, c.body)],
  ['DELETE', 'elections/:id/candidates/:sub', true, (s, c) => s.removeCandidate(c.user, c.p.id, c.p.sub)],
  ['POST', 'elections/:id/voters', true, (s, c) => s.addVoters(c.user, c.p.id, c.body)],
  ['POST', 'elections/:id/voters/me', true, (s, c) => s.addSelf(c.user, c.p.id)],
  ['DELETE', 'elections/:id/voters/:sub', true, (s, c) => s.removeVoter(c.user, c.p.id, c.p.sub)],
  ['POST', 'elections/:id/voters/:sub/reissue', true, (s, c) => s.reissue(c.user, c.p.id, c.p.sub)],
  ['POST', 'elections/:id/voters/reissue', true, (s, c) => s.reissueAll(c.user, c.p.id)],
  ['POST', 'elections/:id/open', true, (s, c) => s.open(c.user, c.p.id)],
  ['POST', 'elections/:id/schedule', true, (s, c) => s.schedule(c.user, c.p.id, c.body)],
  ['DELETE', 'elections/:id/schedule', true, (s, c) => s.unschedule(c.user, c.p.id)],
  ['POST', 'elections/:id/remind', true, (s, c) => s.remind(c.user, c.p.id)],
  ['POST', 'elections/:id/duplicate', true, (s, c) => s.duplicate(c.user, c.p.id)],
  ['GET', 'elections/:id/audit', true, (s, c) => s.auditLog(c.user, c.p.id)],
  ['POST', 'elections/:id/close', true, (s, c) => s.close(c.user, c.p.id)],
  ['POST', 'elections/:id/vote', true, (s, c) => s.vote(c.user, c.p.id, c.body)],
  ['GET', 'invites/:id', false, (s, c) => s.invite(c.p.id, c.user)],
  ['POST', 'invites/:id/claim', true, (s, c) => s.claim(c.user, c.p.id)],
  ['GET', 'public/:id', false, (s, c) => s.publicRecord(c.p.id)],
  ['GET', 'receipts/:id', false, (s, c) => s.receipt(c.p.id)],
  ['GET', 'notices', true, (s, c) => s.notices(c.user)],
  ['POST', 'notices/read', true, (s, c) => s.readNotices(c.user).then(() => ({ ok: true }))],
];

function match(method, path) {
  const parts = path.split('/').filter(Boolean);
  for (const [m, pattern, auth, run] of ROUTES) {
    const want = pattern.split('/');
    if (m !== method || want.length !== parts.length) continue;
    const p = {};
    if (want.every((w, i) => (w.startsWith(':') ? (p[w.slice(1)] = parts[i]) : w === parts[i]))) return { auth, run, p, pattern };
  }
  return null;
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new HttpError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}

// "Origin: null" and other junk must be refused, not crash URL parsing.
const hostOf = (origin) => { try { return new URL(origin).host; } catch { return null; } };

// Whole organisations vote from behind one address, so only password guessing is kept tight.
const LIMITS = [[/^auth\/login/, 20], [/^auth\/register/, 120], [/^invites/, 600]];

const cookie = (token, req) => {
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.VERCEL ? '; Secure' : '';
  return `session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_DAYS * 86400 : 0}${secure}`;
};

export async function handle(req, res, path) {
  const send = (status, data) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify(data ?? { ok: true }));
  };
  try {
    const route = match(req.method, path);
    if (!route) return send(404, { error: 'Not found.' });
    let body = {};
    if (req.method !== 'GET') {
      // Cross-site forms cannot send this content type without a CORS preflight.
      if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, 'Send JSON.');
      const origin = req.headers.origin;
      if (origin && hostOf(origin) !== req.headers.host) throw new HttpError(403, 'Cross-site request refused.');
      body = await readBody(req);
      if (!body || typeof body !== 'object') throw new HttpError(400, 'Send a JSON object.');
    }
    const s = await service();
    const token = /(?:^|;\s*)session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const user = await s.userForToken(token);
    if (route.auth && !user) throw new HttpError(401, 'Sign in to continue.');
    // x-real-ip is set by Vercel; anywhere else a client could forge it to dodge the limits.
    const ip = String((process.env.VERCEL && req.headers['x-real-ip']) || req.socket?.remoteAddress || 'unknown');
    const max = LIMITS.find(([re]) => re.test(route.pattern))?.[1];
    if (max) await s.limit(`${route.pattern}:${ip}`, max, 600);
    if (req.method !== 'GET') await s.limit(`write:${ip}`, 240, 60);
    let out = await route.run(s, { body, token, user, p: route.p });
    if (out?.token) {
      res.setHeader('set-cookie', cookie(out.token, req));
      out = { user: out.user };
    } else if (out?.clear) {
      res.setHeader('set-cookie', cookie('', req));
      out = { ok: true };
    }
    send(200, out);
  } catch (error) {
    if (error instanceof SyntaxError) return send(400, { error: 'The request body is not valid JSON.' });
    if (error instanceof HttpError) return send(error.status, { error: error.message });
    console.error(error);
    send(500, { error: 'Something went wrong on our side.' });
  }
}
