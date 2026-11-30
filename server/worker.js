// All Hands relay server: one Durable Object per room code.
// The host's browser still runs the ship; this just moves messages between
// the host and the stations, so play works across any internet connection.
//
// Wire format (strings, kept tiny because they flow 10 times a second):
//   host -> room:  "A<json>" broadcast to all stations
//                  "U<id>|<json>" to one station
//                  "K<id>" kick a station
//   room -> host:  "O<id>" station joined, "C<id>" station left, "M<id>|<json>" station message
//   station <-> room: plain JSON. Room also sends {"sys": "..."} notices.
import { DurableObject } from 'cloudflare:workers';

const HOST_GRACE_MS = 30000; // how long stations wait for a host that dropped

export class Room extends DurableObject {
  async fetch(req) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const as = new URL(req.url).searchParams.get('as');
    const [client, server] = Object.values(new WebSocketPair());
    const hosts = this.ctx.getWebSockets('host');

    if (as === 'host') {
      if (hosts.length) { // code already in use: tell the host to pick another
        server.accept(); server.send(JSON.stringify({ sys: 'taken' })); server.close(4001, 'Room code taken');
        return new Response(null, { status: 101, webSocket: client });
      }
      this.ctx.acceptWebSocket(server, ['host']);
      server.send(JSON.stringify({ sys: 'ok' }));
      await this.ctx.storage.deleteAlarm();
      // A host coming back after a drop gets every station that is still here.
      for (const st of this.ctx.getWebSockets('st')) {
        const { id } = st.deserializeAttachment();
        server.send('O' + id);
        st.send(JSON.stringify({ sys: 'hostback' }));
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    const stations = this.ctx.getWebSockets('st');
    if (!hosts.length && !stations.length) {
      server.accept(); server.send(JSON.stringify({ sys: 'nohost' })); server.close(4004, 'No game with that code');
      return new Response(null, { status: 101, webSocket: client });
    }
    if (stations.length >= 12) {
      server.accept(); server.send(JSON.stringify({ sys: 'full' })); server.close(4003, 'Room full');
      return new Response(null, { status: 101, webSocket: client });
    }
    const id = crypto.randomUUID().slice(0, 8);
    this.ctx.acceptWebSocket(server, ['st', 'st:' + id]);
    server.serializeAttachment({ id });
    server.send(JSON.stringify({ sys: 'ok', host: hosts.length > 0 }));
    for (const h of hosts) h.send('O' + id);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, msg) {
    if (typeof msg !== 'string') return;
    if (this.ctx.getTags(ws).includes('host')) {
      const kind = msg[0];
      if (kind === 'A') { const body = msg.slice(1); for (const st of this.ctx.getWebSockets('st')) safeSend(st, body); }
      else if (kind === 'U') { const bar = msg.indexOf('|'); for (const st of this.ctx.getWebSockets('st:' + msg.slice(1, bar))) safeSend(st, msg.slice(bar + 1)); }
      else if (kind === 'K') { for (const st of this.ctx.getWebSockets('st:' + msg.slice(1))) try { st.close(4002, 'Removed by host'); } catch (e) {} }
      return;
    }
    const { id } = ws.deserializeAttachment();
    for (const h of this.ctx.getWebSockets('host')) safeSend(h, 'M' + id + '|' + msg);
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch (e) {}
    await this.gone(ws);
  }
  async webSocketError(ws) { await this.gone(ws); }

  async gone(ws) {
    if (this.ctx.getTags(ws).includes('host')) {
      if (this.ctx.getWebSockets('host').some((h) => h !== ws)) return;
      for (const st of this.ctx.getWebSockets('st')) safeSend(st, JSON.stringify({ sys: 'hostlost' }));
      await this.ctx.storage.setAlarm(Date.now() + HOST_GRACE_MS);
    } else {
      const { id } = ws.deserializeAttachment() || {};
      if (id) for (const h of this.ctx.getWebSockets('host')) safeSend(h, 'C' + id);
    }
  }

  // The host never came back: end the game for everyone still waiting.
  async alarm() {
    if (this.ctx.getWebSockets('host').length) return;
    for (const st of this.ctx.getWebSockets('st')) { safeSend(st, JSON.stringify({ sys: 'hostgone' })); try { st.close(4005, 'Host left'); } catch (e) {} }
  }
}

function safeSend(ws, data) { try { ws.send(data); } catch (e) { /* socket already closing */ } }

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/room\/([A-Z]{4})\/ws$/);
    if (m) return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    if (url.pathname === '/api/ping') return new Response('ok');
    return env.ASSETS.fetch(req);
  },
};
