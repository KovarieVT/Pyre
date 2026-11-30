// Pyre server: small HTTP layer (router, JSON bodies, static files with range support).
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './core.js';

export class Router {
  constructor() {
    this.routes = [];
  }
  on(method, pattern, handler, opts = {}) {
    const keys = [];
    const rx = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
    this.routes.push({ method, rx, keys, handler, opts });
  }
  match(method, pathname) {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.rx.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { route: r, params };
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  }
}

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'Request is too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
};
// Uploaded files of these types are always downloaded, never rendered, so an upload can't run script.
const UNSAFE_INLINE = new Set(['.html', '.htm', '.svg', '.js', '.mjs', '.xml', '.xhtml', '.css']);

export function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

// Serves a file from inside `root` (never outside it). `upload: true` applies the stricter upload rules.
export function serveFile(req, res, root, relPath, { upload = false, fallback = null } = {}) {
  let file = path.normalize(path.join(root, relPath));
  if (file !== root && !file.startsWith(root + path.sep)) return sendJson(res, 403, { error: 'Forbidden' });
  let st;
  try {
    st = fs.statSync(file);
    if (st.isDirectory()) {
      file = path.join(file, 'index.html');
      st = fs.statSync(file);
    }
  } catch {
    if (fallback) return serveFile(req, res, root, fallback);
    return sendJson(res, 404, { error: 'Not found' });
  }
  const ext = path.extname(file).toLowerCase();
  const headers = { 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
  if (upload) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    if (UNSAFE_INLINE.has(ext)) {
      headers['Content-Type'] = 'application/octet-stream';
      headers['Content-Disposition'] = 'attachment';
    } else headers['Content-Type'] = mimeFor(file);
  } else {
    headers['Content-Type'] = mimeFor(file);
    headers['Cache-Control'] = 'no-cache';
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? parseInt(range[1], 10) : st.size - parseInt(range[2], 10);
    let end = range[1] && range[2] ? parseInt(range[2], 10) : st.size - 1;
    start = Math.max(0, start);
    end = Math.min(end, st.size - 1);
    if (start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// Fixed-window rate limiter: allow(key, max, windowMs) -> boolean.
export function createLimiter() {
  const hits = new Map();
  const timer = setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  }, 60000);
  timer.unref();
  return (key, max, windowMs) => {
    const t = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < t) hits.set(key, (h = { n: 0, reset: t + windowMs }));
    h.n++;
    return h.n <= max;
  };
}
