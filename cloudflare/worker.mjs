import { DurableObject } from 'cloudflare:workers';
import { create, seat, play, markFor } from './game.mjs';

const DAY = 86400000;
const open = socket => socket.readyState === 1;

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return Response.json({ service: 'prism-xo', protocol: 1 });
    if (request.headers.get('Origin') !== env.GAME_ORIGIN ||
        request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
        !/^\/room\/[a-f0-9]{16}$/.test(url.pathname) || url.search) {
      return new Response('Unavailable', { status: 403 });
    }
    return env.ROOMS.getByName(url.pathname.slice(6)).fetch(request);
  }
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = ctx.storage.kv.get('room');
  }

  fetch() {
    if (this.ctx.getWebSockets().length >= 12) return new Response('Room full', { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role: '', since: Date.now(), count: 0 });
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(sender, id) {
    if (!this.room) return;
    const audience = this.ctx.getWebSockets().filter(open).map(ws => [ws, ws.deserializeAttachment().role]);
    for (const [ws, role] of audience) {
      if (!role) continue;
      const opponent = role === 'host' ? 'guest' : 'host';
      ws.send(JSON.stringify({
        id: ws === sender ? id : 0, role, mark: markFor(this.room, role),
        opponentOnline: audience.some(([, r]) => r === opponent), ...this.room.game
      }));
    }
  }

  async webSocketMessage(ws, data) {
    const now = Date.now();
    const info = ws.deserializeAttachment();
    if (now - info.since >= 1000) { info.since = now; info.count = 0; }
    if (++info.count > 32) return ws.close(1008, 'Too many messages');
    ws.serializeAttachment(info);
    if (this.room && now >= this.room.expires) return this.alarm();
    if (typeof data !== 'string') {
      // 80 ms of 16 kHz mono PCM. Never save voice or send it to spectators.
      if (!this.room || !markFor(this.room, info.role) || data.byteLength !== 2560) {
        return ws.close(1008, 'Voice unavailable');
      }
      const target = info.role === 'host' ? 'guest' : 'host';
      for (const peer of this.ctx.getWebSockets()) {
        if (open(peer) && peer.deserializeAttachment().role === target) peer.send(data);
      }
      return;
    }
    if (data.length > 1024) return ws.close(1009, 'Message too large');
    let msg;
    try { msg = JSON.parse(data); } catch { return ws.close(1008, 'Invalid message'); }
    if (!Number.isSafeInteger(msg?.id) || msg.id <= 0) return ws.close(1008, 'Invalid message');
    const previous = this.room?.game.version;
    try {
      if (!info.role) {
        if (msg.action === 'create') {
          if (this.room) throw new Error('Room already exists.');
          this.room = create(msg);
          info.role = 'host';
        } else {
          if (!this.room) throw new Error('Room expired.');
          info.role = seat(this.room, msg);
        }
        if (info.role !== 'spectator') {
          for (const peer of this.ctx.getWebSockets()) {
            if (peer !== ws && open(peer) && peer.deserializeAttachment().role === info.role) {
              peer.close(4001, 'Seat opened in another tab');
            }
          }
        }
        ws.serializeAttachment(info);
      } else play(this.room, info.role, msg);
    } catch (error) {
      ws.send(JSON.stringify({ id: msg.id, error: error.message }));
      if (!info.role) ws.close(4004, 'Cannot join');
      return;
    }
    if (previous !== this.room.game.version) {
      this.room.expires = now + DAY;
      this.ctx.storage.kv.put('room', this.room);
      await this.ctx.storage.setAlarm(this.room.expires);
    }
    this.broadcast(ws, msg.id);
  }

  webSocketClose(ws, code) {
    if (ws.readyState < 2) ws.close(1000, 'Closed');
    if (code !== 4001) this.broadcast();
  }

  async alarm() {
    if (this.room && this.room.expires > Date.now()) {
      return this.ctx.storage.setAlarm(this.room.expires);
    }
    this.room = null;
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'Room expired');
    await this.ctx.storage.deleteAll();
  }
}
