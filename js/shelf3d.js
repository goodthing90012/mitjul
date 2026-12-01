// 밑줄서재 — 3D 책장과 책 펼치기 (three.js)
import * as THREE from 'three';

export const ROWS = [
  { key: 'reading', label: '읽는 중' },
  { key: 'done', label: '다 읽은 책' },
  { key: 'want', label: '읽을 책' },
];
const ROW_H = 2.95;
const BOARD = 0.12;
const CASE_D = 1.9;
const FLOOR_PAD = 0.45; // 처음 화면에서 책장 아래 바닥을 조금 더 보여서, 맨 아래 명찰이 아래 버튼에 가리지 않게
const FLAG_COLORS = ['#f2c94c', '#f28b82', '#81c995', '#8ab4f8', '#fdd663', '#c58af9'];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

export function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// 책 표지 색: 서로 잘 구분되는 색 목록에서 고르고, 바로 옆 책과는 겹치지 않게
export const BOOK_COLORS = ['#7a2e2a', '#2f4a6b', '#3d6b4f', '#b5813a', '#5b3a6b', '#2d6a6e', '#a0522d', '#45494f', '#b0605a', '#6b7a2f', '#8a3d5c', '#3b5f8a'];
const assignedColors = new Map();
export function colorOf(id) { return assignedColors.get(id); }
export function bookColor(seed) {
  const h = hash(seed);
  return `hsl(${h % 360}, ${32 + ((h >> 9) % 28)}%, ${28 + ((h >> 17) % 22)}%)`;
}

// 표지 사진: 한 번 받은 그림과 뽑은 색은 기억 (책장을 다시 그려도 깜빡이지 않게)
const coverCache = new Map(); // url → Promise<{ img, color } | null>
// 카카오·구글 표지 서버는 다른 사이트(앱)가 그림을 3D로 읽는 걸 막아 둬서, 막히면 이미지 중계 서버(weserv)를 거쳐 다시 받음
const viaProxy = (url) => `https://images.weserv.nl/?url=${encodeURIComponent(url.replace(/^https?:\/\//, ''))}&w=900&output=jpg&q=88`;
// 더 큰 원본 표지 주소: 카카오 썸네일은 주소 안의 fname이 원본, 구글은 크기 지정(fife), 오픈라이브러리는 -L
export function hiResCover(url) {
  try {
    if (/kakaocdn\.net\/thumb\//.test(url)) {
      const f = new URL(url).searchParams.get('fname');
      if (f) return f.replace(/^http:/, 'https:');
    }
    if (/books\.google\./.test(url) || /googleusercontent/.test(url)) return url.replace(/&zoom=\d/, '&zoom=1').replace(/&fife=[^&]*/, '') + '&fife=w800-h1200';
    if (/covers\.openlibrary\.org/.test(url)) return url.replace(/-[SM]\.jpg/, '-L.jpg');
  } catch {}
  return url;
}
function tryImg(src) {
  return new Promise((res) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { try { res({ img, color: dominantColor(img) }); } catch { res(null); } }; // 색을 못 읽게 막힌 그림이면 null
    img.onerror = () => res(null);
    img.src = src;
  });
}
function loadCover(url) {
  if (!coverCache.has(url)) {
    coverCache.set(url, (async () => {
      if (url.startsWith('data:') || url.startsWith('/')) return tryImg(url);
      const hi = hiResCover(url);
      // 큰 원본 → (안 되면) 원래 썸네일, 둘 다 중계 서버 거쳐서 → 마지막으로 직접
      return (hi !== url && (await tryImg(viaProxy(hi)))) || (await tryImg(viaProxy(url))) || (await tryImg(url));
    })());
  }
  return coverCache.get(url);
}
// 표지의 대표 색: 작게 줄여 비슷한 색끼리 묶고, 가장 많은 색(선명한 색에 가산점)
function dominantColor(img) {
  const S = 40;
  const c = document.createElement('canvas'); c.width = S; c.height = S;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, S, S);
  const d = x.getImageData(0, 0, S, S).data; // 막힌 그림이면 여기서 에러
  const bins = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i]; const g = d[i + 1]; const b = d[i + 2];
    const mx = Math.max(r, g, b); const mn = Math.min(r, g, b);
    const sat = mx ? (mx - mn) / mx : 0;
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const o = bins.get(key) || { n: 0, w: 0, r: 0, g: 0, b: 0 };
    o.n++; o.w += 1 + sat * 1.5; o.r += r; o.g += g; o.b += b;
    bins.set(key, o);
  }
  let best = null;
  for (const o of bins.values()) if (!best || o.w > best.w) best = o;
  const r = Math.round(best.r / best.n); const g = Math.round(best.g / best.n); const b = Math.round(best.b / best.n);
  return `rgb(${r}, ${g}, ${b})`;
}
function isLight(color) {
  const m = color.match(/\d+/g); if (!m || !color.startsWith('rgb')) return false;
  const [r, g, b] = m.map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b > 165;
}

function bookDims(b) {
  const h0 = hash(b.id);
  return {
    h: 2.05 + (h0 % 40) / 100,
    t: clamp(0.16 + ((b.pages || 300) / 1000) * 0.45, 0.16, 0.62),
    d: 1.45 + ((h0 >> 6) % 15) / 100,
    c: 0.035,
  };
}

function canvasTex(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16; // 기기 최대치로 자동 제한됨. 비스듬한 페이지·책등 글씨도 선명하게
  return t;
}

function fitText(ctx, text, maxW, size, weight = 600, family = 'Pretendard, sans-serif') {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${family}`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 10);
  return s + 2;
}

function wrapLines(ctx, text, maxW, maxLines) {
  const out = [];
  let line = '';
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW && line) {
      out.push(line);
      line = ch;
      if (out.length === maxLines) break;
    } else line += ch;
  }
  if (out.length < maxLines && line) out.push(line);
  return out;
}

function spineCanvas(b, dims, color) {
  const H = 1024;
  const W = Math.max(48, Math.round((H * dims.t) / dims.h));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(0, 0, W, H);
  const g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(0,0,0,.25)'); g.addColorStop(0.25, 'rgba(255,255,255,.08)');
  g.addColorStop(0.7, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.3)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.fillStyle = 'rgba(232,200,120,.85)';
  x.fillRect(0, 40, W, 6); x.fillRect(0, H - 46, W, 6);
  const light = isLight(color);
  x.save();
  x.translate(W / 2, 90);
  x.rotate(Math.PI / 2);
  x.fillStyle = light ? '#2a211b' : '#f7f1e3';
  const size = fitText(x, b.title, H - 330, Math.min(W * 0.55, 64), 700);
  x.font = `700 ${size}px Pretendard, sans-serif`;
  x.textBaseline = 'middle';
  x.fillText(b.title, 0, 0);
  x.restore();
  const author = (b.authors || [])[0] || '';
  if (author) {
    x.save();
    x.translate(W / 2, H - 200);
    x.rotate(Math.PI / 2);
    x.fillStyle = light ? 'rgba(42,33,27,.7)' : 'rgba(247,241,227,.75)';
    const s2 = fitText(x, author, 140, Math.min(W * 0.36, 34), 500);
    x.font = `500 ${s2}px Pretendard, sans-serif`;
    x.textBaseline = 'middle';
    x.fillText(author, 0, 0);
    x.restore();
  }
  return c;
}

function coverCanvas(b, dims, color) {
  const W = 512;
  const H = Math.round((W * dims.h) / dims.d);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(0, 0, W, H);
  x.fillStyle = 'rgba(255,255,255,.06)';
  x.fillRect(0, 0, 26, H);
  x.fillStyle = '#f7f1e3';
  x.font = '700 46px "Gowun Batang", serif';
  const lines = wrapLines(x, b.title, W - 110, 4);
  lines.forEach((l, i) => x.fillText(l, 60, 150 + i * 62));
  const yLine = 150 + lines.length * 62 - 18;
  x.fillStyle = '#f2c94c';
  x.fillRect(60, yLine, Math.min(W - 120, 260), 10);
  x.fillStyle = 'rgba(247,241,227,.8)';
  x.font = '500 28px Pretendard, sans-serif';
  x.fillText((b.authors || []).join(', ').slice(0, 30), 60, H - 80);
  return c;
}

function woodCanvas() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#8a5a35'; x.fillRect(0, 0, 512, 128);
  for (let i = 0; i < 60; i++) {
    x.strokeStyle = `rgba(${60 + Math.random() * 40},${30 + Math.random() * 20},10,${0.08 + Math.random() * 0.12})`;
    x.lineWidth = 1 + Math.random() * 2;
    x.beginPath();
    const y = Math.random() * 128;
    x.moveTo(0, y);
    for (let px = 0; px <= 512; px += 32) x.lineTo(px, y + Math.sin(px / 60 + i) * 3);
    x.stroke();
  }
  return c;
}

function labelCanvas(text) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 120;
  const x = c.getContext('2d');
  x.fillStyle = '#d9b56a';
  x.beginPath(); x.roundRect(4, 4, 504, 112, 18); x.fill();
  x.strokeStyle = 'rgba(80,50,10,.45)'; x.lineWidth = 4; x.stroke();
  x.fillStyle = '#3b2a12';
  x.font = '700 54px Pretendard, sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 256, 62);
  return c;
}

export class Shelf {
  constructor(container, { onBookTap, onEmptyTap, onSwipe } = {}) {
    this.onSwipe = onSwipe;
    this.container = container;
    this.onBookTap = onBookTap;
    this.onEmptyTap = onEmptyTap;
    this.groups = new Map();
    this.tweens = [];
    this.dirty = true;
    this.topFrac = 0.42; // 책을 펼쳤을 때 위쪽에서 3D가 차지하는 비율
    this.openState = null;
    this.busy = false;

    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }));
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#e8dfcf');
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);

    this.scene.add(new THREE.HemisphereLight('#fff8ec', '#8a7660', 1.6));
    const sun = new THREE.DirectionalLight('#fff3dc', 1.6);
    sun.position.set(-4, 9, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -14; sun.shadow.camera.right = 14;
    sun.shadow.camera.top = 12; sun.shadow.camera.bottom = -4;
    sun.shadow.bias = -0.002;
    this.sun = sun;
    this.scene.add(sun, sun.target);

    this.mats = {
      page: new THREE.MeshStandardMaterial({ color: '#f3ecd9', roughness: 0.95 }),
      wood: new THREE.MeshStandardMaterial({ map: canvasTex(woodCanvas()), roughness: 0.8 }),
      back: new THREE.MeshStandardMaterial({ color: '#6e4528', roughness: 0.9 }),
    };

    this.caseGroup = new THREE.Group();
    this.scene.add(this.caseGroup);

    // 펼친 책 뒤를 어둡게 하는 막
    this.dim = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshBasicMaterial({ color: '#1d1610', transparent: true, opacity: 0, depthWrite: false }),
    );
    this.dim.visible = false;
    this.scene.add(this.dim);

    this.cam = { x: 0, y: 0, dist: 10, fitDist: 10, minDist: 4, maxDist: 12, W: 7, H: 9 };
    this.raycaster = new THREE.Raycaster();
    this._bindInput();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    const loop = () => {
      requestAnimationFrame(loop);
      this._step();
    };
    loop();
  }

  /* ---------- 렌더 루프 / 트윈 ---------- */
  _step() {
    const now = performance.now();
    if (this.tweens.length) {
      this.tweens = this.tweens.filter((tw) => {
        const p = clamp((now - tw.t0) / tw.dur, 0, 1);
        tw.fn(tw.ease(p));
        if (p >= 1) { tw.res(); return false; }
        return true;
      });
      this.dirty = true;
    }
    if (this.dirty) {
      this._loadNearCovers();
      this._applyCam();
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
    }
  }
  // 옆으로 긴 책장: 보이는 폭 + 양옆 조금 미리 안에 있는 책만 표지를 불러옴
  _loadNearCovers() {
    const visH = 2 * this.cam.dist * this._tan();
    const visW = visH * this.camera.aspect;
    const reachX = visW / 2 + 2.5; const reachY = visH / 2 + ROW_H;
    for (const g of this.groups.values()) {
      const f = g.userData.loadCover;
      const p = g.userData.home?.pos;
      if (f && p && Math.abs(p.x - this.cam.x) < reachX && Math.abs(p.y - this.cam.y) < reachY) { g.userData.loadCover = null; f(); }
    }
  }
  tween(dur, fn, ease = easeInOut) {
    return new Promise((res) => this.tweens.push({ t0: performance.now(), dur, fn, ease, res }));
  }
  invalidate() { this.dirty = true; }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._fitCam(false);
    if (this.openState && !this.busy) this._placeOpenBook();
    this.dirty = true;
  }

  /* ---------- 카메라 ---------- */
  _tan() { return Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)); }
  _fitCam(reset) {
    const tan = this._tan();
    const { H } = this.cam;
    const fit = (H / 2 + 0.45 + FLOOR_PAD) / tan; // 위 여유 + 아래 받침대 + 아래 버튼 자리
    this.cam.fitDist = fit;
    // 두 손가락으로 줄이면 책장 벽 전체까지 볼 수 있게
    const wallDist = (this.cam.W / 2 + 0.6) / (tan * this.camera.aspect);
    this.cam.maxDist = Math.max(fit * 1.08, wallDist);
    this.cam.minDist = Math.min(fit, 4.2);
    if (reset) {
      this.cam.dist = fit;
      this.cam.y = H / 2 - 0.15 - FLOOR_PAD;
      this.cam.x = -9999;
    }
    this._clampCam();
  }
  _clampCam() {
    const c = this.cam;
    if (!this.openState) c.dist = clamp(c.dist, c.minDist, c.maxDist);
    const tan = this._tan();
    const visH = 2 * c.dist * tan;
    const visW = visH * this.camera.aspect;
    const bx = Math.max(0, (c.W + 0.6) / 2 - visW / 2);
    const by = Math.max(0, (c.H + 0.7 + 2 * FLOOR_PAD) / 2 - visH / 2);
    c.x = clamp(c.x, -bx, bx);
    const cy0 = c.H / 2 - 0.15 - FLOOR_PAD;
    c.y = clamp(c.y, cy0 - by, cy0 + by);
  }
  _applyCam() {
    // 햇빛(그림자)이 화면을 따라다니게: 오른쪽에 붙은 책장에도 그림자
    this.sun.position.set(this.cam.x - 4, 9, 8);
    this.sun.target.position.set(this.cam.x, this.cam.H / 2, 0);
    this.camera.position.set(this.cam.x, this.cam.y, CASE_D / 2 + this.cam.dist);
    this.camera.lookAt(this.cam.x, this.cam.y, CASE_D / 2);
    this.camera.updateMatrixWorld();
  }

  /* ---------- 입력 ---------- */
  _bindInput() {
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    const pts = new Map();
    let start = null;
    let moved = 0;
    let pinch0 = null;

    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { start = { x: e.clientX, y: e.clientY }; moved = 0; }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: this.cam.dist };
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      const cur = { x: e.clientX, y: e.clientY };
      pts.set(e.pointerId, cur);
      if (this.openState) { moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y); return; } // 펼친 상태: 밀기는 책장 넘기기로 (끝에서 판정)
      if (pts.size === 2 && pinch0) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.cam.dist = pinch0.dist * (pinch0.d / Math.max(d, 1));
        moved += 20;
      } else if (pts.size === 1) {
        const dx = cur.x - prev.x;
        const dy = cur.y - prev.y;
        moved += Math.abs(dx) + Math.abs(dy);
        const k = (2 * this.cam.dist * this._tan()) / el.clientHeight;
        this.cam.x -= dx * k;
        this.cam.y += dy * k;
      }
      this._clampCam();
      this.dirty = true;
    });
    const end = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch0 = null;
      if (pts.size === 0 && start && moved < 8) this._tap(e.clientX, e.clientY);
      else if (pts.size === 0 && start && this.openState && !this.busy) {
        // 옆으로 민 거리가 충분하고 세로보다 가로가 크면 넘기기 (왼쪽으로 밀면 다음 장)
        const dx = e.clientX - start.x; const dy = e.clientY - start.y;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) this.onSwipe?.(dx < 0 ? 1 : -1);
      }
      if (pts.size === 0) start = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); start = null; });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.openState) return;
      this.cam.dist *= Math.exp(e.deltaY * 0.0012);
      this._clampCam();
      this.dirty = true;
    }, { passive: false });
  }

  _tap(cx, cy) {
    if (this.busy) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    // 멀리서 벽 전체를 보는 중이면: 톡 한 책장으로 날아가 확대 (책은 그다음에 고름)
    if (!this.openState && this.caseCenters?.length > 1 && this.cam.dist > this.cam.fitDist * 1.3) {
      const hitP = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -CASE_D / 2), hitP)) {
        const target = this.caseCenters.reduce((a, b) => (Math.abs(b - hitP.x) < Math.abs(a - hitP.x) ? b : a));
        const from = { ...this.cam }; const toDist = this.cam.fitDist; const toY = this.cam.H / 2 - 0.15 - FLOOR_PAD;
        this.busy = true;
        this.tween(600, (p) => {
          this.cam.dist = from.dist + (toDist - from.dist) * p;
          this.cam.x = from.x + (target - from.x) * p;
          this.cam.y = from.y + (toY - from.y) * p;
          this._clampCam();
        }).then(() => { this.busy = false; });
        return;
      }
    }
    const targets = this.openState ? [this.openState.g] : [...this.groups.values()];
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    let o = hit?.object;
    while (o && !o.userData.bookId) o = o.parent;
    if (o) this.onBookTap?.(o.userData.bookId);
    else this.onEmptyTap?.();
  }

  /* ---------- 책장 만들기 ---------- */
  _disposeGroup(g) {
    g.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of ms) {
        if (Object.values(this.mats).includes(m)) continue;
        m.map?.dispose();
        m.dispose();
      }
    });
  }

  setBooks(books) {
    this._books = books;
    for (const g of this.groups.values()) { this.scene.remove(g); this._disposeGroup(g); }
    this.groups.clear();
    this._disposeGroup(this.caseGroup);
    this.caseGroup.clear();

    const gap = 0.03;
    const rows = ROWS.map((r) => ({ ...r, books: books.filter((b) => (b.status || 'reading') === r.key) }));
    const [rRead, rDone, rWant] = rows;
    // 칸마다 '표지 보이게'(책장 정리에서). 자리가 모자라면(5권 이상) 책등으로
    const fo = (r) => !!this.faceOut?.[r.key] && r.books.length > 0 && r.books.length <= 4;
    const wOf = (dims, f) => (f ? dims.d + 0.12 : dims.t) + gap;
    const rowWidth = (r) => r.books.reduce((sum, b) => sum + wOf(bookDims(b), fo(r)), 0);
    // 책장 하나의 폭: 읽는 중·읽을 책이 들어가는 만큼 (최소 6.5)
    const CW = Math.max(6.5, rowWidth(rRead) + 1.4, rowWidth(rWant) + 1.4);
    const cap = CW - 0.9;

    // 다 읽은 책: 최근에 다 읽은 책부터. 첫 책장의 가운데 칸을 채우고, 넘치면 오른쪽에 책장을 붙여 세 칸 모두 다 읽은 책으로
    // 해가 바뀌면 새 칸에서 시작하고 그 칸에 '2025년 · 12권' 명찰
    const yearOf = (b) => new Date(b.finish || b.createdAt || Date.now()).getFullYear();
    const foDone = fo(rDone);
    const doneSorted = [...rDone.books].sort((a, b) => (b.finish || 0) - (a.finish || 0));
    const perYear = {};
    for (const b of doneSorted) perYear[yearOf(b)] = (perYear[yearOf(b)] || 0) + 1;
    const doneRows = [];
    let cur = { items: [], year: null, start: true }; let used = 0;
    for (const b of doneSorted) {
      const dims = bookDims(b); const y = yearOf(b); const w = wOf(dims, foDone);
      if (cur.items.length && (y !== cur.year || used + w > cap)) { doneRows.push(cur); cur = { items: [], year: null, start: false }; used = 0; }
      if (!cur.items.length) { cur.year = y; cur.start = !doneRows.length || doneRows[doneRows.length - 1].year !== y; }
      cur.items.push({ b, dims }); used += w;
    }
    doneRows.push(cur);
    const extra = doneRows.slice(1);
    const NC = 1 + Math.ceil(extra.length / 3);
    const SP = 0.55; // 책장 사이 틈
    const W = NC * CW + (NC - 1) * SP;
    const H = ROWS.length * ROW_H + BOARD;
    const caseX = (k) => -W / 2 + CW / 2 + k * (CW + SP);
    this.caseCenters = Array.from({ length: NC }, (_, k) => caseX(k));
    this.caseW = CW;
    const firstSetup = !this._didFit;
    this._didFit = true;
    this.cam.W = W; this.cam.H = H;

    // 책장 틀 (책장마다)
    const add = (geo, mat, x, y, z, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      m.castShadow = shadow;
      this.caseGroup.add(m);
      return m;
    };
    const PL = 0.32;
    for (let k = 0; k < NC; k++) {
      const cx = caseX(k);
      add(new THREE.BoxGeometry(CW, H, 0.06), this.mats.back, cx, H / 2, -CASE_D / 2, false);
      add(new THREE.BoxGeometry(BOARD * 1.6, H + BOARD, CASE_D), this.mats.wood, cx - CW / 2 - BOARD * 0.8, H / 2, 0);
      add(new THREE.BoxGeometry(BOARD * 1.6, H + BOARD, CASE_D), this.mats.wood, cx + CW / 2 + BOARD * 0.8, H / 2, 0);
      for (let i = 0; i <= ROWS.length; i++) add(new THREE.BoxGeometry(CW, BOARD, CASE_D), this.mats.wood, cx, i * ROW_H + BOARD / 2, 0);
      // 받침대 (맨 아래 명찰이 바닥에 묻히지 않게 책장을 살짝 띄움)
      add(new THREE.BoxGeometry(CW + BOARD * 3.2, PL, CASE_D - 0.08), this.mats.wood, cx, -PL / 2, -0.04);
    }
    // 바닥
    const floor = add(new THREE.PlaneGeometry(Math.max(60, W + 40), 30), new THREE.MeshStandardMaterial({ color: '#cbb89a', roughness: 1 }), 0, -PL, 6, false);
    floor.rotation.x = -Math.PI / 2;

    const plate = (text, cx, base) => {
      const label = new THREE.Mesh(
        new THREE.PlaneGeometry(1.25, 0.3),
        new THREE.MeshStandardMaterial({ map: canvasTex(labelCanvas(text)), roughness: 0.5, metalness: 0.2 }),
      );
      label.position.set(cx - CW / 2 + 0.85, base - BOARD / 2, CASE_D / 2 + 0.012);
      this.caseGroup.add(label);
    };
    // 칸 하나 채우기
    const fill = (list, faceOut, cx, base) => {
      let x = cx - CW / 2 + 0.45;
      let prevIdx = -1; let prev2Idx = -1;
      list.forEach(({ b, dims }) => {
        let idx = hash(b.id) % BOOK_COLORS.length;
        while (idx === prevIdx || idx === prev2Idx) idx = (idx + 1) % BOOK_COLORS.length;
        prev2Idx = prevIdx; prevIdx = idx;
        assignedColors.set(b.id, BOOK_COLORS[idx]);
        const g = this._buildBook(b, dims, BOOK_COLORS[idx]);
        if (faceOut) {
          // 앞표지(+x 면)가 정면을 보게 돌리고, 뒤로 살짝 기대게
          g.rotation.set(0, -Math.PI / 2, 0);
          g.rotateZ(-0.07);
          g.position.set(x + 0.06 + dims.d / 2, base + dims.h / 2 + 0.03, CASE_D / 2 - dims.t / 2 - 0.45);
          x += dims.d + 0.12 + gap;
        } else {
          g.position.set(x + dims.t / 2, base + dims.h / 2 + 0.002, CASE_D / 2 - dims.d / 2 - 0.06);
          x += dims.t + gap;
        }
        g.userData.home = { pos: g.position.clone(), quat: g.quaternion.clone() };
        this.scene.add(g);
        this.groups.set(b.id, g);
      });
    };
    const baseOf = (r) => (ROWS.length - 1 - r) * ROW_H + BOARD; // r: 0 = 맨 위 칸
    // 첫 책장: 읽는 중 / 다 읽은 책(최근) / 읽을 책
    const c0 = caseX(0);
    plate(`읽는 중 · ${rRead.books.length}`, c0, baseOf(0));
    fill(rRead.books.map((b) => ({ b, dims: bookDims(b) })), fo(rRead), c0, baseOf(0));
    plate(`다 읽은 책 · ${rDone.books.length}`, c0, baseOf(1));
    fill(doneRows[0].items, foDone, c0, baseOf(1));
    plate(`읽을 책 · ${rWant.books.length}`, c0, baseOf(2));
    fill(rWant.books.map((b) => ({ b, dims: bookDims(b) })), fo(rWant), c0, baseOf(2));
    // 오른쪽에 붙는 책장들: 세 칸 모두 다 읽은 책 (해가 바뀌는 칸에 연도 명찰)
    extra.forEach((row, i) => {
      const k = 1 + Math.floor(i / 3); const r = i % 3;
      if (row.start) plate(`${row.year}년 · ${perYear[row.year]}권`, caseX(k), baseOf(r));
      fill(row.items, false, caseX(k), baseOf(r));
    });

    this._fitCam(firstSetup);
    this.dirty = true;
  }

  _buildBook(b, dims, color) {
    const { h, t, d, c } = dims;
    const coverMat = new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
    // 책등·앞표지 그림은 화면 근처에 왔을 때 만듦 (그 전엔 책 색만). 책이 수백 권이어도 처음 열 때 가볍게
    const spineMat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const outerMat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const innerMat = new THREE.MeshStandardMaterial({ color: '#efe6d0', roughness: 0.95 });
    const rightMat = new THREE.MeshStandardMaterial({ color: '#f6f0e0', roughness: 0.95 });

    const g = new THREE.Group();
    g.userData = { bookId: b.id, dims, mats: { innerMat, rightMat } };
    const mesh = (geo, mat, x, y, z, parent = g) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // 속지 덩어리 (+x 면이 펼쳤을 때 오른쪽 페이지)
    const bodyD = d - 0.04;
    mesh(new THREE.BoxGeometry(t - 2 * c, h - 0.06, bodyD),
      [rightMat, this.mats.page, this.mats.page, this.mats.page, this.mats.page, this.mats.page],
      0, 0, -0.02);
    // 뒤표지
    mesh(new THREE.BoxGeometry(c, h, d), coverMat, -t / 2 + c / 2, 0, 0);
    // 책등
    mesh(new THREE.BoxGeometry(t - 2 * c, h, c), [coverMat, coverMat, coverMat, coverMat, spineMat, coverMat], 0, 0, d / 2 - c / 2);
    // 앞표지 (책등 바깥 모서리에 경첩)
    const pivot = new THREE.Group();
    pivot.position.set(t / 2, 0, d / 2);
    g.add(pivot);
    mesh(new THREE.BoxGeometry(c, h, d), [outerMat, innerMat, coverMat, coverMat, coverMat, coverMat], -c / 2, 0, -d / 2, pivot);
    g.userData.pivot = pivot;

    // 글귀 플래그 (쪽 위치에 맞춰 위로 튀어나온 포스트잇)
    const pages = b.pages || Math.max(100, ...(b.quotePages || [0])) * 1.1;
    (b.quotePages || []).slice(0, 14).forEach((p, i) => {
      const ratio = clamp(p / pages, 0.02, 0.98);
      const fx = -t / 2 + c + ratio * (t - 2 * c);
      const m = mesh(new THREE.BoxGeometry(0.03, 0.3, 0.22),
        new THREE.MeshStandardMaterial({ color: FLAG_COLORS[i % FLAG_COLORS.length], roughness: 0.8 }),
        fx, h / 2 + 0.02, d / 2 - 0.16 - (i % 3) * 0.1);
      m.rotation.x = ((hash(b.id + i) % 9) - 4) * 0.02;
    });

    // 표지 사진: 앞표지에 붙이고, 책등·표지 색은 사진의 대표 색으로 (사진을 못 읽으면 기본 색 그대로)
    // 화면 근처에 왔을 때 불러옴 (책이 많아도 처음 열 때 무겁지 않게) — _loadNearCovers 참고
    g.userData.loadCover = () => {
      spineMat.map = canvasTex(spineCanvas(b, dims, color)); spineMat.color.set('#ffffff'); spineMat.needsUpdate = true;
      outerMat.map = canvasTex(coverCanvas(b, dims, color)); outerMat.color.set('#ffffff'); outerMat.needsUpdate = true;
      this.dirty = true;
      if (!b.cover) return;
      loadCover(b.cover).then((cv) => {
        if (!cv || !g.parent) return;
        const tex = new THREE.Texture(cv.img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy()); // 비스듬히 봐도 선명하게
        tex.needsUpdate = true;
        outerMat.map?.dispose();
        outerMat.map = tex;
        outerMat.needsUpdate = true;
        coverMat.color.set(cv.color);
        spineMat.map?.dispose();
        spineMat.map = canvasTex(spineCanvas(b, dims, cv.color));
        spineMat.needsUpdate = true;
        assignedColors.set(b.id, cv.color);
        this.dirty = true;
      });
    };
    return g;
  }

  /* ---------- 책 꺼내서 펼치기 ---------- */
  _openTarget(g) {
    const { h, d } = g.userData.dims;
    const tan = this._tan();
    const aspect = this.camera.aspect;
    const top = this.topFrac;
    const D = Math.max((h * 1.32) / (2 * top * tan), (2 * d * 1.18) / (2 * tan * aspect));
    const camPos = new THREE.Vector3(this.cam.x, this.cam.y, CASE_D / 2 + this.cam.dist);
    const ndcY = 1 - top * 1.06;
    const pos = new THREE.Vector3(camPos.x + d / 2, camPos.y + ndcY * D * tan, camPos.z - D);
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.PI / 2, 0));
    return { pos, quat, D };
  }

  _placeOpenBook() {
    const { g } = this.openState;
    const { pos, quat } = this._openTarget(g);
    g.position.copy(pos);
    g.quaternion.copy(quat);
    this.dim.position.set(this.cam.x, this.cam.y, pos.z - 1.2);
    this.dirty = true;
  }

  setPageCanvases(left, right) {
    if (!this.openState) return;
    const { innerMat, rightMat } = this.openState.g.userData.mats;
    for (const [mat, cv] of [[innerMat, left], [rightMat, right]]) {
      if (!cv) continue;
      mat.map?.dispose();
      mat.map = canvasTex(cv);
      mat.color.set('#ffffff'); // 페이지 그림 색을 그대로 (베이지로 물들면 글씨가 흐려 보임)
      mat.color.set('#ffffff');
      mat.needsUpdate = true;
    }
    this.dirty = true;
  }
  // 책장 한 장 넘기기: 책등에 경첩을 단 얇은 종이 한 장이 빳빳하게 돌아감
  // dir 1 = 다음(오른쪽 → 왼쪽), -1 = 이전. left/right = 넘긴 뒤 보일 두 페이지 그림
  async turnPage(dir, left, right) {
    if (!this.openState || this.busy) return;
    this.busy = true;
    const { g } = this.openState;
    const { h, t, d, c } = g.userData.dims;
    const { innerMat, rightMat } = g.userData.mats;
    const bodyD = d - 0.04;
    const leafFront = new THREE.MeshStandardMaterial({ roughness: 0.95 }); // +x 면 (오른쪽에 놓였을 때 보이는 면)
    const leafBack = new THREE.MeshStandardMaterial({ roughness: 0.95 });  // -x 면 (왼쪽에 놓였을 때 보이는 면)
    const setMap = (mat, cv) => { mat.map?.dispose(); mat.map = canvasTex(cv); mat.color.set('#ffffff'); mat.needsUpdate = true; };
    const ANG = -Math.PI * 0.985;
    if (dir > 0) {
      leafFront.map = rightMat.map; leafFront.color.set('#ffffff'); // 지금 오른쪽 페이지가 넘어감
      rightMat.map = null; setMap(rightMat, right);                  // 그 밑에서 새 오른쪽이 드러남
      setMap(leafBack, left);                                       // 넘어간 종이 뒷면 = 새 왼쪽
    } else {
      leafBack.map = innerMat.map; leafBack.color.set('#ffffff');    // 지금 왼쪽 페이지가 되돌아옴
      innerMat.map = null; setMap(innerMat, left);
      setMap(leafFront, right);
    }
    const under = canvasTex(dir > 0 ? left : right); // 밑장에 쓸 그림은 미리 그래픽 칩에 올려 둠 (바꾸는 순간 멈칫 방지)
    this.renderer.initTexture?.(under);
    const swapUnder = () => { const m = dir > 0 ? innerMat : rightMat; m.map?.dispose(); m.map = under; m.color.set('#ffffff'); m.needsUpdate = true; };
    // 종이 축 = 앞표지 경첩과 같은 자리. 표지 안쪽 면과 오른쪽 페이지 면이 이 축에서 같은 평면(x = -c)이라,
    // 넘어가는 동안 종이를 그 평면의 '페이지 쪽'에서 '표지 쪽'으로 살짝 옮기면 정확히 왼쪽 페이지 위에 내려앉음
    const hinge = new THREE.Group();
    hinge.position.set(t / 2, 0, d / 2);
    const LZ = d - 0.04; // 페이지 길이 (경첩 쪽 0.04 띄움)
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.002, h - 0.07, LZ),
      [leafFront, leafBack, this.mats.page, this.mats.page, this.mats.page, this.mats.page]);
    leaf.position.set(-c + 0.003, 0, -0.04 - LZ / 2);
    leaf.castShadow = true;
    hinge.add(leaf);
    g.add(hinge);
    const a0 = dir > 0 ? 0 : ANG; const a1 = dir > 0 ? ANG : 0;
    const x0 = dir > 0 ? -c + 0.003 : -c - 0.003; const x1 = dir > 0 ? -c - 0.003 : -c + 0.003;
    hinge.rotation.y = a0;
    leaf.position.x = x0;
    // 각도는 부드러운 곡선, 중간에 살짝 들림. 밑장은 종이가 완전히 덮은 뒤에 바꿈 (안 보임)
    await this.tween(560, (p) => {
      hinge.rotation.y = a0 + (a1 - a0) * p;
      leaf.position.x = x0 + (x1 - x0) * p + Math.sin(p * Math.PI) * 0.05;
    }, (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2));
    swapUnder();
    g.remove(hinge);
    leaf.geometry.dispose();
    for (const m of [leafFront, leafBack]) { m.map?.dispose(); m.dispose(); }
    this.dirty = true;
    this.busy = false;
  }


  async openBook(id, left, right) {
    if (this.busy) return;
    if (this.openState) {
      if (this.openState.id === id) return;
      await this.closeBook();
    }
    const g = this.groups.get(id);
    if (!g) return;
    this.busy = true;
    this.openState = { id, g };
    this.setPageCanvases(left, right);

    // 카메라가 너무 가까우면 책을 띄울 공간이 생기도록 살짝 뒤로
    const need = this._openTarget(g).D + 2.2;
    if (this.cam.dist < need) {
      const a = this.cam.dist;
      await this.tween(320, (p) => { this.cam.dist = a + (need - a) * p; });
    }

    const home = g.userData.home;
    const out = home.pos.clone().add(new THREE.Vector3(0, 0.05, g.userData.dims.d * 0.75));
    const { pos, quat } = this._openTarget(g);
    this.dim.visible = true;
    this.dim.position.set(this.cam.x, this.cam.y, pos.z - 1.2);

    await this.tween(260, (p) => g.position.lerpVectors(home.pos, out, p), easeOut);
    await this.tween(620, (p) => {
      g.position.lerpVectors(out, pos, p);
      g.quaternion.slerpQuaternions(home.quat, quat, p);
      this.dim.material.opacity = 0.55 * p;
    });
    const pivot = g.userData.pivot;
    await this.tween(650, (p) => { pivot.rotation.y = -Math.PI * 0.985 * p; });
    this.busy = false;
  }

  async closeBook() {
    if (!this.openState || this.busy) return;
    this.busy = true;
    const { g } = this.openState;
    const home = g.userData.home;
    const pivot = g.userData.pivot;
    const from = g.position.clone();
    const fromQ = g.quaternion.clone();
    const out = home.pos.clone().add(new THREE.Vector3(0, 0.05, g.userData.dims.d * 0.75));
    await this.tween(420, (p) => { pivot.rotation.y = -Math.PI * 0.985 * (1 - p); });
    await this.tween(520, (p) => {
      g.position.lerpVectors(from, out, p);
      g.quaternion.slerpQuaternions(fromQ, home.quat, p);
      this.dim.material.opacity = 0.55 * (1 - p);
    });
    await this.tween(220, (p) => g.position.lerpVectors(out, home.pos, p), easeOut);
    this.dim.visible = false;
    const { innerMat, rightMat } = g.userData.mats;
    for (const m of [innerMat, rightMat]) { m.map?.dispose(); m.map = null; m.color.set('#f3ecd9'); m.needsUpdate = true; }
    this.openState = null;
    this.busy = false;
    this.dirty = true;
  }

  // 특정 책이 보이도록 카메라 이동
  focusBook(id) {
    const g = this.groups.get(id);
    if (!g) return;
    this.cam.x = g.position.x;
    this.cam.y = g.position.y;
    this._clampCam();
    this.dirty = true;
  }
}
