// 3D layer for the main screen (host only). Draws the ships, relay, sentry and asteroids with three.js
// underneath the 2D canvas, which still draws labels, rings, torpedoes, beams and explosions on top.
// Ships, the relay station and the asteroids are Hard Burn Games' own models (Draco-compressed GLBs).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

// Player: Accord light cruiser. Enemies are the Ironwake faction. The sim calls the Dreadnought 'cruiser'.
const SHIP_FILES = { player: 'player', destroyer: 'destroyer', frigate: 'frigate', cruiser: 'dreadnought', corvette: 'corvette', gunboat: 'gunboat', freighter: 'freighter' };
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
  cruiser: [[0, 0.075], [-0.101, 0.026], [0.101, 0.026], [0, -0.038], [-0.101, -0.09], [0.101, -0.09], [0, -0.135]].map(([x, y]) => [x, y, -0.49, 0.32]),
};
const PX = { player: 72, destroyer: 72, frigate: 50, cruiser: 190, platform: 80, corvette: 56, gunboat: 74, freighter: 62 }; // the sentry is 55 m at true scale; drawn bigger so its launcher head reads from above
// Size in world units for the forward (out the window) view.
const FWD = { destroyer: 80, frigate: 55, cruiser: 240, platform: 55, corvette: 60, gunboat: 80, freighter: 70 };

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
  for (const [k, f] of Object.entries(SHIP_FILES)) { const m = tame(loaded[f], HULL_GLOW); m.rotation.y = Math.PI; shipTpl[k] = normalize(m); }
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
      if (e.type === 'pod') continue; // boarding shuttles are drawn on the 2D layer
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
