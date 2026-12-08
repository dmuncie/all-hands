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

// ------------------------------------------------------------- feedback
// One Durable Object holds every playtest response in SQLite.
const PICK = {
  role: ['helm', 'tactical', 'engineering', 'science', 'captain'],
  outcome: ['won', 'destroyed', 'quit'],
  again: ['definitely', 'maybe', 'no'],
  busy: ['bored', 'right', 'overwhelmed'],
  talk: ['hardly', 'some', 'constantly'],
};
const TEXT = ['idle', 'confusing', 'best', 'bugs', 'contact', 'device', 'mode', 'room'];

export class Feedback extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS fb (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, room TEXT, role TEXT, outcome TEXT, mode TEXT,
      secs INTEGER, humans INTEGER, fps INTEGER, again TEXT, busy TEXT, talk TEXT, idle TEXT, confusing TEXT, best TEXT, bugs TEXT, contact TEXT, device TEXT, dedupe TEXT UNIQUE)`);
    this.recent = new Map(); // ip -> [timestamps], a simple spam brake
  }
  async fetch(req) {
    if (req.method === 'POST') {
      const ip = req.headers.get('CF-Connecting-IP') || 'local', now = Date.now();
      const hits = (this.recent.get(ip) || []).filter((t) => now - t < 3600e3);
      if (hits.length >= 20) return json({ ok: false, error: 'Too many responses from this network. Try later.' }, 429);
      hits.push(now); this.recent.set(ip, hits);
      let b; try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'Bad request' }, 400); }
      const row = {};
      for (const [k, allowed] of Object.entries(PICK)) row[k] = allowed.includes(b[k]) ? b[k] : null;
      for (const k of TEXT) row[k] = typeof b[k] === 'string' ? b[k].slice(0, 500) : null;
      for (const k of ['secs', 'humans', 'fps']) row[k] = Number.isFinite(+b[k]) ? Math.round(+b[k]) : null;
      if (!row.again && !row.busy && !row.idle && !row.confusing && !row.best && !row.bugs) return json({ ok: false, error: 'Empty response' }, 400);
      const count = this.sql.exec('SELECT COUNT(*) AS n FROM fb').one().n;
      if (count >= 20000) return json({ ok: false, error: 'Feedback storage full' }, 507);
      const dedupe = typeof b.dedupe === 'string' ? b.dedupe.slice(0, 80) : null;
      try {
        this.sql.exec(`INSERT INTO fb (at, room, role, outcome, mode, secs, humans, fps, again, busy, talk, idle, confusing, best, bugs, contact, device, dedupe)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, new Date().toISOString(), row.room, row.role, row.outcome, row.mode, row.secs, row.humans, row.fps,
          row.again, row.busy, row.talk, row.idle, row.confusing, row.best, row.bugs, row.contact, row.device, dedupe);
      } catch (e) { if (!String(e).includes('UNIQUE')) throw e; }
      return json({ ok: true });
    }
    const rows = this.sql.exec('SELECT * FROM fb ORDER BY id DESC LIMIT 5000').toArray();
    return json({ ok: true, rows });
  }
}

// Campaigns: one small JSON save per campaign code (ship name, crew roster, missions flown, story flags).
// No accounts: whoever has the code can load and continue it, the way a group shares a save.
const CAMP_CODE = /^[A-Z]{3,8}-[A-Z0-9]{3}$/;
export class Campaign extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.recent = []; }
  async fetch(req) {
    if (req.method === 'GET') {
      const c = await this.ctx.storage.get('c');
      return c ? json({ ok: true, campaign: c }) : json({ ok: false, error: 'No campaign with that code' }, 404);
    }
    if (req.method === 'PUT') {
      const now = Date.now(); this.recent = this.recent.filter((t) => now - t < 60e3);
      if (this.recent.length >= 30) return json({ ok: false, error: 'Saving too often' }, 429);
      this.recent.push(now);
      let c; try { c = await req.json(); } catch (e) { return json({ ok: false, error: 'Bad request' }, 400); }
      if (!c || typeof c !== 'object' || Array.isArray(c)) return json({ ok: false, error: 'Bad campaign' }, 400);
      c.savedAt = new Date().toISOString();
      await this.ctx.storage.put('c', c);
      return json({ ok: true });
    }
    return json({ ok: false, error: 'Method not allowed' }, 405);
  }
}

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// Constant-time-ish compare so the key can't be guessed letter by letter.
function sameKey(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function safeSend(ws, data) { try { ws.send(data); } catch (e) { /* socket already closing */ } }

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/room\/([A-Z]{4})\/ws$/);
    if (m) return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    if (url.pathname === '/api/ping') return new Response('ok');
    const cm = url.pathname.match(/^\/api\/campaign\/([A-Za-z0-9-]{7,12})$/);
    if (cm) {
      const id = cm[1].toUpperCase();
      if (!CAMP_CODE.test(id)) return json({ ok: false, error: 'Bad campaign code' }, 400);
      if (req.method === 'PUT' && Number(req.headers.get('content-length') || 0) > 32000) return json({ ok: false, error: 'Too large' }, 413);
      return env.CAMPAIGNS.get(env.CAMPAIGNS.idFromName(id)).fetch(req);
    }
    if (url.pathname === '/api/feedback') {
      const box = env.FEEDBACK.get(env.FEEDBACK.idFromName('all'));
      if (req.method === 'POST') {
        if (Number(req.headers.get('content-length') || 0) > 8000) return json({ ok: false, error: 'Too large' }, 413);
        return box.fetch(req);
      }
      if (req.method === 'GET') {
        if (!env.FEEDBACK_KEY) return json({ ok: false, error: 'Results password not set up yet' }, 503);
        if (!sameKey(req.headers.get('x-results-key'), env.FEEDBACK_KEY)) return json({ ok: false, error: 'Wrong password' }, 401);
        return box.fetch(new Request(req.url, { method: 'GET' }));
      }
      return json({ ok: false, error: 'Method not allowed' }, 405);
    }
    return env.ASSETS.fetch(req);
  },
};
