// Three.js scenes. Bundled into web/js/scenes.bundle.js by scripts/bundle.js.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BoxGeometry, PlaneGeometry, MeshStandardMaterial,
  HemisphereLight, DirectionalLight, Vector3, Raycaster, Vector2, Color, ShadowMaterial, PCFSoftShadowMap,
  CanvasTexture, SRGBColorSpace, EdgesGeometry, LineSegments, LineBasicMaterial,
} from 'three';

const INK = 0x14171c, PAPER = 0xfbf9f3, RED = 0xc2361f, OAK = 0xb59a72, SLATE = 0x39424e;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const mat = (color, extra) => new MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.05, ...extra });
const box = (w, h, d, material, x = 0, y = 0, z = 0) => {
  const m = new Mesh(new BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
};

function stage(el, { fov = 34, onFrame }) {
  let renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    el.classList.add('no-webgl');
    return null;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  el.append(renderer.domElement);
  const scene = new Scene();
  const camera = new PerspectiveCamera(fov, 1, 0.1, 200);
  scene.add(new HemisphereLight(0xffffff, 0x6d6456, 1.7));
  const sun = new DirectionalLight(0xffffff, 2.1);
  sun.position.set(5, 9, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
  scene.add(sun);
  const floor = new Mesh(new PlaneGeometry(200, 200), new ShadowMaterial({ opacity: 0.16 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const pointer = { x: 0, y: 0, dragX: 0, down: false, lastX: 0, moved: 0 };
  let visible = true, raf = 0, dead = false;
  const api = { scene, camera, renderer, pointer, aspect: 1 };
  const draw = (t) => {
    onFrame(t / 1000, api);
    renderer.render(scene, camera);
  };
  const loop = (t) => {
    raf = 0;
    if (dead || !visible || document.hidden) return;
    draw(t);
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
    if (pointer.down) {
      pointer.dragX += (e.clientX - pointer.lastX) / r.width;
      pointer.moved += Math.abs(e.clientX - pointer.lastX);
      pointer.lastX = e.clientX;
    }
    wake();
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerdown', (e) => { pointer.down = true; pointer.lastX = e.clientX; pointer.moved = 0; });
  addEventListener('pointerup', () => { pointer.down = false; });
  document.addEventListener('visibilitychange', wake);
  api.wake = wake;
  api.dispose = () => {
    dead = true;
    cancelAnimationFrame(raf);
    ro.disconnect();
    io.disconnect();
    document.removeEventListener('visibilitychange', wake);
    scene.traverse((o) => {
      o.geometry?.dispose();
      // A mesh can carry one material or an array of them.
      for (const m of [o.material].flat()) {
        m?.map?.dispose();
        m?.dispose();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };
  resize();
  return api;
}

function paperTexture(seed) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 180;
  const g = c.getContext('2d');
  g.fillStyle = '#fbf9f3';
  g.fillRect(0, 0, 128, 180);
  g.fillStyle = '#14171c';
  g.fillRect(14, 16, 70, 8);
  for (let i = 0; i < 4; i++) {
    const y = 48 + i * 30;
    g.strokeStyle = '#14171c';
    g.lineWidth = 2;
    g.strokeRect(14, y, 16, 16);
    g.fillStyle = '#8b8578';
    g.fillRect(40, y + 5, 60 - ((i * 13 + seed * 7) % 24), 5);
    if (i === seed % 4) {
      g.strokeStyle = '#c2361f';
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(16, y + 2);
      g.lineTo(28, y + 14);
      g.moveTo(28, y + 2);
      g.lineTo(16, y + 14);
      g.stroke();
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Ballot box with marked ballots dropping through the slot; scrolling lifts the camera. */
export function hero(el) {
  const set = new Group();
  const sheets = [];
  const wood = mat(OAK), dark = mat(INK), metal = mat(SLATE, { metalness: 0.6, roughness: 0.35 });
  set.add(box(3.4, 2.1, 2.4, wood, 0, 1.05, 0));
  set.add(box(3.62, 0.22, 2.62, dark, 0, 2.21, 0));
  set.add(box(2.1, 0.04, 0.2, mat(0x000000), 0, 2.335, 0));
  for (const x of [-1.71, 1.71]) set.add(box(0.06, 2.1, 0.3, metal, x, 1.05, 1.06), box(0.06, 2.1, 0.3, metal, x, 1.05, -1.06));
  set.add(box(0.5, 0.42, 0.08, metal, 0, 1.55, 1.23), box(0.08, 0.16, 0.09, dark, 0, 1.52, 1.27));
  set.add(box(3.42, 0.34, 2.42, mat(RED), 0, 0.62, 0));
  for (let i = 0; i < 5; i++) {
    const face = mat(0xffffff, { map: paperTexture(i) });
    const paper = mat(PAPER);
    const sheet = box(1.7, 2.2, 0.025, [paper, paper, paper, paper, face, face]);
    set.add(sheet);
    sheets.push(sheet);
  }
  for (let i = 0; i < 26; i++) {
    const s = box(1.5, 0.03, 1.05, mat(PAPER), -3.3 + Math.sin(i * 7) * 0.05, 0.02 + i * 0.032, 0.7 + Math.cos(i * 5) * 0.05);
    s.rotation.y = 0.35 + Math.sin(i * 3) * 0.08;
    set.add(s);
  }
  set.add(box(0.14, 0.14, 2.1, metal, 2.9, 0.08, 0.9), box(0.34, 0.5, 0.34, mat(RED), 2.9, 0.26, -0.5));

  const api = stage(el, {
    onFrame(t, { camera, pointer, aspect }) {
      sheets.forEach((s, i) => {
        const p = still() ? i / sheets.length : (t * 0.16 + i / sheets.length) % 1;
        const fall = Math.min(1, p / 0.82);
        const y = 5.5 - fall * fall * 4.3;
        s.position.set(0, y, (1 - fall) * (i % 2 ? 0.5 : -0.5));
        s.rotation.set((1 - fall) * 0.5, (1 - fall) * (i - 2) * 0.5, (1 - fall) * 0.18 * (i % 2 ? 1 : -1));
        // The part below the slot is inside the box, so it simply disappears.
        s.visible = y > 1.25;
      });
      const scroll = Math.min(1, scrollY / innerHeight);
      const angle = 0.42 + pointer.x * 0.12 + pointer.dragX * 3 + (still() ? 0 : Math.sin(t * 0.2) * 0.07);
      const radius = (aspect < 1 ? 20 : 15) - scroll * 2;
      camera.position.set(Math.sin(angle) * radius, 5.4 + scroll * 6 + pointer.y * 0.4, Math.cos(angle) * radius);
      camera.lookAt(new Vector3(0, 2.5 - scroll, 0));
    },
  });
  api?.scene.add(set);
  return api;
}

/** One ballot stack per candidate; height is the vote count. */
export function tally(el, rows) {
  const set = new Group();
  const max = Math.max(1, ...rows.map((r) => r.votes));
  const gap = 2.3;
  const stacks = rows.map((row, i) => {
    const stack = new Group();
    stack.position.x = (i - (rows.length - 1) / 2) * gap;
    stack.add(box(1.8, 0.16, 1.5, mat(row.winner ? RED : SLATE), 0, 0.08, 0));
    // The stack is drawn as thin ballot papers; its height is proportional to the votes.
    const sheets = row.votes ? Math.max(1, Math.round((row.votes / max) * 60)) : 0;
    const height = (row.votes / max) * 3.6;
    const each = sheets ? height / sheets : 0;
    const parts = [];
    for (let k = 0; k < sheets; k++) {
      const s = box(1.45, each * 0.72, 1.1, mat(PAPER), Math.sin(k * 12.9 + i) * 0.035, 0.16 + each * (k + 0.5), Math.cos(k * 7.7) * 0.035);
      s.rotation.y = Math.sin(k * 3.3 + i) * 0.05;
      stack.add(s);
      parts.push(s);
    }
    if (row.winner) stack.add(box(1.5, 0.07, 0.22, mat(RED), 0, 0.2 + height, 0));
    set.add(stack);
    return { stack, parts, height };
  });
  const tags = rows.map((row) => {
    const tag = document.createElement('span');
    tag.className = 'tag3d';
    tag.textContent = `${row.name}  ${row.votes}`;
    el.append(tag);
    return tag;
  });
  let start;
  const at = new Vector3();
  const api = stage(el, {
    onFrame(t, { camera, pointer, aspect }) {
      start ??= t;
      const progress = still() ? 1 : Math.min(1, (t - start) / 1.8);
      stacks.forEach(({ parts }) => parts.forEach((p, k) => { p.visible = k < Math.ceil(parts.length * progress); }));
      const width = rows.length * gap;
      const radius = Math.max(13, (width * 1.9) / Math.max(aspect, 0.55));
      const angle = pointer.x * 0.18 + pointer.dragX * 3;
      camera.position.set(Math.sin(angle) * radius, 7, Math.cos(angle) * radius);
      camera.lookAt(0, 2.2, 0);
      camera.updateMatrixWorld();
      stacks.forEach(({ stack, height }, i) => {
        at.set(stack.position.x, height * progress + 0.9 + (i % 2) * (aspect < 1 ? 0.7 : 0), 0).project(camera);
        tags[i].style.transform = `translate(-50%,-100%) translate(${((at.x + 1) / 2) * el.clientWidth}px, ${((1 - at.y) / 2) * el.clientHeight}px)`;
      });
    },
  });
  api?.scene.add(set);
  if (!api) return null;
  const dispose = api.dispose;
  api.dispose = () => { tags.forEach((t) => t.remove()); dispose(); };
  return api;
}

/** The ledger as linked blocks. Click a block to inspect its entry. */
export function chain(el, entries, onPick) {
  const set = new Group();
  const colours = { constructor: INK, addCandidate: SLATE, registerVoters: OAK, open: 0x2f6b4f, vote: PAPER, close: RED };
  const blocks = entries.map((entry, i) => {
    const b = box(1, 1, 1, mat(colours[entry.method] ?? PAPER));
    const edges = new LineSegments(new EdgesGeometry(b.geometry), new LineBasicMaterial({ color: new Color(INK) }));
    b.add(edges);
    b.position.set(i * 1.55, 0.9 + Math.sin(i * 0.7) * 0.22, Math.cos(i * 0.55) * 0.7);
    b.userData.index = i;
    set.add(b);
    if (i) {
      const a = set.children.find((c) => c.userData.index === i - 1).position;
      const link = box(1, 0.09, 0.09, mat(SLATE, { metalness: 0.5 }));
      const d = b.position.clone().sub(a);
      link.scale.x = d.length();
      link.position.copy(a).addScaledVector(d, 0.5);
      link.quaternion.setFromUnitVectors(new Vector3(1, 0, 0), d.normalize());
      set.add(link);
    }
    return b;
  });
  let target = entries.length - 1, current = 0, selected = target;
  const ray = new Raycaster(), ndc = new Vector2();
  const api = stage(el, {
    onFrame(t, { camera, aspect }) {
      current += (target - current) * (still() ? 1 : 0.07);
      const x = current * 1.55;
      camera.position.set(x - 2.2, 4.2, aspect < 1 ? 12 : 8.4);
      camera.lookAt(x, 0.8, 0);
      blocks.forEach((b, i) => {
        const on = i === selected;
        b.position.y += ((on ? 1.9 : 0.9 + Math.sin(i * 0.7) * 0.22) - b.position.y) * 0.12;
        b.rotation.y += ((on && !still() ? t * 0.8 : 0) - b.rotation.y) * (on ? 1 : 0.1);
      });
    },
  });
  if (!api) return null;
  api.scene.add(set);
  api.select = (i) => { selected = target = Math.max(0, Math.min(entries.length - 1, i)); api.wake(); };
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
