// Test helpers: TELEMETRY on a port in 5620-5649 and raw HTTP requests (fetch can't set Host).
// No network anywhere but loopback, and never the real replay folder.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, createSession } from '../server.mjs';
import { parseRemote, REMOTE_OFF } from '../lib/remote.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const quietLog = { info() {}, warn() {}, error() {}, log() {} };
export const TAILNET = 'pc.tailnet.ts.net';
export const LOGIN = 'jess@example.com';
export const REMOTE = parseRemote({ hosts: [TAILNET], allowedLogins: [LOGIN] });

/** Listens on the first free port in 5620-5649. */
export async function listen(t, server) {
  for (let port = 5620; port <= 5649; port++) {
    const ok = await new Promise((resolve, reject) => {
      const onError = (err) => (err.code === 'EADDRINUSE' ? resolve(false) : reject(err));
      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => { server.off('error', onError); resolve(true); });
    });
    if (ok) {
      t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
      return port;
    }
  }
  throw new Error('No free port in 5620-5649.');
}

/** TELEMETRY's server around `backend` on a test port. -> { port, server, session } */
export async function startApp(t, { backend, remote = REMOTE_OFF, demo = false, log = quietLog, session = createSession('test-token-0123456789') } = {}) {
  const server = createServer({ backend, remote, demo, log, session });
  const port = await listen(t, server);
  return { port, server, session };
}

/** A raw HTTP request. The Host is 127.0.0.1:<port> unless given. -> { status, headers, json, text, body } */
export function request(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    const all = { host: `127.0.0.1:${port}`, ...headers, ...(data !== null ? { 'content-length': Buffer.byteLength(data) } : {}) };
    for (const k of Object.keys(all)) if (all[k] === undefined) delete all[k];
    // A new test can reuse a port while Node 22 still has the previous server's socket pooled.
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: all, setHost: false, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, json, text, body: buf });
      });
    });
    req.on('error', reject);
    if (data !== null) req.write(data);
    req.end();
  });
}

/** The headers the page sends on a read. */
export const reading = (token = 'test-token-0123456789') => ({ 'x-telemetry': '1', 'x-telemetry-token': token, 'sec-fetch-site': 'same-origin' });

/** The headers the page sends on its one write. */
export const writing = (port, token = 'test-token-0123456789') => ({ ...reading(token), 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` });

/** What Tailscale Serve adds for a signed-in tailnet user. */
export const viaServe = (port, login = LOGIN) => ({ host: `${TAILNET}:${port}`, 'x-forwarded-for': '100.101.102.103', 'x-forwarded-host': `${TAILNET}:${port}`, 'x-forwarded-proto': 'https', 'tailscale-user-login': login, 'tailscale-user-name': 'Jess' });
