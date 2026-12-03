// 3D layer for the main screen (host only). Draws the ships, relay, sentry and debris with three.js
// underneath the 2D canvas, which still draws labels, rings, torpedoes, beams and explosions on top.
// Models are CC0: Quaternius (Ultimate Spaceships, Ultimate Space Kit) and Kenney (Space Kit).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SHIP_FILES = { player: 'player', raider: 'raider', interceptor: 'interceptor', cruiser: 'cruiser' };
const ROCK_FILES = ['rock1', 'rock2']; // Kenney meteors (round). The rest are generated below.
const WRECK_FILES = ['wreck1'];
// relay and sentry are kitbashed from the CC0 Spaceship Blocks Collection (Fertile Soil Productions) plus Quaternius solar wings.
const PROP_FILES = ['relay', 'sentry_drum', 'sentry_gun'];
// On-screen size in pixels for the top-down views (matches the old 2D sprites, a touch bigger).
// Engine nozzles per ship, in the model's normalized space (x across, y up, z along; the tail is about -0.5),
// measured from rear renders: [x, y, z, size]. One glow per nozzle.
const ENGINES = {
  player: [[-0.14, 0, -0.49, 1], [0.14, 0, -0.49, 1]],
  raider: [[-0.165, 0.09, -0.44, 0.8], [0.165, 0.09, -0.44, 0.8]],
  interceptor: [[0, 0.01, -0.49, 1.3]],
  cruiser: [[-0.03, -0.026, -0.49, 0.45], [0.03, -0.026, -0.49, 0.45]],
};
const PX = { player: 82, raider: 72, interceptor: 64, cruiser: 260, platform: 130 }; // sentry is tall, so its footprint is about half its size
// Size in world units for the forward (out the window) view.
const FWD = { raider: 70, interceptor: 60, cruiser: 240, platform: 55 };

const hash = (id) => { let s = 0; for (const ch of String(id)) s = (s * 31 + ch.charCodeAt(0)) >>> 0; return s; };
const rnd = (seed) => () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

// Center a model and scale it so its longest side is 1.
function normalize(obj) {
  const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = 1 / Math.max(size.x, size.y, size.z);
  obj.position.sub(c).multiplyScalar(k); obj.scale.multiplyScalar(k);
  const g = new THREE.Group(); g.add(obj); return g;
}
// Metal with no environment map renders black, so keep the materials mostly matte.
// glow > 0 lets a model's own paint show through in the dark (ships read better against the rocks).
function tame(obj, glow = 0, tint = null) {
  obj.traverse((m) => {
    if (!m.isMesh) return;
    for (const mat of [].concat(m.material)) {
      if ('metalness' in mat) { mat.metalness = Math.min(mat.metalness, 0.25); mat.roughness = Math.max(mat.roughness, 0.55); }
      if (tint) mat.color = new THREE.Color(tint);
      if (glow && mat.map) { mat.emissive = new THREE.Color(tint || 0xffffff); mat.emissiveMap = mat.map; mat.emissiveIntensity = glow; }
    }
  });
  return obj;
}
// One flat-shaded geometry per rock model, for instancing.
function rockGeometry(scene) {
  scene.updateMatrixWorld(true);
  const parts = [];
  scene.traverse((m) => {
    if (!m.isMesh) return;
    let g = m.geometry.clone().applyMatrix4(m.matrixWorld);
    g = g.index ? g.toNonIndexed() : g;
    const out = new THREE.BufferGeometry(); out.setAttribute('position', g.getAttribute('position'));
    parts.push(out);
  });
  const g = mergeGeometries(parts); g.computeBoundingSphere();
  const c = g.boundingSphere.center, r = g.boundingSphere.radius;
  g.translate(-c.x, -c.y, -c.z); g.scale(1 / r, 1 / r, 1 / r); g.computeVertexNormals();
  return g;
}
// A lumpy, flat-shaded asteroid: a sphere pushed in and out by a few random bumps. Never a flat bottom.
export function makeAsteroid(seed, detail = 1) {
  let s = seed >>> 0 || 1; const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute('position'), v = new THREE.Vector3();
  const bumps = Array.from({ length: 7 }, () => ({ d: new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize(), a: (R() - 0.35) * 0.5, w: 0.5 + R() * 0.9 }));
  const stretch = new THREE.Vector3(0.75 + R() * 0.5, 0.65 + R() * 0.4, 0.75 + R() * 0.5);
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const key = v.toArray().map((x) => x.toFixed(4)).join();
    let k = seen.get(key);
    if (k == null) { const n = v.clone().normalize(); k = 1; for (const b of bumps) k += b.a * Math.max(0, n.dot(b.d) - (1 - b.w)) / b.w; k += (R() - 0.5) * 0.12; seen.set(key, k); }
    v.normalize().multiplyScalar(k).multiply(stretch); p.setXYZ(i, v.x, v.y, v.z);
  }
  const out = g.toNonIndexed(); out.computeVertexNormals(); out.computeBoundingSphere();
  const r = out.boundingSphere.radius; out.scale(1 / r, 1 / r, 1 / r);
  return out;
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(140,210,255,0.9)'); gr.addColorStop(1, 'rgba(60,140,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export async function createView3D(canvas, base = 'models/') {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const loader = new GLTFLoader();
  const load = (n) => loader.loadAsync(base + n + '.glb').then((g) => g.scene);
  const names = [...Object.values(SHIP_FILES), ...ROCK_FILES, ...WRECK_FILES, ...PROP_FILES];
  const loaded = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await load(n)])));

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xb8d0f0, 0x0c0f16, 0.7));
  const key = new THREE.DirectionalLight(0xfff4e8, 2.0); key.position.set(-1, 2.2, -0.8); scene.add(key); scene.add(key.target);
  const rim = new THREE.DirectionalLight(0x6fb4ff, 0.9); rim.position.set(1, 0.6, 1.2); scene.add(rim); scene.add(rim.target);
  const fog = new THREE.Fog(0x070b12, 700, 2800);

  // Ship templates: yaw group -> bank group -> normalized model (Quaternius ships face +Z).
  const shipTpl = {};
  // The Dreadnought is the white patrol corvette repainted in Corsair red and gunmetal (the white version is kept for friendly ships later).
const TINT = { cruiser: 0x6e5252 };
  for (const [k, f] of Object.entries(SHIP_FILES)) shipTpl[k] = normalize(tame(loaded[f], 0.45, TINT[k]));
  const glowTex = glowTexture();
  function makeShip(type) {
    const yaw = new THREE.Group(), bank = new THREE.Group(); yaw.add(bank);
    bank.add(shipTpl[type].clone(true));
    yaw.userData.glows = (ENGINES[type] || [[0, 0, -0.5, 1]]).map(([x, y, z, k]) => {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: type === 'player' ? 0x8fd0ff : 0xff9a6b, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      glow.position.set(x, y, z - 0.02); glow.userData.k = k; bank.add(glow); return glow;
    });
    return yaw;
  }
  // Relay: domed habitat on a ribbed hub, arms out to two solar wings, a dish, and a docking runway.
  const relayTpl = normalize(tame(loaded.relay));
  // Sentry: a free-floating double turret. Two ribbed drums back to back, a heavy cannon on top and one underneath.
  // Both cannons turn to face the sentry's heading. Scaled so its longest side is 1, like the ships.
  function makeSentry() {
    const yaw = new THREE.Group(), body = new THREE.Group();
    body.add(tame(loaded.sentry_drum.clone(true)));
    const under = tame(loaded.sentry_drum.clone(true)); under.rotation.z = Math.PI; body.add(under);
    const top = new THREE.Group(); top.position.y = 1.95; top.scale.setScalar(1.35); top.add(tame(loaded.sentry_gun.clone(true))); body.add(top);
    const flip = new THREE.Group(); flip.rotation.z = Math.PI; body.add(flip);
    const bot = new THREE.Group(); bot.position.y = 1.95; bot.scale.setScalar(1.35); bot.add(tame(loaded.sentry_gun.clone(true))); flip.add(bot);
    const n = normalize(body); yaw.add(n);
    yaw.userData.guns = [top, bot];
    return yaw;
  }

  // Debris: instanced rocks plus some wreckage, grey so they read as space rock, not desert.
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, flatShading: true });
  const wreckMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.2, flatShading: true });
  const rockGeos = [...ROCK_FILES.map((f) => rockGeometry(loaded[f])), ...[3, 17, 29, 41, 53, 67].map((s) => makeAsteroid(s))];
  // Wreckage: a broken frame plus burnt-out hulks of the same ship models the Corsairs fly.
  const wreckGeos = [...WRECK_FILES.map((f) => rockGeometry(loaded[f])), rockGeometry(loaded.raider), rockGeometry(loaded.interceptor), rockGeometry(loaded.cruiser)];
  let debrisSig = '', debrisMeshes = [], debrisList = [];
  function buildDebris(debris) {
    for (const m of debrisMeshes) { scene.remove(m); m.dispose(); }
    debrisMeshes = []; debrisList = [];
    const buckets = new Map();
    for (const d of debris) {
      const s = hash(d.id), R = rnd(s), wreck = s % 4 === 0;
      const geos = wreck ? wreckGeos : rockGeos, gi = s % geos.length;
      const keyName = (wreck ? 'w' : 'r') + gi;
      if (!buckets.has(keyName)) buckets.set(keyName, { geo: geos[gi], mat: wreck ? wreckMat : rockMat, items: [] });
      const shade = wreck ? 0.36 + R() * 0.14 : 0.2 + R() * 0.14;
      buckets.get(keyName).items.push({ d, ax: new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize(), a0: R() * 6.3, spin: (R() - 0.5) * 0.25,
        elev: (R() * 2 - 1), color: wreck ? new THREE.Color(shade * 1.08, shade, shade * 0.92) : new THREE.Color(shade * 1.06, shade, shade * 0.96) });
    }
    for (const { geo, mat, items } of buckets.values()) {
      const m = new THREE.InstancedMesh(geo, mat, items.length);
      items.forEach((it, i) => m.setColorAt(i, it.color));
      m.userData.items = items; scene.add(m); debrisMeshes.push(m);
    }
  }

  const ships = new Map();   // enemy id -> group
  let player = null, relay = null;
  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000);
  const persp = new THREE.PerspectiveCamera(45, 1, 6, 5000);
  const yawOf = (h) => Math.PI / 2 - h; // sim heading -> rotation about Y for a nose-to-+Z model

  // Headings and roll are eased toward the sim's values so ships turn instead of snapping (an enemy can flip
  // its heading by 90 degrees in one tick, and a quick tap on the helm jerks the camera).
  let lastT = null, camH = null, camRoll = 0, pBank = 0;
  const ease = (cur, target, k, dt) => cur + Math.atan2(Math.sin(target - cur), Math.cos(target - cur)) * (1 - Math.exp(-k * dt));
  function render(v, mode, W, H, sc, t) {
    const dt = lastT == null ? 0 : Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
    const forward = mode === 'forward', ship = v.ship;
    renderer.setSize(W, H, false);
    scene.fog = forward ? fog : null;
    // world units for something that should be `px` pixels on the top-down views
    const size = (px) => px / sc;

    // player (hidden in the forward view: we're inside it)
    if (!player) { player = makeShip('player'); scene.add(player); }
    player.visible = !forward;
    if (!forward) {
      player.position.set(ship.x, 0, ship.y); player.rotation.y = yawOf(ship.h);
      player.scale.setScalar(size(PX.player));
      pBank += (-(ship.turn || 0) * 0.5 - pBank) * (1 - Math.exp(-6 * dt)); player.children[0].rotation.z = pBank; // bank into turns
      const thr = ship.throttle != null ? ship.throttle : ship.v / 70;
      for (const gl of player.userData.glows) gl.scale.setScalar((0.1 + thr * 0.22 + Math.sin(t * 30) * 0.015) * gl.userData.k);
    }

    // relay
    if (v.relay && !relay) { relay = relayTpl.clone(true); scene.add(relay); }
    if (relay) {
      relay.visible = !!v.relay;
      if (v.relay) {
        const d = forward ? v.relay.r * 3 : Math.max(size(170), v.relay.r * 6.5); // wide: the solar wings set the length
        relay.position.set(v.relay.x, forward ? -d * 0.1 : 0, v.relay.y); relay.scale.setScalar(d); relay.rotation.y = t * 0.05;
      }
    }

    // enemies
    const seen = new Set();
    for (const e of v.enemies || []) {
      seen.add(e.id);
      let g = ships.get(e.id);
      // ids restart every game (E1, E2...), so a remembered model may belong to a different ship type: rebuild it
      if (g && g.userData.type !== e.type) { scene.remove(g); ships.delete(e.id); g = null; }
      if (!g) { g = e.type === 'platform' ? makeSentry() : makeShip(SHIP_FILES[e.type] ? e.type : 'raider'); g.userData.type = e.type; ships.set(e.id, g); scene.add(g); }
      const u = g.userData, prevH = u.sh == null ? e.h : u.sh;
      u.sh = u.sh == null ? e.h : ease(u.sh, e.h, 5, dt);
      const rate = dt ? Math.atan2(Math.sin(u.sh - prevH), Math.cos(u.sh - prevH)) / dt : 0; // turn rate, radians per second
      u.bank = (u.bank || 0) + (Math.max(-0.6, Math.min(0.6, rate * 0.35)) - (u.bank || 0)) * (1 - Math.exp(-6 * dt));
      const s = forward ? (FWD[e.type] || 34) : size(PX[e.type] || 42);
      g.position.set(e.x, forward ? Math.sin(t * 0.7 + (hash(e.id) % 628) / 100) * 4  /* ids are text like "E2": hash them, never add them to a number */ : 0, e.y); g.scale.setScalar(s);
      if (e.type === 'platform') { g.rotation.y = 0; const [top, bot] = g.userData.guns; top.rotation.y = yawOf(e.h); bot.rotation.y = -yawOf(e.h); /* the lower gun is upside down */ }
      else {
        g.rotation.y = yawOf(u.sh); g.children[0].rotation.z = -u.bank;
        for (const gl of g.userData.glows || []) gl.scale.setScalar((e.passive ? 0.06 : 0.22 + Math.sin(t * 25 + (hash(e.id) % 628) / 100) * 0.02) * gl.userData.k);
      }
    }
    for (const [id, g] of ships) if (!seen.has(id)) { scene.remove(g); ships.delete(id); }

    // debris
    const sig = (v.debris || []).length + ':' + ((v.debris || [])[0] || {}).id;
    if (sig !== debrisSig) { debrisSig = sig; buildDebris(v.debris || []); }
    for (const m of debrisMeshes) {
      m.userData.items.forEach((it, i) => {
        tmpQ.setFromAxisAngle(it.ax, it.a0 + t * it.spin); tmpQ2.setFromAxisAngle(UP, t * it.spin * 0.5); tmpQ.premultiply(tmpQ2);
        const r = forward ? it.d.r * 0.9 : it.d.r;
        tmpP.set(it.d.x, forward ? it.elev * 60 : -r, it.d.y); tmpS.setScalar(r);
        m.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS));
      });
      m.instanceMatrix.needsUpdate = true;
    }

    // camera
    let cam;
    if (forward) {
      cam = persp; const hfov = Math.PI / 2.4, aspect = W / H;
      cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hfov / 2) / aspect)); cam.aspect = aspect; cam.updateProjectionMatrix();
      cam.position.set(ship.x, 0, ship.y); cam.up.set(0, 1, 0);
      camH = camH == null ? ship.h : ease(camH, ship.h, 12, dt);
      camRoll += ((ship.turn || 0) * 0.06 - camRoll) * (1 - Math.exp(-5 * dt));
      cam.lookAt(ship.x + Math.cos(camH) * 100, 0, ship.y + Math.sin(camH) * 100);
      cam.rotateZ(camRoll);                                                     // slight roll when turning
    } else {
      cam = ortho; cam.left = -W / 2 / sc; cam.right = W / 2 / sc; cam.top = H / 2 / sc; cam.bottom = -H / 2 / sc;
      cam.near = 1; cam.far = 4000; cam.updateProjectionMatrix();
      cam.position.set(ship.x, 2000, ship.y); cam.up.set(0, 0, -1); cam.lookAt(ship.x, 0, ship.y);
    }
    key.target.position.set(ship.x, 0, ship.y); key.position.set(ship.x - 1000, 2200, ship.y - 800);
    rim.target.position.set(ship.x, 0, ship.y); rim.position.set(ship.x + 1000, 600, ship.y + 1200);
    renderer.render(scene, cam);
    // Test probe: on-screen position of each enemy per frame (window.__probe = [] to turn on).
    if (window.__probe && forward) {
      const pt = new THREE.Vector3(), row = { t, a: [] };
      for (const [id, g] of ships) { pt.copy(g.position).project(cam); if (pt.z < 1) row.a.push([id, (pt.x + 1) * W / 2, (1 - pt.y) * H / 2]); }
      window.__probe.push(row); if (window.__probe.length > 4000) window.__probe.shift();
    }
  }
  return { render, dispose: () => renderer.dispose() };
}
