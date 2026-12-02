// 3D 로봇 면접관 (Three.js) — 기본 도형으로 직접 모델링
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const RED = 0xe5322d;
const MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const BG = 0xdcdee3;

// 면접관 3종: 머리 형태·장갑 색·정장
export const VARIANTS = {
  female: { head: [0.82, 0.9, 0.86], armor: 0xf5f6f8, rough: 0.2, metal: 0.0, trim: 0xb9bec7,
    visor: "mask", crest: false, cheeks: false, suit: 0x3d4047, suitDark: 0x2b2d32, inner: "open" },
  male: { head: [0.82, 0.93, 0.86], armor: 0xf1f2f4, rough: 0.24, metal: 0.0, trim: 0xa3a9b3,
    visor: "mask", crest: true, cheeks: true, suit: 0x23314f, suitDark: 0x17213a, inner: "tie" },
  male2: { head: [0.76, 0.97, 0.84], armor: 0x575b63, rough: 0.3, metal: 0.6, trim: 0x2a2d33,
    visor: "band", crest: true, cheeks: false, suit: 0x7b8089, suitDark: 0x5f646d, inner: "turtle" },
};

/* ---------- 타원체 표면 위 조각(패치) 만들기 ---------- */
// theta: 위(0)→아래(π), phi: 정면 0, 오른쪽 +
function ellPoint(R, t, p, s = 1) {
  return new THREE.Vector3(R[0] * s * Math.sin(p) * Math.sin(t), R[1] * s * Math.cos(t), R[2] * s * Math.cos(p) * Math.sin(t));
}
function patch(R, t0, t1, wFn, cFn = () => 0, off = 0.01, segT = 32, segW = 16) {
  const pos = [], idx = [];
  for (let i = 0; i <= segT; i++) {
    const k = i / segT, t = t0 + (t1 - t0) * k, w = wFn(k), c = cFn(k);
    for (let j = 0; j <= segW; j++) {
      const v = ellPoint(R, t, c + w * ((j / segW) * 2 - 1), 1 + off);
      pos.push(v.x, v.y, v.z);
    }
  }
  for (let i = 0; i < segT; i++) for (let j = 0; j < segW; j++) {
    const a = i * (segW + 1) + j, b = a + segW + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const lerp = (a, b, k) => a + (b - a) * k;

// 눈 주변 작은 빛 번짐용 텍스처
let _glowTex = null;
function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, "rgba(255,255,255,0.9)");
  grd.addColorStop(0.35, "rgba(255,255,255,0.35)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  return _glowTex;
}

/* ---------- 로봇 한 명 조립 ---------- */
function buildRobot(v) {
  const root = new THREE.Group();
  const head = new THREE.Group();
  const HEAD_Y = 0.2;
  head.position.y = HEAD_Y;

  const mat = {
    armor: new THREE.MeshPhysicalMaterial({ color: v.armor, roughness: v.rough, metalness: v.metal, clearcoat: 0.7, clearcoatRoughness: 0.32 }),
    trim: new THREE.MeshPhysicalMaterial({ color: v.trim, roughness: 0.35, metalness: 0.2, clearcoat: 0.5, side: THREE.DoubleSide }),
    plate: new THREE.MeshPhysicalMaterial({ color: 0x0b0c0f, roughness: 0.1, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide }),
    metal: new THREE.MeshStandardMaterial({ color: 0x33363d, roughness: 0.35, metalness: 0.85 }),
    // 조명 부품은 톤매핑을 끄고 브랜드 레드를 그대로 표시
    eye: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: RED, emissiveIntensity: 1, toneMapped: false }),
    eyeCore: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffb4a8, emissiveIntensity: 1, toneMapped: false }),
    mouth: new THREE.MeshStandardMaterial({ color: 0x1a1c20, emissive: RED, emissiveIntensity: 0, roughness: 0.4, toneMapped: false }),
    glow: new THREE.SpriteMaterial({ map: glowTexture(), color: RED, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.6 }),
    suit: new THREE.MeshStandardMaterial({ color: v.suit, roughness: 0.82, side: THREE.DoubleSide }),
    suitDark: new THREE.MeshStandardMaterial({ color: v.suitDark, roughness: 0.78, side: THREE.DoubleSide }),
    shirt: new THREE.MeshStandardMaterial({ color: 0xf3f4f6, roughness: 0.65, side: THREE.DoubleSide }),
    dark: new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.55, side: THREE.DoubleSide }),
    accent: new THREE.MeshStandardMaterial({ color: RED, roughness: 0.5, side: THREE.DoubleSide }),
  };
  const add = (parent, geo, m, cast = true) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };

  // 머리 본체
  const HR = v.head;
  const skull = add(head, new THREE.SphereGeometry(1, 96, 64), mat.armor);
  skull.scale.set(...HR);

  // 얼굴판 + 눈
  const eyes = [];
  const eyeT = 1.52, eyeP = 0.36;
  if (v.visor === "mask") {
    add(head, patch(HR, 1.14, 2.22, (k) => lerp(0.78, 0.34, Math.pow(k, 1.4))), mat.plate, false);
  } else {
    add(head, patch(HR, 1.4, 1.66, () => 0.86), mat.plate, false);
  }
  for (const s of [-1, 1]) {
    const p = ellPoint(HR, eyeT, s * eyeP, 1.02);
    const n = p.clone().normalize();
    const g = new THREE.Group();
    g.position.copy(p);
    g.lookAt(p.clone().add(n));
    const r = v.visor === "band" ? 0.06 : 0.085;
    add(g, new THREE.TorusGeometry(r, r * 0.26, 16, 48), mat.eye, false);
    add(g, new THREE.SphereGeometry(r * 0.38, 24, 16), mat.eyeCore, false);
    const halo = new THREE.Sprite(mat.glow);
    halo.scale.setScalar(r * 5.5);
    halo.position.z = 0.02;
    g.add(halo);
    head.add(g);
    eyes.push(g);
  }

  // 입 조명 (말할 때 켜짐)
  const mouth = [];
  [[2.0, 0.2], [2.07, 0.15], [2.14, 0.1]].forEach(([t, w]) => {
    const m = add(head, patch(HR, t, t + 0.035, () => w, () => 0, 0.022, 4, 10), mat.mouth.clone(), false);
    mouth.push(m);
  });

  // 이마 통풍구, 머리 능선, 볼 패널, 이음선
  add(head, patch(HR, 0.62, 0.7, () => 0.16, () => 0, 0.012, 4, 12), mat.plate, false);
  if (v.crest) add(head, patch(HR, 0.12, 1.08, (k) => lerp(0.03, 0.07, k), () => 0, 0.018, 24, 6), mat.trim);
  if (v.cheeks) for (const s of [-1, 1]) add(head, patch(HR, 1.3, 2.2, (k) => lerp(0.16, 0.24, k), () => s * 1.02, 0.014, 20, 8), mat.trim);
  for (const s of [-1, 1]) add(head, patch(HR, 0.3, 2.35, () => 0.006, (k) => s * lerp(0.55, 0.92, k), 0.006, 40, 2), mat.trim, false);

  // 귀 모듈
  for (const s of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(s * (HR[0] - 0.02), 0.02, -0.04);
    ear.rotation.z = Math.PI / 2;
    add(ear, new THREE.CylinderGeometry(0.22, 0.24, 0.16, 48), mat.metal);
    const cap = add(ear, new THREE.CylinderGeometry(0.16, 0.16, 0.18, 48), mat.armor);
    cap.position.y = -s * 0.04;
    const led = add(ear, new THREE.TorusGeometry(0.1, 0.012, 8, 40), mat.eye, false);
    led.rotation.x = Math.PI / 2;
    led.position.y = -s * 0.13;
    head.add(ear);
  }
  root.add(head);

  // 목
  const neck = new THREE.Group();
  neck.position.y = -0.8;
  add(neck, new THREE.CylinderGeometry(0.3, 0.34, 0.42, 48), mat.metal);
  for (let i = 0; i < 3; i++) {
    const ring = add(neck, new THREE.TorusGeometry(0.32, 0.022, 10, 48), mat.trim, false);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.12 + i * 0.12;
  }
  root.add(neck);

  // 상반신 (정장): 어깨가 화면 밖까지 넓게 이어지도록 납작하고 넓은 타원체 + 아래 원기둥
  const body = new THREE.Group();
  const TR = [2.7, 1.1, 1.0];
  const P = (x) => x * (1.95 / TR[0]); // 몸통 폭이 넓어진 만큼 각도 보정
  body.position.y = -2.06;
  const torso = add(body, new THREE.SphereGeometry(1, 128, 64), mat.suit);
  torso.scale.set(...TR);
  const lower = add(body, new THREE.CylinderGeometry(1, 1.02, 2.6, 128, 1, true), mat.suit);
  lower.scale.set(TR[0], 1, TR[2]);
  lower.position.y = -1.3;

  const vW = (k) => P(lerp(0.42, 0.0, k)); // 셔츠 V
  if (v.inner === "turtle") {
    add(body, patch(TR, 0.12, 1.02, vW, () => 0, 0.012), mat.dark);
    const col = add(root, new THREE.CylinderGeometry(0.38, 0.42, 0.24, 48), mat.dark);
    col.position.y = -0.98;
  } else {
    add(body, patch(TR, 0.12, 1.02, vW, () => 0, 0.012), mat.shirt);
    const col = add(root, new THREE.CylinderGeometry(0.36, 0.4, 0.16, 48, 1, true), mat.shirt);
    col.position.y = -0.98;
  }
  if (v.inner === "tie") {
    add(body, patch(TR, 0.16, 0.3, (k) => P(lerp(0.07, 0.05, k)), () => 0, 0.02, 6, 6), mat.dark);
    add(body, patch(TR, 0.3, 1.45, (k) => P(lerp(0.045, 0.1, k)), () => 0, 0.018, 24, 6), mat.dark);
  }
  if (v.inner === "open") {
    for (const s of [-1, 1]) add(body, patch(TR, 0.13, 0.46, (k) => P(lerp(0.14, 0.02, k)), (k) => s * P(lerp(0.2, 0.3, k)), 0.018, 10, 6), mat.shirt);
  }
  // 라펠
  for (const s of [-1, 1]) {
    add(body, patch(TR, 0.13, 1.32, (k) => P(lerp(0.045, 0.085, Math.min(1, k * 1.6))) * (k > 0.85 ? lerp(1, 0.3, (k - 0.85) / 0.15) : 1),
      (k) => s * (vW(Math.min(k, 1)) + P(lerp(0.045, 0.08, k))), 0.016, 30, 8), mat.suitDark);
  }
  // 포켓치프 (브랜드 레드)
  add(body, patch(TR, 0.86, 0.92, () => P(0.07), () => P(0.62), 0.02, 4, 6), mat.accent);
  root.add(body);
  return { root, head, eyes, mouth, eyeMats: [mat.eye, mat.eyeCore], glow: mat.glow };
}

function disposeTree(o) {
  o.traverse((c) => {
    if (c.geometry) c.geometry.dispose();
    if (c.material) (Array.isArray(c.material) ? c.material : [c.material]).forEach((m) => m.dispose());
  });
}

function makeRenderer(w, h, preserve = false) {
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: preserve });
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, MOBILE ? 1.5 : 2));
  r.setSize(w, h, false);
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.92;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  return r;
}
function makeScene(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.4;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x80868f, 0.35));
  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(2.6, 3.6, 4.2);
  key.castShadow = true;
  key.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048);
  key.shadow.camera.left = -3; key.shadow.camera.right = 3; key.shadow.camera.top = 3; key.shadow.camera.bottom = -3;
  key.shadow.bias = -0.0004;
  key.shadow.radius = 6;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xe8ecf4, 0.7);
  fill.position.set(-4, 1, 3);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 1.6);
  rim.position.set(-1.5, 3, -5);
  scene.add(rim);
  return scene;
}

/* ---------- 화면 하나 (히어로/면접실) ---------- */
export class RobotStage {
  constructor(container, opts = {}) {
    this.el = container;
    this.opts = { lookY: -0.1, minDist: 5.3, fitWidth: 2.5, ...opts };
    this.renderer = makeRenderer(10, 10);
    container.appendChild(this.renderer.domElement);
    this.scene = makeScene(this.renderer);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);

    this.state = "";
    this.pointer = new THREE.Vector2();
    this.intro = 1;
    this.clock = new THREE.Clock();
    this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    window.addEventListener("pointermove", (e) => {
      this.pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    });
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const dist = Math.max(this.opts.minDist, this.opts.fitWidth / (2 * tan * aspect));
    this.camera.position.set(0, this.opts.lookY + 0.15, dist);
    this.camera.lookAt(0, this.opts.lookY, 0);
    this.camera.updateProjectionMatrix();
  }

  setVariant(key, animate = true) {
    if (this.key === key) return;
    this.key = key;
    if (this.robot) { this.scene.remove(this.robot.root); disposeTree(this.robot.root); }
    this.robot = buildRobot(VARIANTS[key] || VARIANTS.male);
    this.scene.add(this.robot.root);
    this.intro = animate && !this.reduced ? 0 : 1;
  }

  setState(s) { this.state = s || ""; }

  loop() {
    requestAnimationFrame(this.loop);
    if (!this.robot || document.hidden || !this.el.offsetParent) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    const r = this.robot;

    // 등장: 옆에서 돌아오며 눈이 켜짐
    if (this.intro < 1) this.intro = Math.min(1, this.intro + dt * 1.6);
    const e = 1 - Math.pow(1 - this.intro, 3);

    const still = this.reduced;
    const tx = still ? 0 : this.pointer.x * 0.32;
    const ty = still ? 0 : this.pointer.y * 0.14;
    const nod = this.state === "speaking" && !still ? Math.sin(t * 7) * 0.025 : 0;
    const tilt = this.state === "thinking" && !still ? 0.09 : 0;
    r.head.rotation.y += (tx - r.head.rotation.y) * 0.06;
    r.head.rotation.x += (ty + nod - r.head.rotation.x) * 0.08;
    r.head.rotation.z += (tilt - r.head.rotation.z) * 0.05;
    r.root.rotation.y = (1 - e) * -0.6 + (still ? 0 : r.head.rotation.y * 0.15);
    r.root.position.y = still ? 0 : Math.sin(t * 1.3) * 0.012;

    // 눈: 깜빡임 + 생각 중 맥동 + 등장 점등
    const blink = !still && (t % 5.2) > 5.05 ? 0.12 : 1;
    r.eyes.forEach((g) => (g.scale.y += (blink - g.scale.y) * 0.5));
    const pulse = this.state === "thinking" ? 0.55 + 0.45 * Math.sin(t * 5) : 1;
    r.eyeMats[0].emissiveIntensity = pulse * e;
    r.eyeMats[1].emissiveIntensity = pulse * e;
    r.glow.opacity = 0.6 * pulse * e;

    // 입 조명
    r.mouth.forEach((m, i) => {
      const target = this.state === "speaking" ? 0.65 + Math.sin(t * 14 + i * 1.7) * 0.35 : 0;
      m.material.emissiveIntensity += (Math.max(0, target) - m.material.emissiveIntensity) * 0.35;
    });

    this.renderer.render(this.scene, this.camera);
  }
}

/* ---------- 목록용 얼굴 썸네일 ---------- */
export function makeThumbs(keys, size = 160) {
  const renderer = makeRenderer(size, size, true);
  renderer.setPixelRatio(1);
  const scene = makeScene(renderer);
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  cam.position.set(0.35, 0.35, 4.4);
  cam.lookAt(0, 0.12, 0);
  const out = {};
  for (const k of keys) {
    const r = buildRobot(VARIANTS[k]);
    r.head.rotation.y = -0.18;
    scene.add(r.root);
    renderer.render(scene, cam);
    out[k] = renderer.domElement.toDataURL("image/png");
    scene.remove(r.root);
    disposeTree(r.root);
  }
  renderer.dispose();
  return out;
}
