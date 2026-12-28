// Serves web/ and the API on one port. Data is kept in .pgdata/ (PGlite) unless
// DATABASE_URL points at a real Postgres.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../server/http.js';

process.env.PGLITE_DIR ??= '.pgdata';
const root = fileURLToPath(new URL('../web/', import.meta.url));
const headers = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8')).headers[0].headers;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const port = Number(process.env.PORT || 4900);

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname.startsWith('/api/')) return handle(req, res, pathname.slice(5));
  for (const h of headers) res.setHeader(h.key, h.value);
  let file = normalize(join(root, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(root.replace(/[\\/]$/, '') + sep)) file = join(root, 'index.html');
  try {
    const body = await readFile(file);
    res.setHeader('content-type', `${types[extname(file)] ?? 'application/octet-stream'}; charset=utf-8`);
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end('Not found');
  }
}).listen(port, () => console.log(`http://localhost:${port}`));
