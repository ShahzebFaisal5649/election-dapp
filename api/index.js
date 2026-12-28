import { handle } from '../server/http.js';

export default function handler(req, res) {
  // vercel.json rewrites /api/<route> to /api/index?route=<route>.
  const url = new URL(req.url, 'http://localhost');
  const route = url.searchParams.get('route') ?? url.pathname.replace(/^\/api\/?/, '');
  return handle(req, res, route);
}
