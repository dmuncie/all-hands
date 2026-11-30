// Networking for All Hands.
// The host browser is the authority. Stations connect to it and send inputs;
// the host sends state snapshots back.
//
// Two transports share one interface:
//   peer  - PeerJS (WebRTC data channels) for real devices. Default.
//   local - BroadcastChannel, for testing several tabs in one browser (?net=local).

const ID_PREFIX = 'allhands-v1-';
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, too easy to misread

export function makeRoomCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
  return s;
}

// ws    - Cloudflare relay (default wherever the relay serves the game)
// peer  - PeerJS direct connections (GitHub Pages fallback, ?net=peer)
// local - BroadcastChannel between tabs, for tests (?net=local)
export function transportName() {
  const q = new URLSearchParams(location.search).get('net');
  if (q === 'local' || q === 'peer' || q === 'ws') return q;
  return location.hostname.endsWith('github.io') ? 'peer' : 'ws';
}
const wsBase = () => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;

// ---------------------------------------------------------------- host side
// handlers: { onOpen(code), onConnect(conn), onData(conn, msg), onClose(conn), onError(err) }
// conn: { id, send(msg), close() }
export function hostRoom(handlers) {
  const t = transportName();
  return t === 'local' ? hostLocal(handlers) : t === 'ws' ? hostWs(handlers) : hostPeer(handlers);
}

// Host over the Cloudflare relay. Survives short drops: it reconnects to the
// same room code and the relay hands back every station still waiting.
function hostWs(h) {
  let code = makeRoomCode(), ws = null, opened = false, retry = 0, closedByUs = false;
  const conns = new Map();
  const connect = () => {
    ws = new WebSocket(`${wsBase()}/room/${code}/ws?as=host`);
    ws.onmessage = (ev) => {
      const d = ev.data;
      if (d[0] === '{') {
        const m = JSON.parse(d);
        if (m.sys === 'taken') { code = makeRoomCode(); return; } // close follows; reconnect picks the new code
        if (m.sys === 'ok') { retry = 0; if (!opened) { opened = true; h.onOpen(code); } }
        return;
      }
      const kind = d[0], bar = d.indexOf('|'), id = kind === 'M' ? d.slice(1, bar) : d.slice(1);
      if (kind === 'O') {
        const conn = { id, send: (m) => wsSend('U' + id + '|' + JSON.stringify(m)), close: () => wsSend('K' + id) };
        conns.set(id, conn); h.onConnect(conn);
      } else if (kind === 'C') { const c = conns.get(id); if (c) { conns.delete(id); h.onClose(c); } }
      else if (kind === 'M') { const c = conns.get(id); if (c) h.onData(c, JSON.parse(d.slice(bar + 1))); }
    };
    ws.onclose = () => {
      if (closedByUs) return;
      // Forget stations for now; the relay re-announces them when we're back.
      for (const c of conns.values()) h.onClose(c);
      conns.clear();
      setTimeout(connect, Math.min(4000, 500 * ++retry));
    };
    ws.onerror = () => { if (!opened && retry > 3) h.onError({ type: 'network', message: 'Could not reach the game server' }); };
  };
  const wsSend = (str) => { if (ws && ws.readyState === 1) ws.send(str); };
  connect();
  return {
    get code() { return code; },
    broadcast: (m) => wsSend('A' + JSON.stringify(m)),
    close: () => { closedByUs = true; ws && ws.close(); },
  };
}

function hostPeer(h) {
  let peer, code, tries = 0;
  const start = () => {
    code = makeRoomCode();
    peer = new window.Peer(ID_PREFIX + code, { debug: 1 });
    peer.on('open', () => h.onOpen(code));
    peer.on('connection', (dc) => {
      const conn = { id: dc.connectionId, send: (m) => { if (dc.open) dc.send(m); }, close: () => dc.close() };
      dc.on('open', () => h.onConnect(conn));
      dc.on('data', (m) => h.onData(conn, m));
      dc.on('close', () => h.onClose(conn));
      dc.on('error', () => h.onClose(conn));
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { /* retry below */ } });
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id' && tries++ < 5) { peer.destroy(); start(); return; }
      h.onError(err);
    });
  };
  start();
  return { get code() { return code; }, close: () => peer && peer.destroy() };
}

function hostLocal(h) {
  const code = makeRoomCode();
  const bc = new BroadcastChannel(ID_PREFIX + code);
  const conns = new Map();
  bc.onmessage = (ev) => {
    const { from, to, kind, data } = ev.data;
    if (to !== 'host') return;
    if (kind === 'connect') {
      const conn = { id: from, send: (m) => bc.postMessage({ from: 'host', to: from, kind: 'data', data: m }), close: () => bc.postMessage({ from: 'host', to: from, kind: 'close' }) };
      conns.set(from, conn);
      conn.send({ t: '_open' });
      h.onConnect(conn);
    } else if (kind === 'data' && conns.has(from)) {
      h.onData(conns.get(from), data);
    } else if (kind === 'close' && conns.has(from)) {
      const c = conns.get(from); conns.delete(from); h.onClose(c);
    }
  };
  setTimeout(() => h.onOpen(code), 0);
  return { code, close: () => bc.close() };
}

// ------------------------------------------------------------- station side
// handlers: { onOpen(), onData(msg), onClose(), onError(err) }
export function joinRoom(code, h) {
  const t = transportName();
  return t === 'local' ? joinLocal(code, h) : t === 'ws' ? joinWs(code, h) : joinPeer(code, h);
}

function joinWs(code, h) {
  const ws = new WebSocket(`${wsBase()}/room/${code.toUpperCase()}/ws?as=station`);
  let open = false, done = false;
  const finish = (fn) => { if (!done) { done = true; fn(); } };
  const timer = setTimeout(() => finish(() => { h.onError({ type: 'timeout', message: 'Could not reach the game server' }); try { ws.close(); } catch (e) {} }), 10000);
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.sys === 'ok') { open = true; clearTimeout(timer); h.onOpen(); return; }
    if (m.sys === 'nohost') return finish(() => { clearTimeout(timer); h.onError({ type: 'no-room', message: 'No game with that code' }); });
    if (m.sys === 'full') return finish(() => { clearTimeout(timer); h.onError({ type: 'full', message: 'That room is full' }); });
    if (m.sys) { h.onData({ t: '_' + m.sys }); return; } // hostlost, hostback, hostgone
    h.onData(m);
  };
  ws.onclose = () => { clearTimeout(timer); if (open) finish(() => h.onClose()); else finish(() => h.onError({ type: 'network', message: 'Could not reach the game server' })); };
  return {
    send: (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); },
    close: () => { done = true; try { ws.close(); } catch (e) {} },
  };
}

function joinPeer(code, h) {
  const peer = new window.Peer({ debug: 1 });
  let dc = null, closed = false;
  const fail = (err) => { if (!closed) { closed = true; h.onError(err); try { peer.destroy(); } catch (e) {} } };
  peer.on('open', () => {
    dc = peer.connect(ID_PREFIX + code.toUpperCase(), { reliable: true, serialization: 'json' });
    const timer = setTimeout(() => fail({ type: 'timeout', message: 'Could not reach that room' }), 10000);
    dc.on('open', () => { clearTimeout(timer); h.onOpen(); });
    dc.on('data', (m) => h.onData(m));
    dc.on('close', () => { if (!closed) { closed = true; h.onClose(); try { peer.destroy(); } catch (e) {} } });
    dc.on('error', fail);
  });
  peer.on('error', (err) => fail(err.type === 'peer-unavailable' ? { type: 'no-room', message: 'No game with that code' } : err));
  return {
    send: (m) => { if (dc && dc.open) dc.send(m); },
    close: () => { closed = true; try { peer.destroy(); } catch (e) {} },
  };
}

function joinLocal(code, h) {
  const me = 'st-' + Math.random().toString(36).slice(2, 9);
  const bc = new BroadcastChannel(ID_PREFIX + code.toUpperCase());
  let open = false, closed = false;
  const timer = setTimeout(() => { if (!open) { closed = true; h.onError({ type: 'no-room', message: 'No game with that code' }); bc.close(); } }, 3000);
  bc.onmessage = (ev) => {
    const { to, kind, data } = ev.data;
    if (to !== me || closed) return;
    if (kind === 'data' && data && data.t === '_open') { open = true; clearTimeout(timer); h.onOpen(); return; }
    if (kind === 'data') h.onData(data);
    if (kind === 'close') { closed = true; h.onClose(); bc.close(); }
  };
  bc.postMessage({ from: me, to: 'host', kind: 'connect' });
  return {
    send: (m) => { if (!closed) bc.postMessage({ from: me, to: 'host', kind: 'data', data: m }); },
    close: () => { if (!closed) { closed = true; bc.postMessage({ from: me, to: 'host', kind: 'close' }); bc.close(); } },
  };
}
