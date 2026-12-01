// Transitional loopback adapter for the isolated Node service.
// Loaded with `node -r` only by the desktop launcher. It never patches a
// process unless the launcher's marker and an explicit token are present.
'use strict';

const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');

const marker = process.env.SIGUO_DESKTOP_ADAPTER === '1';
const serverPort = Number(process.env.PORT || 0);
const shutdownPort = Number(process.env.SIGUO_DESKTOP_SHUTDOWN_PORT || 0);
const token = process.env.SIGUO_DESKTOP_SHUTDOWN_TOKEN || '';
const frontendDir = process.env.SIGUO_DESKTOP_FRONTEND_DIR || '';

let serviceBound = false;

// Serve the embedded desktop UI from the same loopback service that owns
// /api, /secure.js and /socket.io. Only document and /assets routes are taken
// over: changing the page origin would break the same-origin encrypted channel.
const FRONTEND_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};
// Short-circuiting before Express bypasses server.js's global security headers.
// Keep the desktop page under the same policy as every other response.
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'SAMEORIGIN',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self' blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https: http:; " +
    "img-src 'self' blob: data: https: http:; font-src 'self' data: https: http:; connect-src 'self' ws: wss: https: http:; " +
    "object-src 'none'; base-uri 'self'; frame-ancestors 'self';",
};
function frontendRelative(url) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(url, 'http://127.0.0.1').pathname);
  } catch {
    return null;
  }
  const spa = pathname === '/' || pathname === '/index.html' ||
    pathname === '/contests.html' || pathname === '/settings.html' ||
    pathname === '/login.html' || /^\/room\/[A-Za-z0-9]{1,32}\/?$/.test(pathname);
  if (spa) return 'index.html';
  if (!pathname.startsWith('/assets/')) return null;
  const segments = pathname.slice('/assets/'.length).split('/');
  if (segments.some(part => !part || part === '.' || part === '..' || part.includes('\\'))) return null;
  return path.join('assets', ...segments);
}
function serveFrontend(req, res) {
  if (req.method !== 'GET') return false;
  const relative = frontendRelative(req.url || '/');
  if (!relative) return false;
  const full = path.resolve(frontendDir, relative);
  const base = path.resolve(frontendDir) + path.sep;
  if (!full.startsWith(base)) return false;
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': FRONTEND_MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  fs.createReadStream(full).pipe(res);
  return true;
}
if (marker && serverPort > 0 && frontendDir &&
    fs.existsSync(path.join(frontendDir, 'index.html'))) {
  const originalEmit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, ...args) {
    if (event === 'request' && args.length >= 2) {
      const address = this.address();
      if (address && typeof address === 'object' && address.port === serverPort &&
          serveFrontend(args[0], args[1])) {
        return true;
      }
    }
    return originalEmit.apply(this, [event, ...args]);
  };
  console.error('[desktop-adapter] serving embedded frontend from ' + frontendDir);
}

if (marker && serverPort > 0 && shutdownPort > 0 && token) {
  const originalListen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    const first = args[0];
    if (typeof first === 'object' && first !== null) {
      if (first.host === '0.0.0.0' && Number(first.port) === serverPort) {
        args[0] = Object.assign({}, first, { host: '127.0.0.1' });
        console.error('[desktop-adapter] forced loopback bind ' + serverPort);
      }
      if (Number(first.port) === serverPort) {
        this.once('listening', () => { serviceBound = true; });
      }
      return originalListen.apply(this, args);
    }
    if (args[1] === '0.0.0.0' && Number(first) === serverPort) {
      args[1] = '127.0.0.1';
      console.error('[desktop-adapter] forced loopback bind ' + serverPort);
    } else if (first === '0.0.0.0' && Number(args[1]) === serverPort) {
      args[0] = '127.0.0.1';
      console.error('[desktop-adapter] forced loopback bind ' + serverPort);
    }
    if (Number(first) === serverPort || Number(args[1]) === serverPort) {
      this.once('listening', () => { serviceBound = true; });
    }
    return originalListen.apply(this, args);
  };

  const shutdown = http.createServer((req, res) => {
    const remote = req.socket.remoteAddress || '';
    const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (!loopback || req.headers['x-shutdown-token'] !== token) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    if (req.method === 'GET' && req.url === '/identity') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        pid: process.pid,
        servicePort: String(serverPort),
        serviceBound: serviceBound,
      }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/shutdown') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('shutdown accepted');
    // server/server.js already flushes accounts/rooms/moderation/BOT state on SIGINT.
    setTimeout(() => process.emit('SIGINT'), 25);
  });
  shutdown.on('error', (err) => {
    // A listen failure must not become an unhandled 'error' event that crashes
    // the service; the launcher's identity probe will report the missing port.
    console.error('[desktop-adapter] shutdown endpoint error: ' + err.message);
  });
  shutdown.listen(shutdownPort, '127.0.0.1', () => {
    console.error('[desktop-adapter] shutdown endpoint on 127.0.0.1:' + shutdownPort);
  });
  shutdown.unref();
}
