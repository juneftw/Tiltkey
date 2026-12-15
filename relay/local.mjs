// Runs worker.js on your own machine with Node, for development and tests (no packages needed).
// It imitates the small part of Cloudflare that the worker uses.
//   PORT=8080 node relay/local.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('./worker.js', import.meta.url), 'utf8');
const { default: worker, Room } = await import('data:text/javascript,' + encodeURIComponent(source));
const assets = new URL('../app/src/main/assets/', import.meta.url);
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', png: 'image/png' };

const NativeResponse = globalThis.Response;
globalThis.Response = class extends NativeResponse {
  constructor(body, init = {}) {
    if (init.status === 101) { super(null); this.upgrade = init.webSocket; } else super(body, init);
  }
};

function frame(text) {
  const data = Buffer.from(text);
  const head = data.length < 126 ? [0x81, data.length] : [0x81, 126, data.length >> 8, data.length & 255];
  return Buffer.concat([Buffer.from(head), data]);
}

class Socket {
  attachment = null;
  queue = [];
  serializeAttachment(a) { this.attachment = a; }
  deserializeAttachment() { return this.attachment; }
  send(text) { this.raw ? this.raw.write(frame(text)) : this.queue.push(text); }
  close() { this.raw?.end(); }
  attach(raw, room) {
    this.raw = raw;
    this.queue.splice(0).forEach(t => this.send(t));
    let buffer = Buffer.alloc(0);
    raw.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 6) {
        let size = buffer[1] & 127, at = 2;
        if (size === 126) { if (buffer.length < 4) return; size = buffer.readUInt16BE(2); at = 4; }
        if (size === 127) return raw.destroy();
        if (buffer.length < at + 4 + size) return;
        const mask = buffer.subarray(at, at + 4), data = Buffer.from(buffer.subarray(at + 4, at + 4 + size));
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
        const op = buffer[0] & 15;
        buffer = buffer.subarray(at + 4 + size);
        if (op === 8) return raw.end();
        if (op === 1) room.webSocketMessage(this, data.toString());
      }
    });
    raw.on('close', () => room.webSocketClose(this));
    raw.on('end', () => raw.end());
    raw.on('error', () => {});
  }
}
globalThis.WebSocketPair = class { constructor() { const s = new Socket(); this[0] = s; this[1] = s; } };

const rooms = new Map();
const env = {
  ASSETS: {
    async fetch(request) {
      const name = new URL(request.url).pathname.slice(1);
      if (!/^[a-z]+\.(html|css|js|png)$/.test(name)) return new Response('Not found', { status: 404 });
      try {
        return new Response(await readFile(new URL(name, assets)), { headers: { 'Content-Type': types[name.split('.')[1]] } });
      } catch { return new Response('Not found', { status: 404 }); }
    },
  },
  ROOMS: {
    idFromName: name => name,
    get(id) {
      if (!rooms.has(id)) {
        const sockets = [];
        const ctx = {
          acceptWebSocket: (s, tags) => { s.tags = tags; sockets.push(s); },
          getWebSockets: tag => sockets.filter(s => s.tags.includes(tag) && !s.raw?.destroyed),
        };
        rooms.set(id, new Room(ctx));
      }
      return rooms.get(id);
    },
  },
};

const toRequest = req => new Request(`http://${req.headers.host}${req.url}`, { headers: req.headers });

const server = http.createServer(async (req, res) => {
  const reply = await worker.fetch(toRequest(req), env);
  res.writeHead(reply.status, Object.fromEntries(reply.headers));
  res.end(Buffer.from(await reply.arrayBuffer()));
});
server.on('upgrade', async (req, raw) => {
  const reply = await worker.fetch(toRequest(req), env);
  if (!reply.upgrade) return raw.destroy();
  const accept = crypto.createHash('sha1')
    .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  raw.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  reply.upgrade.attach(raw, env.ROOMS.get(new URL(req.url, 'http://x').searchParams.get('room')));
});
server.listen(Number(process.env.PORT || 8080), () => console.log('Local relay on port ' + server.address().port));
