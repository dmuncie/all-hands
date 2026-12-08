// Turntable display of the ship models: the landing page (big screens), the lobby, and the
// after-action lineup on the mission complete / ship destroyed screen. Host only, never phones.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const FILES = { player: 'player', destroyer: 'destroyer', frigate: 'frigate', cruiser: 'dreadnought', platform: 'sentry' };
// Relative sizes in the lineup: true to class, but nothing so small it can't be seen.
const SIZE = { player: 1, destroyer: 1, frigate: 0.75, cruiser: 1.6, platform: 0.55 };

let loader = null;
const cache = {};
function load(type) {
  if (!loader) loader = new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath('vendor/draco/').setDecoderConfig({ type: 'wasm' }));
  const f = FILES[type] || 'frigate';
  return (cache[f] ||= loader.loadAsync(`models/${f}.glb`).then((g) => g.scene));
}

// Centered, longest side 1, bow turned to +Z (the models' bows point to -Z).
function prepare(src, { dark = false } = {}) {
  const m = src.clone(true);
  m.traverse((o) => {
    if (!o.isMesh) return;
    o.material = [].concat(o.material).map((mt) => {
      const c = mt.clone();
      if ('metalness' in c) c.metalness = Math.min(c.metalness, 0.35);
      if ('roughness' in c) c.roughness = Math.max(c.roughness, 0.45);
      if (dark) { c.color = (c.color || new THREE.Color(1, 1, 1)).clone().multiplyScalar(0.35); c.emissive = new THREE.Color(0x3a0806); }
      return c;
    });
    if (o.material.length === 1) o.material = o.material[0];
  });
  m.rotation.y = Math.PI;
  const wrap = new THREE.Group(); wrap.add(m);
  const box = new THREE.Box3().setFromObject(wrap), s = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = 1 / Math.max(s.x, s.y, s.z);
  m.position.sub(c).multiplyScalar(k); m.scale.multiplyScalar(k);
  return wrap;
}

// items: [{ type, label?, sub?, tone?: 'good' | 'bad' | 'mute', dark? }]
// Labels are DOM elements under each model, inside `labels` (an element over the canvas).
export async function createShowcase(canvas, items, { labels = null, transparent = true, spin = 0.35, tilt = 0.42, angle = 0 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: transparent, preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a1420, 1.3));
  const key = new THREE.DirectionalLight(0xfff1dd, 2.6); key.position.set(3, 5, 4); scene.add(key);
  const rim = new THREE.DirectionalLight(0x5cc8ff, 1.6); rim.position.set(-4, 2, -5); scene.add(rim);
  const warm = new THREE.DirectionalLight(0xff8a50, 0.7); warm.position.set(4, -2, -3); scene.add(warm);

  const srcs = await Promise.all(items.map((it) => load(it.type)));
  const nodes = [];
  let x = 0;
  items.forEach((it, i) => {
    const size = SIZE[it.type] || 1, g = new THREE.Group(), model = prepare(srcs[i], { dark: it.dark });
    model.scale.setScalar(size);
    g.add(model);
    const half = size * 0.62;
    x += (i ? half : 0); g.position.x = x; x += half + 0.25;
    g.rotation.x = tilt;
    scene.add(g);
    let lab = null;
    if (labels && (it.label || it.sub)) {
      lab = document.createElement('div'); lab.className = 'sc-label' + (it.tone ? ' ' + it.tone : '');
      lab.innerHTML = `<b></b><span></span>`; lab.querySelector('b').textContent = it.label || ''; lab.querySelector('span').textContent = it.sub || '';
      labels.appendChild(lab);
    }
    nodes.push({ g, model, size, lab, phase: i * 1.3 });
  });
  // Center the row on its real extent (first ship's left edge to last ship's right edge).
  const lo = nodes[0].g.position.x - nodes[0].size * 0.62, hi = nodes[nodes.length - 1].g.position.x + nodes[nodes.length - 1].size * 0.62;
  const span = hi - lo, mid = (lo + hi) / 2;
  for (const n of nodes) n.g.position.x -= mid;

  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const tallest = Math.max(...nodes.map((n) => n.size)), base = -Math.max(...nodes.map((n) => Math.min(n.size, 1.1))) * 0.42; // one label line for the whole row
  let raf = 0, alive = true;
  function fit() {
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 200;
    renderer.setSize(w, h, false); cam.aspect = w / h;
    // Back the camera off until the whole row (and the tallest ship) fits.
    const wide = (span + (nodes.length > 1 ? 0.3 : 0.25)) / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) / cam.aspect;
    const high = (tallest * (nodes.length > 1 ? 0.75 : 0.42)) / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const d = Math.max(wide, high);
    cam.position.set(0, d * 0.18, d); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix();
  }
  fit();
  const ro = new ResizeObserver(fit); ro.observe(canvas);
  const v = new THREE.Vector3();
  function frame(now) {
    if (!alive) return;
    const t = now / 1000;
    for (const n of nodes) {
      n.model.rotation.y = Math.PI + angle + t * spin + n.phase;
      n.g.position.y = Math.sin(t * 0.8 + n.phase) * 0.02;
      if (n.lab) {
        v.set(n.g.position.x, base, 0).project(cam);
        n.lab.style.left = `${(v.x * 0.5 + 0.5) * 100}%`;
        n.lab.style.top = `${(-v.y * 0.5 + 0.5) * 100}%`;
      }
    }
    renderer.render(scene, cam);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  return {
    stop() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); renderer.dispose(); if (labels) labels.innerHTML = ''; },
  };
}
