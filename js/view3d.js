// 3D layer for the main screen (host only). Draws the ships, relay, sentry and asteroids with three.js
// underneath the 2D canvas, which still draws labels, rings, torpedoes, beams and explosions on top.
// Ships, the relay station and the asteroids are Hard Burn Games' own models (Draco-compressed GLBs).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

// Player: Accord light cruiser. Enemies are the Ironwake faction. The sim calls the Dreadnought 'cruiser'.
const SHIP_FILES = { player: 'player', destroyer: 'destroyer', frigate: 'frigate', cruiser: 'dreadnought', corvette: 'corvette', gunboat: 'gunboat', freighter: 'freighter', flagship: 'flagship', pod: 'shuttle_iw', shuttle_iw: 'shuttle_iw', shuttle_ac: 'shuttle_ac' };
const ROCK_FILES = ['binary', 'cratered', 'potato', 'shard'].flatMap((shape) => ['carbon', 'metalvein', 'silicate'].map((kind) => `asteroids/${shape}_${kind}`));
// relay: the Accord relay ring. bastion: Bastion Station, the Accord starbase. sentry: Ironwake torpedo sentry.
const PROP_FILES = ['relay', 'sentry', 'bastion'];
// On-screen size in pixels for the top-down views (matches the old 2D sprites, a touch bigger).
// Engine nozzles per ship, in the model's normalized space (x across, y up, z along; the tail is about -0.5),
// measured from rear renders: [x, y, z, size]. One glow per nozzle.
const ENGINES = {
  corvette: [[-0.126, 0, -0.47, 0.75], [0.126, 0, -0.47, 0.75]],
  freighter: [[-0.1, 0.048, -0.47, 0.5], [0.1, 0.048, -0.47, 0.5], [-0.1, -0.06, -0.47, 0.5], [0.1, -0.06, -0.47, 0.5]],
  gunboat: [[-0.17, 0.03, -0.47, 0.6], [0.17, 0.03, -0.47, 0.6], [0, 0.018, -0.47, 0.9]],
  player: [[-0.056, 0.034, -0.46, 0.75], [0.056, 0.034, -0.46, 0.75], [-0.146, -0.023, -0.46, 0.75], [0.146, -0.023, -0.46, 0.75], [-0.03, -0.071, -0.46, 0.4], [0.03, -0.071, -0.46, 0.4]],
  destroyer: [-1, 1].flatMap((s) => [[s * 0.086, 0.016, -0.47, 0.8], [s * 0.146, -0.053, -0.47, 0.8], [s * 0.08, -0.111, -0.47, 0.8]]),
  frigate: [-1, 1].flatMap((s) => [[s * 0.184, 0.049, -0.47, 0.7], [s * 0.09, 0.011, -0.47, 0.7], [s * 0.188, -0.038, -0.47, 0.7], [s * 0.128, -0.109, -0.47, 0.7]]),
  flagship: [-1, 1].flatMap((s) => [[s * 0.12, 0.023, -0.47, 0.8], [s * 0.12, -0.054, -0.47, 0.8]]),
  cruiser: [[0, 0.075], [-0.101, 0.026], [0.101, 0.026], [0, -0.038], [-0.101, -0.09], [0.101, -0.09], [0, -0.135]].map(([x, y]) => [x, y, -0.49, 0.32]),
};
const PX = { player: 72, destroyer: 72, frigate: 50, cruiser: 190, platform: 80, corvette: 56, gunboat: 74, freighter: 62, flagship: 200, pod: 34, shuttle_iw: 36, shuttle_ac: 36 }; // the sentry is 55 m at true scale; drawn bigger so its launcher head reads from above
// Size in world units for the forward (out the window) view.
const FWD = { destroyer: 80, frigate: 55, cruiser: 240, platform: 55, corvette: 60, gunboat: 80, freighter: 70, flagship: 250, pod: 24, shuttle_iw: 24, shuttle_ac: 24 };

const HULL_GLOW = 0.3;  // lets the hull paint show in the dark so ships read against the rocks
const ROCK_SHADE = 0.75; // asteroids a touch darker than the ships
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
// One textured asteroid model -> { geo, mat } for instancing, centered and scaled to radius 1.
function rockModel(scene) {
  scene.updateMatrixWorld(true);
  let mesh = null; scene.traverse((m) => { if (m.isMesh && !mesh) mesh = m; });
  const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld); g.computeBoundingSphere();
  const c = g.boundingSphere.center, r = g.boundingSphere.radius;
  g.translate(-c.x, -c.y, -c.z); g.scale(1 / r, 1 / r, 1 / r);
  return { geo: g, mat: mesh.material };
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

// Procedural textures for explosions and jumps (no image files needed).
function fireTexture() { // a hot, slightly lumpy bloom
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.65, 'rgba(255,255,255,0.3)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = 'destination-out'; // bite a few soft holes so overlapping blooms look billowy, not like discs
  for (let i = 0; i < 14; i++) { const a = i * 2.39, d = 22 + (i * 7) % 30, r = 8 + (i * 5) % 12; const g = x.createRadialGradient(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 0, 64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r);
    g.addColorStop(0, 'rgba(0,0,0,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }
  return new THREE.CanvasTexture(c);
}
function smokeTexture() { // a soft grey puff with uneven edges
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  for (let i = 0; i < 9; i++) { const a = i * 2.1, d = i ? 18 + (i * 9) % 20 : 0, r = 30 + (i * 13) % 22, cx = 64 + Math.cos(a) * d, cy = 64 + Math.sin(a) * d;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }
  return new THREE.CanvasTexture(c);
}
function ringTexture() { // a thin bright ring that fades to both sides
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  const gr = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.78, 'rgba(255,255,255,0)'); gr.addColorStop(0.9, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

export async function createView3D(canvas, base = 'models/') {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const draco = new DRACOLoader().setDecoderPath('vendor/draco/').setDecoderConfig({ type: 'wasm' });
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const load = (n) => loader.loadAsync(base + n + '.glb').then((g) => g.scene);
  const names = [...Object.values(SHIP_FILES), ...ROCK_FILES, ...PROP_FILES];
  const loaded = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await load(n)])));

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xb8d0f0, 0x0c0f16, 0.7));
  const key = new THREE.DirectionalLight(0xfff4e8, 2.0); key.position.set(-1, 2.2, -0.8); scene.add(key); scene.add(key.target);
  const rim = new THREE.DirectionalLight(0x6fb4ff, 0.9); rim.position.set(1, 0.6, 1.2); scene.add(rim); scene.add(rim.target);
  const fog = new THREE.Fog(0x070b12, 700, 2800);

  // Ship templates: yaw group -> bank group -> normalized model. The models' bows point to -Z; turn them to +Z.
  const shipTpl = {};
  for (const [k, f] of Object.entries(SHIP_FILES)) { const m = tame(loaded[f].clone(true), HULL_GLOW); /* clone: two types can share one file */ m.rotation.y = Math.PI; shipTpl[k] = normalize(m); }
  const glowTex = glowTexture();
  // tint: repaint (multiplies the texture), e.g. worn civilian freighters. blue: Accord-style engine glow.
  function makeShip(type, { tint = null, blue = type === 'player' } = {}) {
    const yaw = new THREE.Group(), bank = new THREE.Group(); yaw.add(bank);
    const body = shipTpl[type].clone(true);
    if (tint) body.traverse((m) => { if (m.isMesh) m.material = [].concat(m.material).map((mt) => { const c = mt.clone(); c.color = new THREE.Color(tint); return c; })[0]; });
    bank.add(body);
    yaw.userData.glows = (ENGINES[type] || [[0, 0, -0.5, 1]]).map(([x, y, z, k]) => {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: blue ? 0x8fd0ff : 0xff9a6b, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      glow.position.set(x, y, z - 0.02); glow.userData.k = k; bank.add(glow); return glow;
    });
    return yaw;
  }
  // Relay: domed habitat on a ribbed hub, arms out to two solar wings, a dish, and a docking runway.
  const stationTpl = { relay: normalize(tame(loaded.relay)), bastion: normalize(tame(loaded.bastion)) };
  // Sentry: Ironwake torpedo platform. The Head turns on its turntable to face the sentry's heading; at rest it faces -Z.
  function makeSentry() {
    const yaw = new THREE.Group(), body = tame(loaded.sentry.clone(true));
    yaw.add(normalize(body));
    yaw.userData.head = body.getObjectByName('Head');
    return yaw;
  }

  // Asteroids: 12 textured models (4 shapes x carbon, metal-vein, silicate), instanced, one draw call each.
  const rocks = ROCK_FILES.map((f) => rockModel(tame(loaded[f])));
  let debrisSig = '', debrisMeshes = [];
  function buildDebris(debris) {
    for (const m of debrisMeshes) { scene.remove(m); m.dispose(); }
    debrisMeshes = [];
    const buckets = new Map();
    for (const d of debris) {
      const s = hash(d.id), R = rnd(s), gi = s % rocks.length;
      if (!buckets.has(gi)) buckets.set(gi, { ...rocks[gi], items: [] });
      const shade = ROCK_SHADE * (0.8 + R() * 0.3);
      buckets.get(gi).items.push({ d, ax: new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize(), a0: R() * 6.3, spin: (R() - 0.5) * 0.25,
        elev: (R() * 2 - 1), color: new THREE.Color(shade, shade, shade) });
    }
    for (const { geo, mat, items } of buckets.values()) {
      const m = new THREE.InstancedMesh(geo, mat, items.length);
      items.forEach((it, i) => m.setColorAt(i, it.color));
      m.userData.items = items; scene.add(m); debrisMeshes.push(m);
    }
  }

  const ships = new Map();   // enemy id -> group
  // Forward view beams: a real beam in the scene from our ship's bow to the target (like the top-down view),
  // a bright core inside a soft glow. Pooled: at most a few beams fire at once.
  const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true); beamGeo.translate(0, 0.5, 0); beamGeo.rotateX(Math.PI / 2);
  const beamPool = [0, 1, 2, 3].map(() => {
    const g = new THREE.Group();
    const core = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xffd0d0, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    const glow = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xff5a5a, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    core.scale.set(0.22, 0.22, 1); glow.scale.set(0.75, 0.75, 1); g.add(glow, core); g.visible = false; scene.add(g); return g;
  });
  // ---- explosions and jumps (both main-screen views draw these here; the 2D layer skips them)
  const fireTex = fireTexture(), smokeTex = smokeTexture(), ringTex = ringTexture();
  const chunkGeo = new THREE.IcosahedronGeometry(1, 0), planeGeo = new THREE.PlaneGeometry(1, 1);
  // Two flash lights live in the scene all the time (adding lights mid-game forces every material to recompile).
  const flashLights = [0, 1].map(() => { const l = new THREE.PointLight(0xffa050, 0, 1, 1); scene.add(l); return { l, busy: 0 }; });
  const effects = [], fxDone = new Set();
  const R01 = (seed) => { let s = seed >>> 0 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };
  const ease3 = (x) => 1 - (1 - x) ** 3, c01 = (x) => Math.max(0, Math.min(1, x));
  const sprite = (tex, color, additive = true) => new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false, fog: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
  const ring = (color) => { const m = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({ map: ringTex, color, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })); return m; };
  const HOT = new THREE.Color(1, 0.96, 0.82), FIRE = new THREE.Color(1, 0.48, 0.12), EMBER = new THREE.Color(0.45, 0.07, 0.02);
  // the ship radius (world units) this view draws a type at, which sets how big its explosion or jump is
  // big ships get bigger blasts, but less than in proportion (a Dreadnought's would otherwise fill the screen)
  const radiusOf = (type, forward, size) => forward ? 41 * ((FWD[type] || 40) / 55) ** 0.6 : size(45 * ((PX[type] || 50) / 60) ** 0.6);

  function spawnBoom(f, t, forward, size) {
    const rr = R01((f.id || 1) * 7919), small = !!f.small || !f.type, g = new THREE.Group(), parts = [];
    g.position.set(f.x, 0, f.y); scene.add(g);
    const fx = { g, parts, start: t + (f.wait || 0), dur: f.d || 1.5, end: t + (f.wait || 0) + (f.d || 1.5), small,
      R: () => (f.type ? radiusOf(f.type, forward, size) : forward ? 9 : size(14)) * (f.r && f.small ? 0.9 : 1) };
    if (f.small && f.r) fx.R = (fw, sz) => radiusOf('cruiser', fw, sz) * 0.4; // a secondary blast on a big hull
    // the wreck: the ship's own model tumbles and drifts under the blast until the fireball swallows it
    const wreck = f.eid != null && ships.get(f.eid);
    if (wreck) { ships.delete(f.eid); fx.wreck = wreck; fx.wreckSpin = new THREE.Vector3(rr() - 0.5, rr() - 0.5, rr() - 0.5).normalize(); fx.wreckGone = fx.start + fx.dur * 0.3; fx.end = Math.max(fx.end, fx.wreckGone); }
    const add = (o, upd) => { g.add(o); parts.push({ o, upd }); };
    // smoke (normal blend, behind the fire)
    if (!small) for (let i = 0; i < 7; i++) {
      const dir = new THREE.Vector3(rr() - 0.5, (rr() - 0.5) * 0.6, rr() - 0.5).normalize(), sz = 0.8 + rr() * 0.8, spin = (rr() - 0.5) * 1.5;
      const s = sprite(smokeTex, 0x3a3540, false); s.renderOrder = 1;
      add(s, (a) => { const k = Math.sin(Math.PI * c01(a * 1.05)); s.material.opacity = 0.6 * k; s.material.rotation = spin * a;
        s.position.copy(dir).multiplyScalar(0.3 + 0.9 * a); s.scale.setScalar(sz * (1 + 1.7 * a)); });
    }
    // fireballs
    for (let i = 0; i < (small ? 4 : 9); i++) {
      const dir = new THREE.Vector3(rr() - 0.5, (rr() - 0.5) * 0.7, rr() - 0.5).normalize(), off = i ? rr() * 0.55 : 0, sz = 0.6 + rr() * 0.8, life = 0.45 + rr() * 0.4, spin = (rr() - 0.5) * 2;
      const s = sprite(fireTex, 0xffffff); s.renderOrder = 2; const c = new THREE.Color();
      add(s, (a) => { const l = c01(1 - a / life); s.visible = l > 0; if (!l) return;
        c.copy(HOT).lerp(FIRE, c01(a * 7)).lerp(EMBER, c01(a * 2.2 - 0.35)); s.material.color.copy(c); s.material.opacity = 0.55 * Math.min(1, l * 1.6); s.material.rotation = spin * a;
        s.position.copy(dir).multiplyScalar(off * (0.4 + a * 1.4)); s.scale.setScalar(sz * (0.9 + 2.6 * Math.sqrt(a)) * (small ? 0.85 : 1)); });
    }
    // sparks
    for (let i = 0; i < (small ? 8 : 20); i++) {
      const dir = new THREE.Vector3(rr() - 0.5, (rr() - 0.5) * 0.5, rr() - 0.5).normalize(), sp = (small ? 1.6 : 3.4) * (0.4 + rr());
      const s = sprite(glowTex, 0xffd890); s.renderOrder = 3;
      add(s, (a) => { const l = c01(1 - a / 0.6); s.visible = l > 0; s.material.opacity = l; s.position.copy(dir).multiplyScalar(sp * ease3(c01(a / 0.6))); s.scale.setScalar(0.12 + 0.12 * l); });
    }
    // shockwave ring (flat on the plane from above; turned to face the camera in the forward view)
    const rg = ring(0xffd2a0); rg.renderOrder = 3; rg.userData.faceCam = true;
    add(rg, (a) => { const k = c01(a / (small ? 0.35 : 0.55)); rg.visible = k < 1; rg.material.opacity = 0.85 * (1 - k); rg.scale.setScalar(0.6 + (small ? 3 : 7.5) * ease3(k)); });
    // white-hot flash
    const fl = sprite(fireTex, 0xffffff); fl.renderOrder = 4;
    add(fl, (a) => { const k = c01(a / 0.14); fl.visible = k < 1; fl.material.opacity = 0.9 * (1 - k); fl.scale.setScalar((small ? 1.4 : 2.6) * (0.6 + 1.4 * k)); });
    // hull chunks, glowing hot and cooling as they tumble away
    if (!small) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x3a3a42, roughness: 0.8, metalness: 0.4, emissive: 0xff7a30, emissiveIntensity: 2.5 }); fx.mats = [mat];
      for (let i = 0; i < 12; i++) {
        const dir = new THREE.Vector3(rr() - 0.5, (rr() - 0.5) * 0.6, rr() - 0.5).normalize(), sp = 1.2 + rr() * 2.8, sz = 0.06 + rr() * 0.12, ax = new THREE.Vector3(rr() - 0.5, rr() - 0.5, rr() - 0.5).normalize(), spin = 4 + rr() * 8;
        const m = new THREE.Mesh(chunkGeo, mat); m.scale.set(sz, sz * 0.6, sz * 1.4);
        add(m, (a) => { m.position.copy(dir).multiplyScalar(sp * ease3(a)); m.quaternion.setFromAxisAngle(ax, spin * a); m.visible = a < 0.95; });
      }
      fx.matUpd = (a) => { mat.emissiveIntensity = 2.5 * c01(1 - a * 2.2); mat.opacity = 1; };
    }
    fx.light = !small && flashLights.find((L) => L.busy < t);
    if (fx.light) fx.light.busy = fx.end;
    fx.kind = 'boom'; effects.push(fx);
  }

  // the jump streak: a cone of light, widest at the ship and tapering away (no squared-off end)
  const streakGeo = new THREE.CylinderGeometry(0.15, 1, 1, 12, 1, true); streakGeo.translate(0, 0.5, 0); streakGeo.rotateX(Math.PI / 2);
  function spawnJump(f, t, out) {
    const g = new THREE.Group(), parts = []; g.position.set(f.x, 0, f.y); g.rotation.y = yawOf(f.h || 0) + (out ? 0 : Math.PI); scene.add(g);
    const fx = { g, parts, start: t, dur: f.d || 1, end: t + (f.d || 1), kind: 'jump', type: f.type };
    // a glowing outline of the ship, left where it jumped and pulled away along the streak as it fades
    const model = out && (f.type === 'player' ? player : f.eid != null && ships.get(f.eid));
    if (model) {
      const ghostMat = new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const ghost = model.children[0].clone(true); ghost.traverse((o) => { if (o.isMesh) o.material = ghostMat; if (o.isSprite) o.visible = false; });
      const gw = new THREE.Group(); gw.add(ghost); gw.position.set(model.position.x, model.position.y, model.position.z); gw.rotation.copy(model.rotation); gw.scale.copy(model.scale);
      ghost.scale.copy(model.children[0].scale); scene.add(gw);
      const base = gw.position.clone(), dir = new THREE.Vector3(Math.cos(f.h || 0), 0, Math.sin(f.h || 0));
      parts.push({ o: gw, own: true, upd: (a) => { const k = c01(a / 0.45); gw.visible = k < 1; ghostMat.opacity = 0.7 * (1 - k);
        gw.position.copy(base).addScaledVector(dir, model.scale.x * 3 * k * k); ghost.scale.z = 1 + 0.6 * k; } });
      fx.mats0 = [ghostMat]; fx.ghost = gw;
    }
    const add = (o, upd) => { g.add(o); parts.push({ o, upd }); };
    // the streak: a long line of light flung ahead (leaving) or collapsing in from behind (arriving)
    const core = new THREE.Mesh(streakGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    const glow = new THREE.Mesh(streakGeo, new THREE.MeshBasicMaterial({ color: 0x5aa8ff, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    const cap = sprite(glowTex, 0xbfe0ff); cap.renderOrder = 4; // the soft round end where the streak meets the ship
    add(cap, (a) => { const k = out ? c01(a / 0.5) : c01(a / 0.4); cap.visible = k < 1; cap.material.opacity = 0.9 * (1 - k); cap.scale.setScalar(1.6 * (1 - k) + 0.3); });
    add(glow, (a) => { const k = out ? c01(a / 0.5) : c01(a / 0.4), L = out ? 26 * ease3(Math.min(1, k * 2.5)) : 26 * (1 - ease3(k)); glow.visible = k < 1 && L > 0.01; glow.material.opacity = 0.5 * (1 - k); glow.scale.set(0.35 * (1 - k) + 0.05, 0.35 * (1 - k) + 0.05, Math.max(0.01, L)); });
    add(core, (a) => { const k = out ? c01(a / 0.5) : c01(a / 0.4), L = out ? 26 * ease3(Math.min(1, k * 2.5)) : 26 * (1 - ease3(k)); core.visible = k < 1 && L > 0.01; core.material.opacity = 1 - k; core.scale.set(0.09 * (1 - k) + 0.02, 0.09 * (1 - k) + 0.02, Math.max(0.01, L)); });
    // flash and a ring of blue light where the ship leaves (or arrives)
    const peak = out ? 0.05 : 0.38;
    const fl = sprite(glowTex, 0xcfe6ff); fl.renderOrder = 4;
    add(fl, (a) => { const k = c01(1 - Math.abs(a - peak) / 0.3); fl.visible = k > 0; fl.material.opacity = k; fl.scale.setScalar(3.5 * k + 0.5); });
    const rg = ring(0x78bcff); rg.userData.faceCam = true;
    add(rg, (a) => { const k = c01((a - (out ? 0 : 0.35)) / 0.6); rg.visible = k > 0 && k < 1; rg.material.opacity = 0.8 * (1 - k); rg.scale.setScalar(1 + 6 * ease3(k)); });
    effects.push(fx);
  }

  // Start effects the first time they show up, then animate each on this screen's clock.
  function updateEffects(v, t, forward, size, cam) {
    for (const f of v.fx || []) {
      if (f.id == null || fxDone.has(f.id)) continue;
      if (f.k === 'boom') { fxDone.add(f.id); spawnBoom(f, t, forward, size); }
      else if (f.k === 'jumpout' || f.k === 'jumpin') { fxDone.add(f.id); spawnJump(f, t, f.k === 'jumpout'); }
    }
    if (fxDone.size > 500) { const keep = [...fxDone].slice(-200); fxDone.clear(); keep.forEach((x) => fxDone.add(x)); }
    for (let i = effects.length - 1; i >= 0; i--) {
      const fx = effects[i], a = (t - fx.start) / fx.dur;
      const R = fx.kind === 'boom' ? fx.R(forward, size) : radiusOf(fx.type, forward, size);
      if (fx.wreck) { // tumbling wreck: spins, drifts and shrinks a little, gone when the fireball peaks
        const w = fx.wreck, age = t - (fx.wreckAt == null ? (fx.wreckAt = t) : fx.wreckAt);
        w.visible = t < fx.wreckGone; w.children[0].quaternion.setFromAxisAngle(fx.wreckSpin, age * 1.6); w.scale.multiplyScalar(1 - 0.25 * Math.min(1, age) * 0.02);
        for (const gl of w.userData.glows || []) gl.visible = false;
        if (t >= fx.wreckGone && w.parent) { scene.remove(w); fx.wreck = null; }
      }
      fx.g.visible = a >= 0; fx.g.scale.setScalar(R);
      if (fx.ghost && a >= 0) for (const p of fx.parts) if (p.own) p.upd(Math.min(1, a));
      if (a >= 0) {
        const aa = Math.min(1, a);
        for (const p of fx.parts) {
          if (p.own) continue;
          p.upd(aa);
          if (p.o.userData.faceCam) { if (forward) p.o.quaternion.copy(cam.quaternion); else p.o.rotation.set(-Math.PI / 2, 0, 0); if (forward) p.o.parent.updateMatrixWorld(); }
        }
        if (fx.matUpd) fx.matUpd(aa);
        if (fx.light) { const L = fx.light.l, k = aa < 0.1 ? aa / 0.1 : Math.max(0, 1 - (aa - 0.1) / 0.5);
          L.position.set(fx.g.position.x, forward ? R * 0.5 : R * 2.5, fx.g.position.z); L.distance = R * 14; L.intensity = (forward ? 6 : 10) * k * R; }
      }
      if (t > fx.end) {
        scene.remove(fx.g);
        fx.g.traverse((o) => { if (o.material && o.material !== (fx.mats || [])[0]) o.material.dispose(); });
        (fx.mats || []).forEach((m) => m.dispose());
        if (fx.light) { fx.light.l.intensity = 0; fx.light.busy = 0; }
        if (fx.wreck && fx.wreck.parent) scene.remove(fx.wreck);
        if (fx.ghost) scene.remove(fx.ghost);
        (fx.mats0 || []).forEach((m) => m.dispose());
        effects.splice(i, 1);
      }
    }
  }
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
    player.visible = !forward && !ship.gone; // gone: mid-jump, between the streak out and the arrival
    if (!forward) {
      // jump drive: stretch along the bow and glow blue as the drive spools (last 1.4 s) or as we snap in on arrival
      { const jp = ship.jumping || 0, ap = ship.arrive == null ? 1 : ship.arrive, k = jp > 0 ? jp * jp : (1 - ap) ** 2;
        player.children[0].scale.set(1 - 0.1 * k, 1 - 0.1 * k, 1 + 1.1 * k);
        if (k > 0 && !player.userData.jumpGlow) { player.userData.jumpGlow = sprite(glowTex, 0x9fd4ff); player.add(player.userData.jumpGlow); }
        if (player.userData.jumpGlow) { const jg = player.userData.jumpGlow; jg.visible = k > 0.001; jg.material.opacity = Math.min(1, Math.max(jp, 1 - ap) * 1.2); jg.scale.setScalar(1.2 + 2.5 * k); } }
      player.position.set(ship.x, 0, ship.y); player.rotation.y = yawOf(ship.h);
      player.scale.setScalar(size(PX.player));
      pBank += (-(ship.turn || 0) * 0.5 - pBank) * (1 - Math.exp(-6 * dt)); player.children[0].rotation.z = pBank; // bank into turns
      const thr = ship.throttle != null ? ship.throttle : ship.v / 70;
      for (const gl of player.userData.glows) gl.scale.setScalar((0.1 + thr * 0.22 + Math.sin(t * 30) * 0.015) * gl.userData.k);
    }

    // relay
    const model = v.relay && v.relay.model === 'bastion' ? 'bastion' : 'relay'; // missions pick which station this is
    if (relay && v.relay && relay.userData.model !== model) { scene.remove(relay); relay = null; }
    if (v.relay && !relay) { relay = stationTpl[model].clone(true); relay.userData.model = model; scene.add(relay); }
    if (relay) {
      relay.visible = !!v.relay;
      if (v.relay) {
        const d = forward ? v.relay.r * (model === 'bastion' ? 1.6 : 3) : model === 'bastion' ? (v.relay.r + 20) * 2 : Math.max(size(170), v.relay.r * 6.5); // Bastion: the arm tips mark where you can dock
        relay.position.set(v.relay.x, forward ? -d * 0.1 : 0, v.relay.y); relay.scale.setScalar(d); relay.rotation.y = t * (model === 'bastion' ? 0.015 : 0.05);
      }
    }

    // beams (forward view only; the top-down view draws them on the 2D layer)
    {
      const fx = forward ? (v.fx || []).filter((f) => f.k === 'beam' || f.k === 'ebeam') : [];
      beamPool.forEach((g, i) => {
        const f = fx[i]; g.visible = !!f; if (!f) return;
        const ours = f.k === 'beam';
        // our beam starts just under and ahead of the camera, so it reads as coming from our own bow
        const x1 = ours ? ship.x + Math.cos(ship.h) * 18 : f.x1, z1 = ours ? ship.y + Math.sin(ship.h) * 18 : f.y1, y1 = ours ? -9 : 0; // just below the bottom edge
        const dx = f.x2 - x1, dz = f.y2 - z1, len = Math.hypot(dx, dz, y1);
        g.position.set(x1, y1, z1); g.lookAt(f.x2, 0, f.y2); g.scale.set(1, 1, len);
        g.children[0].material.color.setHex(ours ? 0xff5a5a : 0xffa030);
      });
    }
    // enemies
    const seen = new Set();
    for (const e of v.enemies || []) {
      seen.add(e.id);
      let g = ships.get(e.id);
      // ids restart every game (E1, E2...), so a remembered model may belong to a different ship type: rebuild it
      if (g && g.userData.type !== e.type) { scene.remove(g); ships.delete(e.id); g = null; }
      if (!g) { g = e.type === 'platform' ? makeSentry() : makeShip(SHIP_FILES[e.type] ? e.type : 'frigate'); g.userData.type = e.type; ships.set(e.id, g); scene.add(g); }
      const u = g.userData, prevH = u.sh == null ? e.h : u.sh;
      u.sh = u.sh == null ? e.h : ease(u.sh, e.h, 5, dt);
      const rate = dt ? Math.atan2(Math.sin(u.sh - prevH), Math.cos(u.sh - prevH)) / dt : 0; // turn rate, radians per second
      u.bank = (u.bank || 0) + (Math.max(-0.6, Math.min(0.6, rate * 0.35)) - (u.bank || 0)) * (1 - Math.exp(-6 * dt));
      const s = forward ? (FWD[e.type] || 34) : size(PX[e.type] || 42);
      g.position.set(e.x, 0, e.y); g.scale.setScalar(s);
      if (e.type === 'platform') { // turn the launcher head if the model has one, otherwise the whole turret
        if (g.userData.head) { g.rotation.y = 0; g.userData.head.rotation.y = yawOf(e.h) + Math.PI; } else g.rotation.y = yawOf(e.h) + Math.PI; }
      else {
        g.rotation.y = yawOf(u.sh); g.children[0].rotation.z = -u.bank;
        // jump drive: stretch along the bow and glow blue while spooling up (leaving) or snapping in (arriving)
        { const jp = e.jumping || 0, ap = e.arrive == null ? 1 : e.arrive, k = jp > 0 ? jp * jp : (1 - ap) ** 2;
          g.children[0].scale.set(1 - 0.1 * k, 1 - 0.1 * k, 1 + 1.1 * k);
          if (k > 0 && !u.jumpGlow) { u.jumpGlow = sprite(glowTex, 0x9fd4ff); g.add(u.jumpGlow); }
          if (u.jumpGlow) { u.jumpGlow.visible = k > 0.001; u.jumpGlow.material.opacity = Math.min(1, Math.max(jp, 1 - ap) * 1.2); u.jumpGlow.scale.setScalar(1.2 + 2.5 * k); } }
        for (const gl of g.userData.glows || []) gl.scale.setScalar((e.passive ? 0.06 : 0.22 + Math.sin(t * 25 + (hash(e.id) % 628) / 100) * 0.02) * gl.userData.k);
      }
    }
    // friendly ships
    for (const fr of v.friendlies || []) {
      if (fr.dead) continue;
      const key = 'f:' + fr.id, look = fr.type + (fr.tint || '');
      seen.add(key);
      let g = ships.get(key);
      if (g && g.userData.look !== look) { scene.remove(g); ships.delete(key); g = null; }
      if (!g) { g = makeShip(fr.type, { tint: fr.tint, blue: fr.side === 'accord' }); g.userData.look = look; ships.set(key, g); scene.add(g); }
      const u = g.userData; u.sh = u.sh == null ? fr.h : ease(u.sh, fr.h, 5, dt);
      const s = forward ? (FWD[fr.type] || 50) : size(PX[fr.type] || 50);
      g.position.set(fr.x, 0, fr.y); g.scale.setScalar(s);
      g.rotation.y = yawOf(u.sh);
      for (const gl of u.glows || []) gl.scale.setScalar((fr.v > 2 ? 0.2 : 0.08) * gl.userData.k);
    }
    for (const f of v.fx || []) if (f.id != null && !fxDone.has(f.id) && f.eid != null) { // wrecks and jump outlines need the model, so before removal
      if (f.k === 'boom') { fxDone.add(f.id); spawnBoom(f, t, forward, size); }
      else if (f.k === 'jumpout') { fxDone.add(f.id); spawnJump(f, t, true); }
    }
    // a shuttle crossing over: Kesh's (Ironwake) or Ven's (Accord)
    if (v.shuttle) {
      const type = v.shuttle.kind === 'ac' ? 'shuttle_ac' : 'shuttle_iw';
      seen.add('shuttle');
      let g = ships.get('shuttle');
      if (g && g.userData.type !== type) { scene.remove(g); ships.delete('shuttle'); g = null; }
      if (!g) { g = makeShip(type, { blue: type === 'shuttle_ac' }); g.userData.type = type; ships.set('shuttle', g); scene.add(g); }
      g.position.set(v.shuttle.x, 0, v.shuttle.y); g.scale.setScalar(forward ? FWD[type] : size(PX[type]));
      g.rotation.y = yawOf(v.shuttle.h || 0);
      for (const gl of g.userData.glows || []) gl.scale.setScalar(0.2 * gl.userData.k);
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
      // the view kicks wide as the drive fires (and settles back on arrival), so the jump is felt from the bridge too
      const kick = Math.max((ship.jumping || 0) ** 2, ship.gone ? 1 : 0, ship.arrive != null && ship.arrive < 1 ? (1 - ship.arrive) ** 2 : 0);
      cam = persp; const hfov = Math.PI / 2.4 + kick * 0.9, aspect = W / H;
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
    updateEffects(v, t, forward, size, cam);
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
