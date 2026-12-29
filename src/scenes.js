// Three.js scenes. Bundled into web/js/scenes.bundle.js by scripts/bundle.js.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BoxGeometry, PlaneGeometry, CylinderGeometry, TorusGeometry,
  MeshStandardMaterial, MeshPhysicalMaterial, MeshBasicMaterial, HemisphereLight, DirectionalLight, Vector2, Vector3, Raycaster,
  ShadowMaterial, PCFSoftShadowMap, ACESFilmicToneMapping, PMREMGenerator, CanvasTexture, SRGBColorSpace,
  RepeatWrapping, InstancedMesh, Object3D, Color, DoubleSide,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const MAROON = 0x6e1423, STEEL = 0x2f6690, INK = 0x1b1e24, PAPER = 0xfbfaf6, GREY = 0xc7ccd3, CHROME = 0xb9c0c8;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
/** Repeatable pseudo-random number, so a scene looks the same on every visit. */
const noise = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

const mat = (color, extra) => new MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.02, ...extra });
const chrome = () => mat(CHROME, { metalness: 0.92, roughness: 0.24 });
const place = (mesh, x = 0, y = 0, z = 0) => {
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
const box = (w, h, d, material, x, y, z) => place(new Mesh(new BoxGeometry(w, h, d), material), x, y, z);
const soft = (w, h, d, material, x, y, z, r = 0.05) => place(new Mesh(new RoundedBoxGeometry(w, h, d, 3, r), material), x, y, z);
const rod = (radius, length, material, x, y, z) => place(new Mesh(new CylinderGeometry(radius, radius, length, 20), material), x, y, z);

function canvasTexture(width, height, paint) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  paint(c.getContext('2d'), width, height);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Oak boards: long grain lines and a few knots. */
function wood(base = '#a9825a') {
  const t = canvasTexture(1024, 512, (g, w, h) => {
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 520; i++) {
      const y = noise(i) * h;
      g.strokeStyle = `rgba(${noise(i + 1) > 0.5 ? '74,46,24' : '214,178,136'},${0.08 + noise(i + 2) * 0.2})`;
      g.lineWidth = 0.5 + noise(i + 3) * 2.5;
      g.beginPath();
      g.moveTo(noise(i + 4) * w - 200, y);
      g.bezierCurveTo(w * 0.3, y + noise(i + 5) * 14 - 7, w * 0.6, y + noise(i + 6) * 14 - 7, w, y + noise(i + 7) * 10 - 5);
      g.stroke();
    }
    g.fillStyle = 'rgba(54,32,16,.35)';
    for (let k = 1; k < 4; k++) g.fillRect(0, (h / 4) * k, w, 2);
  });
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

function paperFace(seed, marked = true) {
  return canvasTexture(256, 340, (g, w) => {
    g.fillStyle = '#fbfaf6';
    g.fillRect(0, 0, w, 340);
    g.fillStyle = '#6e1423';
    g.fillRect(0, 0, w, 26);
    g.fillStyle = '#1b1e24';
    g.fillRect(24, 46, 150, 13);
    g.fillStyle = '#8b929c';
    g.fillRect(24, 68, 100, 7);
    for (let i = 0; i < 4; i++) {
      const y = 108 + i * 52;
      g.fillStyle = '#c7ccd3';
      g.fillRect(20, y - 14, w - 40, 2);
      g.fillStyle = '#3d444f';
      g.fillRect(24, y + 4, 120 - ((i * 29 + seed * 17) % 50), 9);
      g.strokeStyle = '#1b1e24';
      g.lineWidth = 3;
      g.strokeRect(w - 62, y - 2, 30, 30);
      if (marked && i === seed % 4) {
        g.strokeStyle = '#2f6690';
        g.lineWidth = 6;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(w - 59, y + 2);
        g.lineTo(w - 36, y + 24);
        g.moveTo(w - 35, y + 1);
        g.lineTo(w - 58, y + 25);
        g.stroke();
      }
    }
  });
}

/** A card with printed text, used for nameplates and signs. */
function sign(text, { width = 512, height = 128, bg = '#fbfaf6', fg = '#1b1e24', sub = '' } = {}) {
  return canvasTexture(width, height, (g) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, width, height);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = sub ? height * 0.38 : height * 0.46;
    const font = (s) => `600 ${s}px 'Zilla Slab', Georgia, serif`;
    g.font = font(size);
    while (g.measureText(text).width > width - 40 && size > 20) g.font = font((size -= 2));
    g.fillText(text, width / 2, sub ? height * 0.36 : height / 2);
    if (sub) {
      g.font = `600 ${height * 0.26}px 'Public Sans', system-ui, sans-serif`;
      g.fillText(sub, width / 2, height * 0.74);
    }
  });
}

/** Unlit, so lettering keeps its printed contrast under the stage lights. */
const printed = (map) => new MeshBasicMaterial({ map, toneMapped: false });

/** A flat sheet of ballot paper lying in the x/z plane, printed side up. */
function sheet(w, d, face, plain) {
  return box(w, 0.012, d, [plain, plain, face, plain, plain, plain]);
}

function stage(el, { fov = 32, onFrame, shadow = 14 }) {
  let renderer;
  // Ask first, so a device without WebGL gets the fallback text and a quiet console.
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) {
    el.classList.add('no-webgl');
    return null;
  }
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    el.classList.add('no-webgl');
    return null;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  el.prepend(renderer.domElement);
  const scene = new Scene();
  const camera = new PerspectiveCamera(fov, 1, 0.1, 300);
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.55;
  room.dispose();
  pmrem.dispose();
  scene.add(new HemisphereLight(0xf4f7ff, 0x8a7a68, 0.7));
  const sun = new DirectionalLight(0xfff2e0, 2.2);
  sun.position.set(6, 12, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 5;
  Object.assign(sun.shadow.camera, { left: -shadow, right: shadow, top: shadow, bottom: -shadow });
  scene.add(sun);

  const pointer = { x: 0, y: 0, dragX: 0, down: false, lastX: 0, moved: 0, inside: false };
  let visible = true, raf = 0, dead = false;
  const api = { scene, camera, renderer, pointer, aspect: 1 };
  const loop = (t) => {
    raf = 0;
    if (dead || !visible || document.hidden) return;
    onFrame(t / 1000, api);
    renderer.render(scene, camera);
    if (!still()) raf = requestAnimationFrame(loop);
  };
  const wake = () => { if (!raf && !dead) raf = requestAnimationFrame(loop); };
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = el;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    api.aspect = camera.aspect = w / h;
    camera.updateProjectionMatrix();
    wake();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(el);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) wake(); });
  io.observe(el);
  const move = (e) => {
    const r = el.getBoundingClientRect();
    pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    pointer.inside = true;
    if (pointer.down) {
      pointer.dragX += (e.clientX - pointer.lastX) / r.width;
      pointer.moved += Math.abs(e.clientX - pointer.lastX);
      pointer.lastX = e.clientX;
    }
    wake();
  };
  const down = (e) => { pointer.down = true; pointer.lastX = e.clientX; pointer.moved = 0; };
  const up = () => { pointer.down = false; };
  const leave = () => { pointer.inside = false; wake(); };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerleave', leave);
  addEventListener('pointerup', up);
  document.addEventListener('visibilitychange', wake);
  // Printed cards are drawn before web fonts arrive; redraw once they have.
  document.fonts?.ready.then(wake);
  api.wake = wake;
  api.dispose = () => {
    if (dead) return;
    dead = true;
    cancelAnimationFrame(raf);
    ro.disconnect();
    io.disconnect();
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointerleave', leave);
    removeEventListener('pointerup', up);
    document.removeEventListener('visibilitychange', wake);
    scene.traverse((o) => {
      o.geometry?.dispose();
      // A mesh can carry one material or an array of them.
      for (const m of [o.material].flat()) {
        m?.map?.dispose();
        m?.dispose();
      }
      o.isInstancedMesh && o.dispose();
    });
    environment.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };
  resize();
  return api;
}

function floor(y = 0, opacity = 0.2) {
  const f = new Mesh(new PlaneGeometry(200, 200), new ShadowMaterial({ opacity }));
  f.rotation.x = -Math.PI / 2;
  f.position.y = y;
  f.receiveShadow = true;
  return f;
}

/** Wooden table whose top surface is at y = 0. */
function table(width, depth, legs = 2.6) {
  const g = new Group();
  const top = wood();
  top.repeat.set(width / 7, depth / 4);
  g.add(soft(width, 0.22, depth, mat(0xffffff, { map: top, roughness: 0.48 }), 0, -0.11, 0));
  g.add(box(width - 0.5, 0.3, depth - 0.5, mat(0x6d5138), 0, -0.36, 0));
  for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(soft(0.24, legs, 0.24, mat(0x5d442e), x * (width / 2 - 0.4), -legs / 2 - 0.2, z * (depth / 2 - 0.4)));
  g.add(floor(-legs - 0.2, 0.1));
  return g;
}

/** Clear-walled ballot box with a steel frame and a slotted lid. Base at y = 0. */
function ballotBox(w = 3.2, h = 2.5, d = 2.4) {
  const g = new Group();
  const glass = new MeshPhysicalMaterial({
    color: 0xdfeaf2, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.14, clearcoat: 1,
    envMapIntensity: 1.6, side: DoubleSide, depthWrite: false,
  });
  const frame = chrome();
  const lid = mat(MAROON, { roughness: 0.34, metalness: 0.18 });
  for (const z of [-d / 2, d / 2]) { const wall = box(w, h, 0.03, glass, 0, h / 2 + 0.16, z); wall.castShadow = false; g.add(wall); }
  for (const x of [-w / 2, w / 2]) { const wall = box(0.03, h, d, glass, x, h / 2 + 0.16, 0); wall.castShadow = false; g.add(wall); }
  g.add(soft(w + 0.18, 0.18, d + 0.18, lid, 0, 0.09, 0));
  for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(rod(0.055, h, frame, (x * w) / 2, h / 2 + 0.16, (z * d) / 2));
  // Lid with a real opening: four pieces around the slot.
  const top = h + 0.27, slotW = w * 0.62, slotD = 0.16, side = (w + 0.18 - slotW) / 2, half = (d + 0.18 - slotD) / 2;
  for (const s of [-1, 1]) {
    g.add(soft(w + 0.18, 0.22, half, lid, 0, top, s * (slotD / 2 + half / 2)));
    g.add(box(side, 0.22, slotD, lid, s * (slotW / 2 + side / 2), top, 0));
    g.add(box(slotW, 0.04, 0.035, frame, 0, top + 0.13, s * (slotD / 2 + 0.018)));
  }
  g.add(soft(0.62, 0.46, 0.07, frame, 0, top - 0.42, d / 2 + 0.11, 0.03));
  const seal = place(new Mesh(new TorusGeometry(0.12, 0.028, 10, 28), mat(0xd9a03c, { metalness: 0.6, roughness: 0.3 })), 0, top - 0.46, d / 2 + 0.17);
  g.add(seal);
  return { group: g, top: top + 0.14, floorY: 0.19 };
}

/** Three-sided voting screen on legs. */
function booth() {
  const g = new Group();
  const panel = mat(STEEL, { roughness: 0.55 }), leg = chrome(), shelf = mat(0xd9dde2);
  g.add(soft(2.2, 2, 0.08, panel, 0, 2.2, -0.75));
  for (const s of [-1, 1]) g.add(soft(0.08, 2, 1.5, panel, s * 1.1, 2.2, 0));
  g.add(soft(2.12, 0.08, 1.2, shelf, 0, 1.65, -0.1));
  for (const x of [-1.05, 1.05]) for (const z of [-0.7, 0.68]) g.add(rod(0.04, 1.3, leg, x, 0.65, z));
  const label = new Mesh(new PlaneGeometry(1.7, 0.42), printed(sign('VOTE HERE', { fg: '#6e1423' })));
  label.position.set(0, 2.78, -0.7);
  g.add(label);
  return g;
}

/**
 * The polling table: ballots drop through the slot of a clear box and settle on the
 * pile inside; booths stand behind. Scrolling raises the camera.
 */
export function hero(el) {
  const set = new Group();
  set.add(table(11.5, 6.4));
  const urn = ballotBox();
  urn.group.position.set(0.6, 0, 0.2);
  set.add(urn.group);

  const plain = mat(PAPER, { roughness: 0.85 });
  const faces = [0, 1, 2, 3].map((i) => mat(0xffffff, { map: paperFace(i), roughness: 0.85 }));
  // Papers already in the box.
  for (let i = 0; i < 46; i++) {
    const s = sheet(1.05, 0.72, faces[i % 4], plain);
    s.position.set(0.6 + (noise(i) - 0.5) * 1.7, urn.floorY + 0.02 + i * 0.0165, 0.2 + (noise(i + 9) - 0.5) * 1.2);
    s.rotation.set((noise(i + 3) - 0.5) * 0.1, (noise(i + 5) - 0.5) * 2.6, (noise(i + 7) - 0.5) * 0.1);
    set.add(s);
  }
  // Papers on their way in, turning edge-on to pass the slot.
  const falling = [0, 1, 2].map((i) => {
    const s = sheet(1.25, 0.92, faces[(i + 1) % 4], plain);
    set.add(s);
    return s;
  });

  // Blank ballot pad, spare stack, pencil, stamp and ink pad.
  for (let i = 0; i < 22; i++) {
    const s = sheet(1.15, 1.5, mat(0xffffff, { map: i === 21 ? paperFace(2, false) : null }), plain);
    s.position.set(-3.3 + (noise(i) - 0.5) * 0.05, 0.01 + i * 0.013, 0.9 + (noise(i + 2) - 0.5) * 0.05);
    s.rotation.y = 0.28 + (noise(i + 4) - 0.5) * 0.05;
    set.add(s);
  }
  const pencil = new Group();
  pencil.add(rod(0.055, 1.35, mat(0xd9a03c, { roughness: 0.4 }), 0, 0, 0));
  pencil.add(place(new Mesh(new CylinderGeometry(0.004, 0.055, 0.17, 20), mat(0xe8cfa4)), 0, -0.76, 0));
  pencil.add(rod(0.058, 0.1, chrome(), 0, 0.72, 0));
  pencil.rotation.set(Math.PI / 2, 0, -0.9);
  pencil.position.set(-2.55, 0.36, 1.25);
  set.add(pencil);
  set.add(soft(1.05, 0.14, 0.75, mat(INK, { roughness: 0.3, metalness: 0.4 }), 3.7, 0.07, 1.4));
  set.add(box(0.85, 0.02, 0.55, mat(0x3c1a52, { roughness: 0.2 }), 3.7, 0.15, 1.4));
  set.add(soft(0.62, 0.2, 0.42, mat(0x5d442e), 3.25, 0.1, 0.45));
  set.add(rod(0.11, 0.55, mat(0x8a6a49, { roughness: 0.35 }), 3.25, 0.46, 0.45));
  set.add(place(new Mesh(new CylinderGeometry(0.2, 0.14, 0.18, 24), mat(MAROON, { roughness: 0.3 })), 3.25, 0.8, 0.45));
  const card = soft(2.1, 0.62, 0.06, mat(0xfbfaf6), -2.6, 0.34, -1.7);
  const face = new Mesh(new PlaneGeometry(2, 0.56), printed(sign('POLLING STATION', { height: 144, fg: '#6e1423' })));
  face.position.z = 0.036;
  card.add(face);
  card.rotation.set(-0.12, 0.2, 0);
  set.add(card);

  for (const [x, z, turn] of [[-5.6, -6, 0.22], [-2.4, -7, 0.04], [6.2, -6, -0.24]]) {
    const b = booth();
    b.position.set(x, -2.8, z);
    b.rotation.y = turn;
    b.scale.setScalar(1.25);
    set.add(b);
  }

  const api = stage(el, {
    onFrame(t, { camera, pointer, aspect }) {
      falling.forEach((s, i) => {
        const p = still() ? (i === 0 ? 0.3 : 2) : ((t * 0.17 + i / 3) % 1);
        s.visible = p <= 1;
        // Approach, turn upright over the slot, drop through, then flutter flat onto the pile.
        const come = ease(clamp(p / 0.45));
        const fall = ease(clamp((p - 0.45) / 0.3));
        const rest = ease(clamp((p - 0.75) / 0.25));
        const y = 6.4 - come * 2.7 - fall * 2.1 - rest * 0.66;
        s.position.set(0.6 + (1 - come) * (i - 1) * 2.2 + rest * (i - 1) * 0.3, y, 0.2 + (1 - come) * 1.4 - rest * 0.1);
        s.rotation.set((Math.PI / 2) * clamp(come * 1.15) * (1 - rest), (1 - come) * (i - 1) * 1.1 + rest * (i - 1) * 0.7, (1 - come) * 0.3);
      });
      const scroll = clamp(scrollY / innerHeight);
      const narrow = aspect < 1.5;
      const angle = -0.16 + pointer.x * 0.09 + pointer.dragX * 2.4 + (still() ? 0 : Math.sin(t * 0.17) * 0.05);
      const radius = (narrow ? 21 : 15.2) - scroll * 1.8;
      // Shift the subject right on wide screens to leave room for the headline.
      const aim = narrow ? 0.5 : -2.9;
      camera.position.set(aim + Math.sin(angle) * radius, 5.6 + scroll * 4.5 + pointer.y * 0.35, Math.cos(angle) * radius);
      camera.lookAt(aim, 1.5 - scroll * 0.6, 0);
    },
  });
  api?.scene.add(set);
  return api;
}

/** A side chair. Returns the group and the material that carries the seat's status. */
function chair(colour) {
  const g = new Group();
  const cloth = mat(colour, { roughness: 0.78 }), leg = chrome();
  g.add(soft(0.82, 0.14, 0.78, cloth, 0, 0.62, 0, 0.06));
  g.add(soft(0.82, 0.7, 0.12, cloth, 0, 1.2, 0.37, 0.05));
  for (const x of [-0.34, 0.34]) {
    g.add(rod(0.032, 0.62, leg, x, 0.31, -0.3));
    g.add(rod(0.032, 1.4, leg, x, 0.7, 0.38));
  }
  return { group: g, cloth };
}

/**
 * The register as a chamber: one chair per seat, coloured by status, curved
 * around the ballot box. Hovering names a seat (organisers only).
 */
export function chamber(el, seats, onHover) {
  const set = new Group();
  const colours = { voted: MAROON, claimed: STEEL, open: GREY };
  const n = seats.length;
  const rows = [];
  let left = n, radius = 4;
  while (left > 0) {
    const fit = Math.max(4, Math.floor((Math.PI * 0.94 * radius) / 1.08));
    const take = Math.min(fit, left);
    rows.push({ take, radius });
    left -= take;
    radius += 1.5;
  }
  let index = 0;
  const chairs = [];
  for (const row of rows) {
    for (let i = 0; i < row.take; i++, index++) {
      const seat = seats[index];
      const c = chair(colours[seat.state]);
      const spread = Math.PI * 0.94;
      const a = -spread / 2 + spread * (row.take === 1 ? 0.5 : i / (row.take - 1));
      c.group.position.set(Math.sin(a) * row.radius, 0, Math.cos(a) * row.radius - 2);
      c.group.rotation.y = a;
      c.group.userData.seat = index;
      if (seat.state === 'voted') {
        const paper = sheet(0.42, 0.55, mat(0xffffff, { map: paperFace(index) }), mat(PAPER));
        paper.position.set(0, 0.705, -0.04);
        c.group.add(paper);
      }
      set.add(c.group);
      chairs.push(c.group);
    }
  }
  const urn = ballotBox(1.6, 1.2, 1.1);
  urn.group.position.set(0, 0.9, -1.6);
  const desk = table(3, 1.8, 0.7);
  desk.position.set(0, 0.9, -1.6);
  set.add(desk, urn.group, floor(0, 0.18));

  const outer = rows.length ? rows.at(-1).radius : 4;
  const ray = new Raycaster(), ndc = new Vector2(), aim = new Vector3();
  let start, hovered = -1;
  const api = stage(el, {
    shadow: Math.max(12, outer + 4),
    onFrame(t, { camera, pointer, aspect }) {
      start ??= t;
      chairs.forEach((c, i) => {
        const p = still() ? 1 : ease(clamp((t - start - i * Math.min(0.03, 1.2 / n)) / 0.7));
        const lift = i === hovered ? 0.28 : 0;
        c.position.y += ((1 - p) * 2.5 + lift - c.position.y) * (still() ? 1 : 0.35);
        c.visible = p > 0;
      });
      const half = Math.tan((camera.fov * Math.PI) / 360);
      const distance = Math.max((outer + 1.2) / (half * aspect), (outer * 0.34 + 1.5) / half);
      const angle = pointer.x * 0.12 + pointer.dragX * 2;
      aim.set(0, 0.6, (outer - 3.6) / 2);
      camera.position.set(Math.sin(angle) * distance * 0.78, distance * 0.66, aim.z + Math.cos(angle) * distance * 0.78);
      camera.lookAt(aim);
      if (onHover) {
        let next = -1;
        if (pointer.inside && !pointer.down) {
          ndc.set(pointer.x, pointer.y);
          ray.setFromCamera(ndc, camera);
          let node = ray.intersectObjects(chairs, true)[0]?.object;
          while (node && node.userData.seat === undefined) node = node.parent;
          next = node ? node.userData.seat : -1;
        }
        if (next !== hovered) { hovered = next; onHover(next); }
      }
    },
  });
  api?.scene.add(set);
  return api;
}

/** The counting table: one banded stack of ballots per candidate, height by votes. */
export function tally(el, rows) {
  const set = new Group();
  const gap = 2.3;
  const width = Math.max(7, rows.length * gap + 1.4);
  set.add(table(width, 4.6, 1.8));
  const max = Math.max(1, ...rows.map((r) => r.votes));
  const dummy = new Object3D();
  const stacks = rows.map((row, i) => {
    const x = (i - (rows.length - 1) / 2) * gap;
    const tray = row.winner ? mat(MAROON, { roughness: 0.3, metalness: 0.2 }) : mat(0x59616d, { roughness: 0.4, metalness: 0.3 });
    set.add(soft(1.7, 0.12, 1.45, tray, x, 0.06, -0.35));
    const count = row.votes ? Math.max(2, Math.round((row.votes / max) * 90)) : 0;
    const each = 0.034;
    let sheets = null;
    if (count) {
      sheets = new InstancedMesh(new BoxGeometry(1.4, each * 0.8, 1.14), mat(PAPER, { roughness: 0.9 }), count);
      for (let k = 0; k < count; k++) {
        dummy.position.set((noise(k + i * 91) - 0.5) * 0.07, 0.12 + each * (k + 0.5), (noise(k * 3 + i) - 0.5) * 0.07);
        dummy.rotation.set(0, (noise(k * 7 + i) - 0.5) * 0.09, 0);
        dummy.updateMatrix();
        sheets.setMatrixAt(k, dummy.matrix);
      }
      sheets.castShadow = sheets.receiveShadow = true;
      sheets.position.set(x, 0, -0.35);
      set.add(sheets);
    }
    const band = box(1.46, 0.1, 0.24, mat(row.winner ? MAROON : STEEL), x, 0.12 + count * each, -0.35);
    band.visible = !!count;
    set.add(band);
    let rosette = null;
    if (row.winner) {
      rosette = new Group();
      const gold = mat(0xd9a03c, { metalness: 0.5, roughness: 0.3 });
      rosette.add(place(new Mesh(new TorusGeometry(0.3, 0.1, 14, 36), gold)));
      rosette.add(place(new Mesh(new CylinderGeometry(0.27, 0.27, 0.08, 36), mat(MAROON))).rotateX(Math.PI / 2));
      for (const side of [-1, 1]) {
        const ribbon = box(0.17, 0.55, 0.04, mat(STEEL), side * 0.15, -0.55, -0.03);
        ribbon.rotation.z = side * 0.28;
        rosette.add(ribbon);
      }
      rosette.position.set(x, 0, -0.35);
      set.add(rosette);
    }
    const plate = soft(1.95, 0.66, 0.06, mat(0xfbfaf6), x, 0.33, 1.25);
    const face = new Mesh(new PlaneGeometry(1.9, 0.62), printed(sign(row.name, { height: 168, sub: `${row.votes} ${row.votes === 1 ? 'vote' : 'votes'}`, fg: row.winner ? '#6e1423' : '#1b1e24' })));
    face.position.z = 0.035;
    plate.add(face);
    plate.rotation.x = -0.34;
    set.add(plate);
    return { sheets, band, rosette, count, each };
  });
  let start;
  const api = stage(el, {
    shadow: Math.max(10, width / 2 + 3),
    onFrame(t, { camera, pointer, aspect }) {
      start ??= t;
      const p = still() ? 1 : ease(clamp((t - start) / 2.4));
      for (const s of stacks) {
        const shown = Math.ceil(s.count * p);
        if (s.sheets) s.sheets.count = shown;
        s.band.position.y = 0.12 + shown * s.each + 0.04;
        if (s.rosette) {
          s.rosette.visible = p > 0.95;
          s.rosette.position.y = 0.12 + s.count * s.each + 1.02 + (still() ? 0 : Math.sin(t * 1.6) * 0.06);
          s.rosette.rotation.y = still() ? 0 : Math.sin(t * 0.9) * 0.5;
        }
      }
      const half = Math.tan((camera.fov * Math.PI) / 360);
      const distance = Math.max((width * 0.56) / (half * aspect), 3.45 / half);
      const angle = pointer.x * 0.14 + pointer.dragX * 2.4;
      camera.position.set(Math.sin(angle) * distance, distance * 0.46 + 1, Math.cos(angle) * distance);
      camera.lookAt(0, 1.1, 0);
    },
  });
  api?.scene.add(set);
  return api;
}

/**
 * Your own ballot going in: the paper waits above the box and drops when cast() is
 * called. With `done`, the box already holds it.
 */
export function urnDrop(el, { done = false } = {}) {
  const set = new Group();
  set.add(table(7, 4.4, 1.6));
  const urn = ballotBox(2.8, 2.1, 2);
  set.add(urn.group);
  const plain = mat(PAPER);
  for (let i = 0; i < 14; i++) {
    const s = sheet(1, 0.7, mat(0xffffff, { map: paperFace(i) }), plain);
    s.position.set((noise(i) - 0.5) * 1.4, urn.floorY + i * 0.017, (noise(i + 4) - 0.5) * 0.9);
    s.rotation.y = (noise(i + 8) - 0.5) * 2.4;
    set.add(s);
  }
  const mine = sheet(1.3, 0.95, mat(0xffffff, { map: paperFace(1) }), plain);
  set.add(mine);
  let cast = done, at = null, now = 0;
  const api = stage(el, {
    onFrame(t, { camera, pointer }) {
      now = t;
      if (cast && at === null) at = done || still() ? t - 10 : t;
      const p = at === null ? 0 : clamp((t - at) / 1.6);
      const turn = ease(clamp(p / 0.25)), fall = ease(clamp((p - 0.25) / 0.45)), rest = ease(clamp((p - 0.7) / 0.3));
      const hover = at === null && !still() ? Math.sin(t * 1.4) * 0.08 : 0;
      mine.position.set(0, 4.2 + hover - turn * 0.9 - fall * 2.4 - rest * 0.45, rest * 0.1);
      mine.rotation.set((Math.PI / 2) * turn * (1 - rest) + (1 - turn) * 0.35, rest * 0.5 + (1 - turn) * -0.4, 0);
      const angle = 0.35 + pointer.x * 0.1 + pointer.dragX * 2;
      camera.position.set(Math.sin(angle) * 12, 6, Math.cos(angle) * 12);
      camera.lookAt(0, 1.9, 0);
    },
  });
  if (!api) return null;
  api.scene.add(set);
  api.cast = () => { cast = true; at = still() ? now - 10 : null; api.wake(); };
  return api;
}

const METHOD = {
  constructor: ['Deployed', '#1b1e24'], addCandidate: ['Candidate', '#2f6690'], registerVoters: ['Register', '#5d6673'],
  open: ['Opened', '#1f6b45'], vote: ['Ballot', '#fbfaf6'], close: ['Closed', '#6e1423'],
};

/** The ledger as linked record blocks. Click a block to inspect its entry. */
export function chain(el, entries, onPick) {
  const set = new Group();
  const STEP = 1.75;
  const lift = (i) => 0.85;
  const faces = new Map();
  const blocks = entries.map((entry, i) => {
    const [label, colour] = METHOD[entry.method] ?? METHOD.vote;
    const side = mat(new Color(colour).getHex(), { roughness: 0.45, metalness: 0.1 });
    const front = mat(0xffffff, {
      map: faces.get(`${label}${i}`) ?? sign(label, { width: 256, height: 256, bg: colour, fg: entry.method === 'vote' ? '#1b1e24' : '#ffffff', sub: `#${entry.seq}` }),
    });
    const b = place(new Mesh(new BoxGeometry(1.2, 1.2, 0.5), [side, side, side, side, front, side]), i * STEP, lift(i), 0);
    b.userData.index = i;
    set.add(b);
    if (i) {
      for (const [x, turn] of [[-0.14, 0], [0.14, Math.PI / 2]]) {
        const link = place(new Mesh(new TorusGeometry(0.2, 0.05, 10, 24), chrome()), (i - 0.5) * STEP + x, lift(i), 0);
        link.rotation.x = turn;
        link.scale.x = 1.35;
        set.add(link);
      }
    }
    return b;
  });
  const rail = wood('#8a6a49');
  rail.repeat.set(Math.max(1, entries.length / 4), 0.5);
  set.add(soft(entries.length * STEP + 2, 0.18, 1.7, mat(0xffffff, { map: rail }), ((entries.length - 1) * STEP) / 2, 0.12, 0));
  let target = entries.length - 1, current = Math.max(0, target - 3), selected = target;
  const ray = new Raycaster(), ndc = new Vector2();
  const sunFollow = [];
  const api = stage(el, {
    onFrame(t, { camera, aspect, pointer, scene }) {
      current += (target - current) * (still() ? 1 : 0.07);
      const x = current * STEP;
      // The shadow-casting light travels with the camera, however long the ledger is.
      for (const [light, offset] of sunFollow) {
        light.position.x = x + offset;
        light.target.position.x = x;
        light.target.updateMatrixWorld();
      }
      const distance = aspect < 1 ? 11 : 8.2;
      camera.position.set(x - 2.6 + pointer.dragX * -6, 3.6, distance);
      camera.lookAt(x - 0.5 + pointer.dragX * -6, 0.8, 0);
      blocks.forEach((b, i) => {
        const on = i === selected;
        b.position.y += ((on ? 1.55 : lift(i)) - b.position.y) * (still() ? 1 : 0.12);
        b.rotation.y += ((on && !still() ? Math.sin(t) * 0.25 : 0) - b.rotation.y) * 0.1;
      });
    },
  });
  if (!api) return null;
  api.scene.add(set);
  api.scene.traverse((o) => { if (o.isDirectionalLight) sunFollow.push([o, o.position.x]); });
  sunFollow.forEach(([light]) => api.scene.add(light.target));
  api.select = (i) => { selected = target = clamp(i, 0, entries.length - 1); api.wake(); };
  el.addEventListener('pointerup', () => {
    if (api.pointer.moved > 6) return;
    ndc.set(api.pointer.x, api.pointer.y);
    ray.setFromCamera(ndc, api.camera);
    const hit = ray.intersectObjects(blocks, false)[0];
    if (hit) onPick(hit.object.userData.index);
  });
  api.wake();
  return api;
}
