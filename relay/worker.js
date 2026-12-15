// Tiltkey's pairing server on Cloudflare Workers. Each code gets one "room" (a Durable
// Object) where the two devices meet. Messages are already encrypted by the devices;
// this only passes them along.

const tell = (socket, what) => { try { socket && socket.send(JSON.stringify({ relay: what })); } catch (e) {} };

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    // Keep-alives are answered without waking the room.
    if (typeof WebSocketRequestResponsePair !== 'undefined')
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"relay":"ping"}', '{"relay":"pong"}'));
  }

  live(role) {
    return this.ctx.getWebSockets(role).find(s => !s.deserializeAttachment().gone);
  }

  async fetch(request) {
    const role = new URL(request.url).searchParams.get('role');
    const otherRole = role === 'host' ? 'ctl' : 'host';
    const [client, server] = Object.values(new WebSocketPair());
    const old = this.live(role);
    if (old) {                                   // a reconnect replaces the stale connection
      old.serializeAttachment({ role, gone: true });
      tell(this.live(otherRole), 'gone');
      try { old.close(4000, 'replaced'); } catch (e) {}
    }
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role, gone: false });
    if (this.live(otherRole)) {
      tell(this.live('host'), 'peer');
      tell(this.live('ctl'), 'peer');
    } else tell(server, 'wait');
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    const { role, gone } = socket.deserializeAttachment();
    if (gone || typeof message !== 'string' || message.length > 16384) return;
    if (message.startsWith('{"relay"')) return tell(socket, 'pong');
    const other = this.live(role === 'host' ? 'ctl' : 'host');
    try { other && other.send(message); } catch (e) {}
  }

  leave(socket) {
    const { role, gone } = socket.deserializeAttachment();
    if (gone) return;
    socket.serializeAttachment({ role, gone: true });
    tell(this.live(role === 'host' ? 'ctl' : 'host'), 'gone');
    try { socket.close(1000, 'bye'); } catch (e) {}
  }

  webSocketClose(socket) { this.leave(socket); }
  webSocketError(socket) { this.leave(socket); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      const room = url.searchParams.get('room') || '';
      const role = url.searchParams.get('role');
      if (!/^[0-9a-f]{32}$/.test(room) || !['host', 'ctl'].includes(role)
          || request.headers.get('Upgrade') !== 'websocket')
        return new Response('Bad request', { status: 400 });
      // Slows down anyone trying to guess codes.
      const address = request.headers.get('CF-Connecting-IP') || 'local';
      if (env.JOINS && !(await env.JOINS.limit({ key: address })).success)
        return new Response('Too many attempts', { status: 429 });
      return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
    }
    // The same web app serves iPhones and other browsers.
    if (url.pathname === '/config.js')
      return new Response("const RELAY = 'same';", { headers: { 'Content-Type': 'text/javascript' } });
    if (url.pathname === '/')
      return env.ASSETS.fetch(new Request(new URL('/controller.html', url)));
    return env.ASSETS.fetch(request);
  },
};
