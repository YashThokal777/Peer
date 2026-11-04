// The landing page's 3D layer: a cast of four objects from Peer's world.
//   pin    – the brand mark; it falls into PEER REVIEWED and lands on the paper
//   pen    – a red marker, the reviewer's tool
//   bubble – a puffy comment with a typing "…"
//   stack  – three résumé drafts, v1 to v3, that fan apart
// All four float together in the hero, split up so each owns a section, and
// meet again in the footer. The page drives it once per frame with update().
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.min(Math.max(t, 0), 1);
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const C = {
  red: new THREE.Color(0xc2371a),
  ink: new THREE.Color(0x1b1b1a),
  paper: new THREE.Color(0xfbfbfa),
};

// Each object's place in every part of the page: 0 hero, 1 reel,
// 2 statement, 3 why, 4 gallery, 5 enter, 6 paper, 7 footer.
// x is in half view widths, so it lands in the same spot on any screen;
// s: 0 means the object is off duty there.
const WIDE = {
  pin: [
    { x: 0.16, y: 0.35, s: 1.45 }, { x: 0.78, y: 1.9, s: 0.4 }, { x: 0.8, y: 2.6, s: 0 }, { x: 0.8, y: 2.6, s: 0 },
    { x: 0.4, y: 2.6, s: 0 }, { x: 0, y: 0, s: 0.25 }, { x: 0.66, y: -1.45, s: 0.75 }, { x: 0, y: 0.3, s: 0.7 },
  ],
  pen: [
    { x: -0.7, y: 1.05, s: 1.0 }, { x: 0.84, y: -0.6, s: 0.55 }, { x: 0.9, y: -2.4, s: 0 }, { x: -0.6, y: -1.25, s: 0.7 },
    { x: -0.9, y: -2.4, s: 0 }, { x: -0.9, y: -2.4, s: 0 }, { x: -0.9, y: -2.4, s: 0 }, { x: -0.62, y: 2.0, s: 0.42 },
  ],
  bubble: [
    { x: 0.8, y: -0.35, s: 0.8 }, { x: -0.84, y: -1.7, s: 0.45 }, { x: 0.7, y: -1.55, s: 0.75 }, { x: 0.9, y: 2.6, s: 0 },
    { x: 0.9, y: 2.6, s: 0 }, { x: 0.9, y: 2.6, s: 0 }, { x: 0.9, y: 2.6, s: 0 }, { x: 0.64, y: 1.95, s: 0.42 },
  ],
  stack: [
    { x: -0.16, y: -1.25, s: 0.8 }, { x: -0.84, y: 0.9, s: 0.5 }, { x: -0.9, y: 2.6, s: 0 }, { x: 0.3, y: -3.4, s: 0 },
    { x: 0.12, y: 0, s: 0.9 }, { x: 0.3, y: -2.6, s: 0 }, { x: 0.3, y: -2.6, s: 0 }, { x: 0.6, y: -2.05, s: 0.38 },
  ],
};
const NARROW = {
  pin: [
    { x: 0.22, y: 1.55, s: 0.62 }, { x: 0.6, y: 2.4, s: 0.35 }, { x: 0.6, y: 3, s: 0 }, { x: 0.6, y: 3, s: 0 },
    { x: 0.4, y: 3, s: 0 }, { x: 0, y: 0, s: 0.25 }, { x: 0.45, y: -1.9, s: 0.5 }, { x: 0, y: -0.3, s: 0.42 },
  ],
  pen: [
    { x: -0.55, y: 1.85, s: 0.48 }, { x: 0.6, y: -2.6, s: 0.4 }, { x: 0.8, y: -3, s: 0 }, { x: 0.55, y: 0.1, s: 0.5 },
    { x: 0.8, y: -3, s: 0 }, { x: 0.8, y: -3, s: 0 }, { x: 0.8, y: -3, s: 0 }, { x: -0.55, y: 2.4, s: 0.32 },
  ],
  bubble: [
    { x: 0.68, y: 2.55, s: 0.32 }, { x: -0.6, y: -2.6, s: 0.35 }, { x: 0.5, y: -1.9, s: 0.5 }, { x: 0.8, y: 3, s: 0 },
    { x: 0.8, y: 3, s: 0 }, { x: 0.8, y: 3, s: 0 }, { x: 0.8, y: 3, s: 0 }, { x: 0.55, y: 2.4, s: 0.32 },
  ],
  stack: [
    { x: -0.1, y: 1.1, s: 0.34 }, { x: -0.6, y: 2.4, s: 0.35 }, { x: -0.8, y: 3, s: 0 }, { x: 0, y: -4, s: 0 },
    { x: 0, y: 0, s: 0.6 }, { x: 0, y: -3, s: 0 }, { x: 0, y: -3, s: 0 }, { x: 0.66, y: -2.12, s: 0.26 },
  ],
};

function poseAt(keys, stage) {
  const i = Math.min(Math.floor(stage), keys.length - 2);
  const t = ease(clamp01(stage - i));
  const a = keys[i], b = keys[i + 1];
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), s: lerp(a.s, b.s, t) };
}

const glossy = (color, extra = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12, ...extra });

// Teardrop pin: a circle head with straight sides tangent to it.
function makePin() {
  const R = 1, cy = 0.6, tipY = -2;
  const theta = Math.acos(R / (cy - tipY));
  const tx = R * Math.sin(theta), ty = cy - R * Math.cos(theta);
  const pts = [new THREE.Vector2(0, tipY)];
  for (let i = 1; i <= 24; i++) pts.push(new THREE.Vector2(lerp(0.02, tx, i / 24), lerp(tipY + 0.02, ty, i / 24)));
  for (let i = 1; i <= 48; i++) {
    const phi = lerp(theta, Math.PI, i / 48);
    pts.push(new THREE.Vector2(Math.max(R * Math.sin(phi), 0), cy - R * Math.cos(phi)));
  }
  const g = new THREE.LatheGeometry(pts, 128);
  g.translate(0, 0.35, 0);
  const body = glossy(C.red.clone(), { sheen: 0.4, sheenColor: new THREE.Color(0xff8a66) });
  const group = new THREE.Group();
  group.add(new THREE.Mesh(g, body));
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.4, 48, 32), glossy(C.paper, { roughness: 0.35, clearcoat: 0.6 }));
  dot.scale.set(1, 1, 0.42);
  dot.position.set(0, 0.95, 0.86);
  group.add(dot);
  return { group, body };
}

// Red marker: barrel, ink cap with a metal clip, and a felt tip.
function makePen() {
  const group = new THREE.Group();
  const body = glossy(C.red.clone());
  const cap = glossy(C.ink.clone());
  const metal = new THREE.MeshPhysicalMaterial({ color: 0xd9d9d4, metalness: 1, roughness: 0.22 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 2.5, 48), body);
  group.add(barrel);
  const capTube = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.255, 1.05, 48), cap);
  capTube.position.y = 1.55;
  group.add(capTube);
  const capTop = new THREE.Mesh(new THREE.SphereGeometry(0.255, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), cap);
  capTop.scale.y = 0.45;
  capTop.position.y = 2.075;
  group.add(capTop);
  const clip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.95, 0.07), metal);
  clip.position.set(0, 1.5, 0.29);
  group.add(clip);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.245, 0.03, 12, 48), metal);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 1.03;
  group.add(ring);
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.1, 0.5, 48), cap);
  cone.position.y = -1.5;
  group.add(cone);
  const nib = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.03, 0.26, 24), glossy(C.red.clone(), { roughness: 0.7, clearcoat: 0 }));
  nib.position.y = -1.88;
  group.add(nib);
  group.position.y = 0;
  return { group, body, cap };
}

// Comment bubble: a rounded rectangle with a tail, inflated with a deep bevel.
function makeBubble() {
  const w = 2.4, h = 1.6, r = 0.55;
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(-w / 2 + 0.95, -h / 2);
  s.lineTo(-w / 2 + 0.35, -h / 2 - 0.62); // tail
  s.lineTo(-w / 2 + 0.55, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);
  s.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(w / 2, h / 2 - r);
  s.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false);
  s.lineTo(-w / 2 + r, h / 2);
  s.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-w / 2, -h / 2 + r);
  s.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: true, bevelThickness: 0.32, bevelSize: 0.26, bevelSegments: 10, curveSegments: 32 });
  g.center();
  g.computeBoundingBox();
  const group = new THREE.Group();
  group.add(new THREE.Mesh(g, glossy(C.paper, { roughness: 0.38, clearcoat: 0.7 })));
  const dotMat = glossy(C.red.clone());
  const dots = [];
  for (let i = 0; i < 3; i++) {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.17, 32, 16), dotMat);
    d.scale.z = 0.55;
    d.position.set((i - 1) * 0.55, 0.22, g.boundingBox.max.z - 0.02);
    group.add(d);
    dots.push(d);
  }
  return { group, dots };
}

// One résumé draft drawn on a canvas: name bar, lines, a marked line and its version.
function sheetTexture(version, marked) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 680;
  const x = c.getContext('2d');
  x.fillStyle = '#fbfbfa'; x.fillRect(0, 0, 512, 680);
  x.fillStyle = '#1b1b1a'; x.fillRect(44, 50, 230, 26);
  x.fillStyle = '#9a9a94'; x.fillRect(44, 92, 150, 12);
  x.fillStyle = '#1b1b1a'; x.fillRect(44, 128, 424, 4);
  let y = 168;
  for (let i = 0; i < 12; i++) {
    if (i === 4 || i === 8) { x.fillStyle = '#6b6b66'; x.fillRect(44, y, 110, 12); y += 34; continue; }
    const wdt = [400, 340, 380, 260, 0, 410, 300, 360, 0, 390, 240, 330][i];
    if (marked.includes(i)) { x.fillStyle = 'rgba(194,55,26,0.2)'; x.fillRect(36, y - 8, wdt + 16, 28); }
    x.fillStyle = '#d6d6d1'; x.fillRect(44, y, wdt, 12);
    y += 38;
  }
  x.fillStyle = '#c2371a';
  x.font = '800 64px "Hanken Grotesk", system-ui, sans-serif';
  x.textAlign = 'right';
  x.fillText(version, 468, 620);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeStack() {
  const group = new THREE.Group();
  const edge = new THREE.MeshStandardMaterial({ color: 0xe9e9e5, roughness: 0.9 });
  const sheets = [['v1', [0, 2, 5, 9]], ['v2', [5]], ['v3', []]].map(([v, marked], i) => {
    const face = new THREE.MeshStandardMaterial({ map: sheetTexture(v, marked), roughness: 0.75 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.8, 0.035), [edge, edge, edge, edge, face, edge]);
    m.position.z = i * 0.09;
    group.add(m);
    return m;
  });
  return { group, sheets };
}

function radialTexture(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createScene(canvas, { reducedMotion = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camera.position.set(0, 0, 12);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x221111, 0.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 6, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xff9a7a, 2.5);
  rim.position.set(-6, -2, -4);
  scene.add(rim);

  const pin = makePin();
  const pen = makePen();
  const bubble = makeBubble();
  const stack = makeStack();
  const cast = [
    { name: 'pin', obj: pin.group, depth: 0.35 },
    { name: 'pen', obj: pen.group, depth: 0.5 },
    { name: 'bubble', obj: bubble.group, depth: 0.25 },
    { name: 'stack', obj: stack.group, depth: 0.2 },
  ];
  cast.forEach((c) => scene.add(c.obj));

  // Glow behind the pin (reads as light on the dark sections).
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture('rgba(255,121,87,0.55)', 'rgba(255,121,87,0)'), transparent: true, depthWrite: false }));
  glow.position.z = -2;
  scene.add(glow);

  // Contact shadow for when the pin lands on paper.
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: radialTexture('rgba(27,27,26,0.45)', 'rgba(27,27,26,0)'), transparent: true, depthWrite: false, opacity: 0 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  scene.add(shadow);

  // Dust: a deep field of small points that drift and parallax with scroll.
  const isSmall = Math.min(window.innerWidth, window.innerHeight) < 700;
  const COUNT = isSmall ? 500 : 1100;
  const pos = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 30;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 40;
    pos[i * 3 + 2] = -Math.random() * 18 + 2;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dustMat = new THREE.PointsMaterial({ size: 0.05, color: 0xffb3a0, transparent: true, opacity: 0.7, depthWrite: false, sizeAttenuation: true });
  scene.add(new THREE.Points(dustGeo, dustMat));
  const dust = scene.children[scene.children.length - 1];
  const darkDust = new THREE.Color(0xffb3a0);
  const paperDust = new THREE.Color(0x8a8a84);
  const inkDust = new THREE.Color(0x3a1a10);

  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const onPointer = (e) => {
    pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener('pointermove', onPointer, { passive: true });

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);

  let raf = 0;
  let last = performance.now();
  let spin = 0;
  let paperMix = 0;
  let inkMix = 0;
  let state = { stage: 0, scroll: 0, velocity: 0, paper: 0, hidden: 0, ink: 0, anchor: null };

  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const time = reducedMotion ? 0 : now / 1000;
    pointer.x = lerp(pointer.x, pointer.tx, 0.06);
    pointer.y = lerp(pointer.y, pointer.ty, 0.06);
    paperMix = lerp(paperMix, state.paper, 0.12);
    inkMix = lerp(inkMix, state.ink, 0.1);
    spin += reducedMotion ? 0 : dt * 0.25 + state.velocity * 0.0009;

    // On the coral flood the pin and pen turn ink so they stand out; the pen's cap flips to paper.
    pin.body.color.copy(C.red).lerp(C.ink, inkMix);
    pin.body.sheen = 0.4 * (1 - inkMix);
    pen.body.color.copy(C.red).lerp(C.ink, inkMix);
    pen.cap.color.copy(C.ink).lerp(C.paper, inkMix);

    const halfH = Math.tan((camera.fov * Math.PI) / 360) * camera.position.z;
    const halfW = halfH * camera.aspect;
    const keys = camera.aspect < 0.9 ? NARROW : WIDE;
    // In the footer the pin stands still and upright in the gap between the words.
    const footer = clamp01(state.stage - 6);
    const footerSettle = ease(footer);
    const poses = {};
    for (const c of cast) {
      let k = keys[c.name];
      if (c.name === 'pin' && state.anchor) {
        const a = state.anchor;
        // Fit the head to the gap's width (or, when the words stack, the pin's height to the gap).
        const s = a.w > 0.02 ? 0.4 * a.w * 2 * halfH : 0.3 * a.h * 2 * halfH;
        k = k.slice();
        k[7] = { x: a.x, y: a.y * halfH - 0.15 * s, s };
      }
      const p = poseAt(k, state.stage);
      poses[c.name] = p;
      const depth = c.name === 'pin' ? c.depth * (1 - footerSettle) : c.depth;
      c.obj.visible = p.s > 0.01;
      c.obj.position.set(p.x * halfW + pointer.x * depth, p.y - pointer.y * depth * 0.7, 0);
      c.obj.scale.setScalar(Math.max(p.s, 0.0001));
    }

    // Pin: spins with scroll, settles upright when it lands on paper.
    const landed = Math.max(state.paper, footerSettle);
    const turn = state.scroll * Math.PI * 3 + spin;
    pin.group.position.y += reducedMotion ? 0 : Math.sin(now / 900) * 0.12 * (1 - landed);
    pin.group.scale.multiplyScalar(1 - state.hidden);
    pin.group.rotation.y = lerp(turn, Math.round(turn / (Math.PI * 2)) * Math.PI * 2 + 0.5, landed);
    pin.group.rotation.z = lerp(Math.sin(state.scroll * Math.PI * 2) * 0.35 + 0.3, 0.12, landed);
    pin.group.rotation.x = lerp(Math.cos(state.scroll * Math.PI * 4) * 0.25, 0.08, landed);

    // Pen: leans like it's about to mark something, and rolls so the clip catches light.
    pen.group.rotation.z = -0.85 + Math.sin(state.scroll * Math.PI * 3) * 0.25;
    pen.group.rotation.y = turn * 0.8;
    pen.group.rotation.x = 0.25 + Math.sin(time * 0.7) * 0.08;
    pen.group.position.y += Math.sin(time * 1.1 + 1) * 0.1;

    // Bubble: bobs, turns toward the pointer, and its dots pulse like someone typing.
    bubble.group.rotation.y = -0.35 + pointer.x * 0.35 + Math.sin(time * 0.6) * 0.12;
    bubble.group.rotation.x = -0.12 + pointer.y * 0.15;
    bubble.group.rotation.z = Math.sin(state.scroll * Math.PI * 2) * 0.12;
    bubble.group.position.y += Math.sin(time * 1.3 + 2) * 0.1;
    bubble.dots.forEach((d, i) => {
      const k = reducedMotion ? 0 : Math.max(0, Math.sin(time * 5 - i * 0.9));
      d.position.y = 0.22 + k * 0.12;
    });

    // Stack: the drafts fan apart in the gallery, and loosely in the hero.
    const fan = Math.max(1 - Math.abs(state.stage - 4) * 1.2, 0) + Math.max(0.35 - state.stage, 0);
    stack.sheets.forEach((m, i) => {
      const o = i - 1;
      m.position.x = o * fan * 1.25;
      m.position.y = -Math.abs(o) * fan * 0.15;
      m.rotation.z = -o * fan * 0.2;
    });
    stack.group.rotation.y = 0.45 + pointer.x * 0.25 + Math.sin(time * 0.5) * 0.08;
    stack.group.rotation.x = -0.15 - pointer.y * 0.1;
    stack.group.rotation.z = 0.12 + Math.sin(state.scroll * Math.PI * 2) * 0.1;
    stack.group.position.y += Math.sin(time * 0.9 + 3) * 0.08;

    const ps = poses.pin.s * (1 - state.hidden);
    glow.position.x = pin.group.position.x;
    glow.position.y = pin.group.position.y;
    glow.material.opacity = (1 - paperMix) * (1 - inkMix) * 0.9 * clamp01(ps * 2);
    glow.scale.setScalar(Math.max(9 * ps, 0.001));

    shadow.position.set(pin.group.position.x + 0.15, pin.group.position.y - 1.7 * ps, 0);
    shadow.material.opacity = state.paper * clamp01(ps * 2);
    shadow.scale.set(Math.max(3.2 * ps, 0.001), Math.max(1.6 * ps, 0.001), 1);

    dust.position.y = state.scroll * 14;
    dust.rotation.y = pointer.x * 0.05;
    dust.rotation.x = -pointer.y * 0.03;
    dustMat.color.copy(darkDust).lerp(paperDust, paperMix).lerp(inkDust, inkMix);
    dustMat.opacity = lerp(0.75, 0.35, paperMix);

    // The camera stops drifting in the footer so the pin stays lined up with the words.
    camera.position.x = pointer.x * 0.25 * (1 - footerSettle);
    camera.position.y = -pointer.y * 0.15 * (1 - footerSettle);
    camera.lookAt(0, 0, 0);

    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  return {
    update(next) { state = { ...state, ...next }; },
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('resize', resize);
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of mats) { m.map?.dispose?.(); m.dispose?.(); }
      });
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
