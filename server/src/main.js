// Pyre server: wires storage, API and gateway onto one HTTP server.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createCore, HttpError } from './core.js';
import { createGateway } from './gateway.js';
import { createApi } from './api.js';
import { readBody, sendJson, serveFile } from './http.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));

export function createPyreServer({ dataDir, clientDir = null, quiet = false, iceServers } = {}) {
  const memory = dataDir === ':memory:';
  const uploadDir = path.resolve(memory ? fs.mkdtempSync(path.join(os.tmpdir(), 'pyre-up-')) : path.join(dataDir, 'uploads'));
  fs.mkdirSync(uploadDir, { recursive: true });
  const cfg = {
    version: pkg.version,
    uploadDir,
    maxUpload: (Number(process.env.PYRE_MAX_UPLOAD_MB) || 25) * 1024 * 1024,
    maxMessage: 4000,
    iceServers: iceServers || (process.env.PYRE_ICE ? JSON.parse(process.env.PYRE_ICE) : [{ urls: 'stun:stun.l.google.com:19302' }]),
  };
  const { db, q, tx } = openDb(memory ? ':memory:' : path.resolve(dataDir));
  const core = createCore({ q, tx });
  const gw = createGateway({ core, q, cfg });
  const router = createApi({ core, q, tx, gw, cfg });
  const client = clientDir && fs.existsSync(clientDir) ? path.resolve(clientDir) : null;

  async function api(req, res, url) {
    const m = router.match(req.method, url.pathname.slice(4));
    if (!m) return sendJson(res, 404, { error: 'Not found' });
    if (m.methodNotAllowed) return sendJson(res, 405, { error: 'Method not allowed' });
    const token = String(req.headers.authorization || '').replace(/^(Bot|Bearer)\s+/i, '').trim();
    let user = null;
    if (!m.route.opts.public) {
      user = core.userFromToken(token);
      if (!user) return sendJson(res, 401, { error: 'Not signed in' });
    }
    let body = {};
    if (!m.route.opts.raw && req.method !== 'GET' && req.method !== 'DELETE') {
      const buf = await readBody(req, 1024 * 1024);
      if (buf.length) {
        try {
          body = JSON.parse(buf.toString('utf8'));
        } catch {
          return sendJson(res, 400, { error: 'Invalid JSON' });
        }
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
    }
    const ip = req.socket.remoteAddress || '';
    const out = await m.route.handler({ req, res, user, token, params: m.params, query: Object.fromEntries(url.searchParams), body, ip });
    sendJson(res, 200, out === undefined ? { ok: true } : out);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Filename');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('Access-Control-Max-Age', '86400');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method === 'GET' || req.method === 'HEAD') {
        let p;
        try {
          p = decodeURIComponent(url.pathname);
        } catch {
          return sendJson(res, 400, { error: 'Bad path' });
        }
        if (p.startsWith('/files/')) return serveFile(req, res, uploadDir, p.slice(7), { upload: true });
        if (client) return serveFile(req, res, client, p === '/' ? 'index.html' : p.slice(1));
      }
      sendJson(res, 404, { error: 'Not found' });
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
      console.error('[pyre]', e);
      sendJson(res, 500, { error: 'Something went wrong on the server' });
    }
  });
  gw.attach(server);

  return {
    server, core, gw, q, cfg,
    listen: (port, host) =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          if (!quiet) console.log(`Pyre server ${pkg.version} listening on http://${host}:${server.address().port}`);
          resolve(server.address().port);
        });
      }),
    close: () =>
      new Promise((resolve) => {
        gw.close();
        server.close(() => {
          db.close();
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

export function startFromCli(argv) {
  const arg = (name, fallback) => {
    const i = argv.indexOf('--' + name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  const app = createPyreServer({
    dataDir: arg('data', process.env.PYRE_DATA || path.join(here, '..', 'data')),
    clientDir: arg('client', path.join(here, '..', '..', 'client')),
  });
  const port = Number(arg('port', process.env.PYRE_PORT || 7979));
  const host = arg('host', process.env.PYRE_HOST || '127.0.0.1');
  app.listen(port, host).catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is another Pyre server running?` : e);
    process.exit(1);
  });
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
