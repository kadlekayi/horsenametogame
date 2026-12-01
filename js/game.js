'use strict';
(function () {

// ============================== math ==============================
function m4mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
function m4persp(fovy, asp, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([
    f / asp, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ]);
}
function m4lookAt(eye, center, up) {
  let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1
  ]);
}
// T * Ry * Rx * Rz * S
function m4trs(tx, ty, tz, rx, ry, rz, sx, sy, sz) {
  const cx = Math.cos(rx), s1 = Math.sin(rx);
  const cy = Math.cos(ry), s2 = Math.sin(ry);
  const cz = Math.cos(rz), s3 = Math.sin(rz);
  const R00 = cy * cz + s2 * s1 * s3, R01 = -cy * s3 + s2 * s1 * cz, R02 = s2 * cx;
  const R10 = cx * s3,                 R11 = cx * cz,               R12 = -s1;
  const R20 = -s2 * cz + cy * s1 * s3, R21 = s2 * s3 + cy * s1 * cz, R22 = cy * cx;
  const m = new Float32Array(16);
  m[0] = R00 * sx; m[1] = R10 * sx; m[2] = R20 * sx;
  m[4] = R01 * sy; m[5] = R11 * sy; m[6] = R21 * sy;
  m[8] = R02 * sz; m[9] = R12 * sz; m[10] = R22 * sz;
  m[12] = tx; m[13] = ty; m[14] = tz; m[15] = 1;
  return m;
}
function hash1(n) {
  n = Math.imul(n ^ (n >>> 16), 2246822507);
  n = Math.imul(n ^ (n >>> 13), 3266489909);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}

// ============================== state ==============================
const G = {
  state: 'title',           // title | playing | paused | over
  time: 0,
  horse: { x: 0, y: 0, z: 0, vx: 0, vy: 0, jumpY: 0, grounded: true, phase: 0 },
  cam: { x: 0, y: 5, z: 10 },
  speed: 10, elapsed: 0,
  score: 0, dist: 0, carrotsGot: 0, hearts: 3, high: 0,
  inv: 0, flash: 0, maxJump: 0,
  obstacles: [], carrots: [], nextSpawn: -70,
  muted: false
};
try { G.high = parseInt(window.localStorage.getItem('gallopHigh') || '0', 10) || 0; } catch (e) { G.high = 0; }

// ============================== audio ==============================
const AudioSys = {
  ctx: null, master: null,
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = G.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
    } catch (e) { this.ctx = null; }
  },
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
  setMuted(m) { if (this.master) this.master.gain.value = m ? 0 : 0.5; },
  blip(freq, dur, type, vol, slide, at) {
    if (!this.ctx || G.muted) return;
    const t = this.ctx.currentTime + (at || 0);
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
    g.gain.setValueAtTime(vol || 0.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  },
  thud()  { this.blip(95, 0.09, 'sine', 0.35, 45); },
  jump()  { this.blip(280, 0.28, 'sine', 0.18, 720); },
  crash() { this.blip(170, 0.45, 'sawtooth', 0.25, 40); },
  carrot(){ this.blip(660, 0.09, 'square', 0.10); this.blip(990, 0.14, 'square', 0.10, null, 0.08); }
};

// ============================== gl setup ==============================
const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl', { antialias: true }) || canvas.getContext('experimental-webgl');
const elHud = document.getElementById('hud');
const elMsg = document.getElementById('msg');
const elFlash = document.getElementById('flash');

if (!gl) {
  elMsg.textContent = 'WebGL is not supported in this browser.';
  throw new Error('WebGL unavailable');
}

const VS = `
attribute vec3 aPos; attribute vec3 aNrm; attribute vec3 aCol;
uniform mat4 uProj; uniform mat4 uView; uniform mat4 uModel;
varying vec3 vCol; varying vec3 vN; varying float vDist;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vec4 vp = uView * wp;
  gl_Position = uProj * vp;
  vN = mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNrm;
  vCol = aCol;
  vDist = -vp.z;
}`;
const FS = `
precision mediump float;
varying vec3 vCol; varying vec3 vN; varying float vDist;
uniform vec3 uLightDir; uniform vec3 uFogColor; uniform float uFogDensity; uniform float uAlpha;
void main() {
  float d = max(dot(normalize(vN), -uLightDir), 0.0);
  vec3 col = vCol * (0.45 + 0.65 * d);
  float f = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
  col = mix(col, uFogColor, clamp(f, 0.0, 1.0));
  gl_FragColor = vec4(col, uAlpha);
}`;

function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
  return s;
}
const prog = gl.createProgram();
gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
gl.linkProgram(prog);
if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) console.error(gl.getProgramInfoLog(prog));
gl.useProgram(prog);

const aPos = gl.getAttribLocation(prog, 'aPos');
const aNrm = gl.getAttribLocation(prog, 'aNrm');
const aCol = gl.getAttribLocation(prog, 'aCol');
const uProj = gl.getUniformLocation(prog, 'uProj');
const uView = gl.getUniformLocation(prog, 'uView');
const uModel = gl.getUniformLocation(prog, 'uModel');
const uLightDir = gl.getUniformLocation(prog, 'uLightDir');
const uFogColor = gl.getUniformLocation(prog, 'uFogColor');
const uFogDensity = gl.getUniformLocation(prog, 'uFogDensity');
const uAlpha = gl.getUniformLocation(prog, 'uAlpha');

gl.enable(gl.DEPTH_TEST);
gl.disable(gl.CULL_FACE);

const SKY = [0.53, 0.74, 0.95];

// ============================== meshes ==============================
const FACES = [
  { n: [1, 0, 0],  c: [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5]] },
  { n: [-1, 0, 0], c: [[-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5]] },
  { n: [0, 1, 0],  c: [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5]] },
  { n: [0, -1, 0], c: [[-0.5, -0.5, 0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5]] },
  { n: [0, 0, 1],  c: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
  { n: [0, 0, -1], c: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] }
];

function appendBox(arr, cx, cy, cz, sx, sy, sz, col, ry) {
  const co = Math.cos(ry || 0), si = Math.sin(ry || 0);
  for (let f = 0; f < 6; f++) {
    const face = FACES[f];
    const sh = face.n[1] > 0 ? 1.0 : face.n[1] < 0 ? 0.5 : (face.n[0] !== 0 ? 0.82 : 0.9);
    const r = col[0] * sh, g = col[1] * sh, b = col[2] * sh;
    const q = [face.c[0], face.c[1], face.c[2], face.c[0], face.c[2], face.c[3]];
    for (let i = 0; i < 6; i++) {
      const p = q[i];
      const x = p[0] * sx, y = p[1] * sy, z = p[2] * sz;
      arr.push(x * co + z * si + cx, y + cy, -x * si + z * co + cz);
      arr.push(face.n[0] * co + face.n[2] * si, face.n[1], -face.n[0] * si + face.n[2] * co);
      arr.push(r, g, b);
    }
  }
}
function makeMesh(arr) {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
  return { buf: buf, count: arr.length / 9 };
}
const cubeArr = [];
appendBox(cubeArr, 0, 0, 0, 1, 1, 1, [1, 1, 1], 0);
const cubeMesh = makeMesh(cubeArr);

const shadowArr = [];
(function () {
  const q = [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5]];
  for (let i = 0; i < 6; i++) { shadowArr.push(q[i][0], q[i][1], q[i][2], 0, 1, 0, 0, 0, 0); }
})();
const shadowMesh = makeMesh(shadowArr);

function drawMesh(mesh, model, alpha) {
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
  gl.enableVertexAttribArray(aPos);
  gl.enableVertexAttribArray(aNrm);
  gl.enableVertexAttribArray(aCol);
  gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 36, 0);
  gl.vertexAttribPointer(aNrm, 3, gl.FLOAT, false, 36, 12);
  gl.vertexAttribPointer(aCol, 3, gl.FLOAT, false, 36, 24);
  gl.uniformMatrix4fv(uModel, false, model);
  gl.uniform1f(uAlpha, alpha == null ? 1 : alpha);
  gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
}
// The shared cube mesh is white; drawBox tints it per call via a constant color attribute.
function drawBox(model, col, alpha) {
  gl.bindBuffer(gl.ARRAY_BUFFER, cubeMesh.buf);
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 36, 0);
  gl.disableVertexAttribArray(aNrm);
  gl.vertexAttribPointer(aNrm, 3, gl.FLOAT, true, 36, 12);
  gl.enableVertexAttribArray(aCol);
  gl.vertexAttribPointer(aCol, 3, gl.FLOAT, true, 36, 24);
  gl.vertexAttrib3f(aCol, col[0], col[1], col[2]);
  gl.uniformMatrix4fv(uModel, false, model);
  gl.uniform1f(uAlpha, alpha == null ? 1 : alpha);
  gl.drawArrays(gl.TRIANGLES, 0, cubeMesh.count);
}

// ============================== terrain ==============================
function hgt(x, z) {
  return 0.75 * Math.sin(x * 0.045) * Math.cos(z * 0.02)
       + 0.38 * Math.sin(x * 0.11 + 2.0) * Math.sin(z * 0.07 + 1.0)
       + 0.16 * Math.sin(x * 0.23 + 0.7) * Math.sin(z * 0.19 + 3.1);
}
function nrmAt(x, z) {
  const e = 0.6;
  const hx = (hgt(x + e, z) - hgt(x - e, z)) / (2 * e);
  const hz = (hgt(x, z + e) - hgt(x, z - e)) / (2 * e);
  const il = 1 / Math.hypot(hx, 1, hz);
  return [-hx * il, il, -hz * il];
}
function grassCol(x, z) {
  const n = hash1(Math.floor(x * 2.7) + Math.floor(z * 2.7) * 1013 + 77);
  let r = 0.28 + n * 0.10, g = 0.48 + n * 0.13, b = 0.19 + n * 0.06;
  const ax = Math.abs(x);
  if (ax < 4.4) {
    const t = Math.max(0, 1 - (ax - 2.2) / 2.2);
    const k = t * t * (3 - 2 * t);
    r = r * (1 - k) + 0.50 * k;
    g = g * (1 - k) + 0.37 * k;
    b = b * (1 - k) + 0.23 * k;
  }
  return [r, g, b];
}

const CHUNK_L = 80, CHUNK_NX = 30, CHUNK_NZ = 20, CHUNK_X = 30;
const chunks = new Map();

function buildChunk(k) {
  const arr = [];
  const z0 = k * CHUNK_L, z1 = z0 + CHUNK_L;
  const dx = (2 * CHUNK_X) / CHUNK_NX, dz = CHUNK_L / CHUNK_NZ;
  for (let j = 0; j < CHUNK_NZ; j++) {
    for (let i = 0; i < CHUNK_NX; i++) {
      const x0 = -CHUNK_X + i * dx, x1 = x0 + dx;
      const zA = z0 + j * dz, zB = zA + dz;
      const cell = [[x0, zA], [x1, zA], [x1, zB], [x0, zA], [x1, zB], [x0, zB]];
      for (let v = 0; v < 6; v++) {
        const x = cell[v][0], z = cell[v][1];
        const n = nrmAt(x, z);
        const c = grassCol(x, z);
        arr.push(x, hgt(x, z), z, n[0], n[1], n[2], c[0], c[1], c[2]);
      }
    }
  }
  for (let i = 0; i < 7; i++) {
    const rx = hash1(k * 1000 + i * 17 + 3), rz = hash1(k * 1000 + i * 17 + 11);
    const tx = (rx < 0.5 ? -1 : 1) * (6.5 + hash1(k * 77 + i * 5 + 1) * 22);
    const tz = z0 + rz * CHUNK_L;
    const s = 0.8 + hash1(k * 31 + i * 13 + 7) * 0.9;
    const gy = hgt(tx, tz);
    const yaw = rx * 6.283;
    const trunk = [0.36, 0.23, 0.13];
    const leaf = [0.14 + rx * 0.07, 0.40 + rx * 0.12, 0.15];
    appendBox(arr, tx, gy + 1.1 * s, tz, 0.42 * s, 2.2 * s, 0.42 * s, trunk, yaw);
    appendBox(arr, tx, gy + 2.4 * s, tz, 2.1 * s, 1.5 * s, 2.1 * s, leaf, yaw);
    appendBox(arr, tx, gy + 3.5 * s, tz, 1.35 * s, 1.2 * s, 1.35 * s, leaf, yaw);
  }
  return arr;
}
function updateChunks() {
  const hz = G.horse.z;
  const kMin = Math.floor((hz - 320) / CHUNK_L);
  const kMax = Math.floor((hz + 40) / CHUNK_L);
  for (const k of Array.from(chunks.keys())) {
    if (k < kMin || k > kMax) { gl.deleteBuffer(chunks.get(k).buf); chunks.delete(k); }
  }
  for (let k = kMin; k <= kMax; k++) {
    if (!chunks.has(k)) chunks.set(k, { mesh: makeMesh(buildChunk(k)) });
  }
}

// ============================== clouds ==============================
const clouds = [];
for (let i = 0; i < 10; i++) {
  clouds.push({
    x: (Math.random() * 2 - 1) * 70,
    y: 17 + Math.random() * 10,
    z: -Math.random() * 320,
    s: 1.5 + Math.random() * 2.2
  });
}
function updateClouds(dt) {
  const hz = G.horse.z;
  for (const c of clouds) {
    c.x += dt * 1.2;
    if (c.z > hz + 40) c.z -= 340;
    if (c.z < hz - 320) c.z += 340;
    if (c.x > 75) c.x = -75;
  }
}

// ============================== obstacles ==============================
function spawnObstacle(z) {
  const r = Math.random();
  if (r < 0.42) {
    const x = (Math.random() * 2 - 1) * 11;
    G.obstacles.push({ type: 'fence', x: x, z: z, gy: hgt(x, z), hw: 1.0, ht: 1.15 });
  } else if (r < 0.80) {
    const x = (Math.random() * 2 - 1) * 12;
    const s = 0.7 + Math.random() * 0.6;
    G.obstacles.push({ type: 'rock', x: x, z: z, gy: hgt(x, z), s: s, ry: Math.random() * 3, hw: s * 0.6, ht: s * 0.85 });
  } else {
    const x0 = (Math.random() * 2 - 1) * 10;
    for (let i = 0; i < 5; i++) {
      const cz = z - i * 3;
      const cx = x0 + Math.sin(i * 1.2) * 2;
      G.carrots.push({ x: cx, z: cz, y: hgt(cx, cz) + 1.0, taken: false, ph: Math.random() * 6.28 });
    }
  }
}

// ============================== game flow ==============================
function startGame() {
  G.state = 'playing';
  G.horse = { x: 0, y: hgt(0, 0), z: 0, vx: 0, vy: 0, jumpY: 0, grounded: true, phase: 0 };
  G.cam = { x: 0, y: G.horse.y + 4.3, z: 9 };
  G.speed = 10; G.elapsed = 0;
  G.score = 0; G.dist = 0; G.carrotsGot = 0; G.hearts = 3;
  G.inv = 0; G.flash = 0; G.maxJump = 0;
  G.obstacles = []; G.carrots = []; G.nextSpawn = -70;
  for (const k of Array.from(chunks.keys())) { gl.deleteBuffer(chunks.get(k).buf); chunks.delete(k); }
  updateChunks();
}
function gameOver() {
  G.state = 'over';
  if (G.score > G.high) {
    G.high = G.score;
    try { window.localStorage.setItem('gallopHigh', String(G.high)); } catch (e) {}
  }
  AudioSys.crash();
}
function crash() {
  if (G.inv > 0 || G.state !== 'playing') return;
  G.hearts--;
  G.inv = 1.6;
  G.flash = 0.6;
  G.speed = Math.max(6, G.speed * 0.5);
  AudioSys.crash();
  if (G.hearts <= 0) gameOver();
}
function tryJump() {
  const H = G.horse;
  if (G.state === 'playing' && H.grounded) {
    H.grounded = false;
    H.jumpY = 0.02;
    H.vy = 7.8;
    AudioSys.jump();
  }
}

// ============================== input ==============================
const keys = {};
function onKeyPress(k) {
  AudioSys.init(); AudioSys.resume();
  if (G.state === 'title') { startGame(); return; }
  if (G.state === 'over') {
    if (k === 'KeyR' || k === 'Space' || k === 'Click') startGame();
    return;
  }
  if (k === 'KeyP') { G.state = (G.state === 'paused') ? 'playing' : 'paused'; return; }
  if (k === 'KeyM') { G.muted = !G.muted; AudioSys.setMuted(G.muted); return; }
  if (k === 'KeyR') { startGame(); return; }
  if (k === 'Space' || k === 'ArrowUp' || k === 'KeyW' || k === 'Click') tryJump();
}
window.addEventListener('keydown', function (e) {
  const k = e.code;
  if (k === 'Space' || k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') e.preventDefault();
  if (!keys[k]) onKeyPress(k);
  keys[k] = true;
});
window.addEventListener('keyup', function (e) { keys[e.code] = false; });
window.addEventListener('mousedown', function () { onKeyPress('Click'); });

// ============================== update ==============================
function update(dt) {
  G.elapsed += dt;
  G.speed = Math.min(10 + G.elapsed * 0.22, 26);

  const H = G.horse;
  let steer = 0;
  if (keys['ArrowLeft'] || keys['KeyA']) steer -= 1;
  if (keys['ArrowRight'] || keys['KeyD']) steer += 1;
  H.vx += (steer * 8 - H.vx) * Math.min(1, dt * 8);
  H.x += H.vx * dt;
  if (H.x > 13.5) { H.x = 13.5; H.vx = 0; }
  if (H.x < -13.5) { H.x = -13.5; H.vx = 0; }

  H.z -= G.speed * dt;
  const gy = hgt(H.x, H.z);
  const prevPhase = H.phase;
  H.phase += G.speed * dt * 1.35;

  if (H.grounded) {
    H.y = gy;
  } else {
    H.jumpY += H.vy * dt;
    H.vy -= 19 * dt;
    if (H.jumpY <= 0) { H.jumpY = 0; H.grounded = true; H.y = gy; AudioSys.thud(); }
    else { H.y = gy + H.jumpY; if (H.jumpY > G.maxJump) G.maxJump = H.jumpY; }
  }
  if (H.grounded && Math.floor(H.phase / Math.PI) !== Math.floor(prevPhase / Math.PI)) AudioSys.thud();

  if (G.inv > 0) G.inv -= dt;
  if (G.flash > 0) G.flash -= dt;

  while (G.nextSpawn > H.z - 300) {
    spawnObstacle(G.nextSpawn);
    G.nextSpawn -= (20 + Math.random() * 22) * Math.max(0.55, 12 / G.speed);
  }
  G.obstacles = G.obstacles.filter(function (o) { return o.z < H.z + 30; });
  G.carrots = G.carrots.filter(function (c) { return !c.taken && c.z < H.z + 15; });

  for (const o of G.obstacles) {
    if (Math.abs(o.z - H.z) < 1.2 && Math.abs(o.x - H.x) < o.hw + 0.45 && H.jumpY < o.ht + 0.05) crash();
  }
  for (const c of G.carrots) {
    if (!c.taken && Math.abs(c.z - H.z) < 1.2 && Math.abs(c.x - H.x) < 1.1 && Math.abs((H.y + 1.4) - c.y) < 1.8) {
      c.taken = true; G.carrotsGot++; AudioSys.carrot();
    }
  }

  updateChunks();
  updateClouds(dt);

  G.dist = -H.z;
  G.score = Math.floor(G.dist / 4) + G.carrotsGot * 10;
  if (G.score > G.high) G.high = G.score;

  const k = 1 - Math.exp(-dt * 5);
  const tx = H.x * 0.7, ty = H.y + 4.3, tz = H.z + 8.8;
  G.cam.x += (tx - G.cam.x) * k;
  G.cam.y += (ty - G.cam.y) * k;
  G.cam.z += (tz - G.cam.z) * k;
}

// ============================== render ==============================
function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
}
window.addEventListener('resize', resize);
resize();

const LIGHT = (function () { const l = Math.hypot(-0.45, -1, -0.3); return [-0.45 / l, -1 / l, -0.3 / l]; })();

function renderHorse() {
  const H = G.horse;
  const t = G.time;
  const amp = H.grounded ? Math.min(0.65, G.speed * 0.045) : 0;
  const sw = function (off) { return H.grounded ? Math.sin(H.phase + off) * amp : 0; };
  const bob = H.grounded ? Math.abs(Math.sin(H.phase)) * 0.07 : 0;
  const pitch = H.grounded ? Math.sin(H.phase + Math.PI / 2) * 0.05 : Math.max(-0.35, Math.min(0.4, H.vy * 0.05));
  const yaw = H.vx * 0.06, roll = -H.vx * 0.025;
  const base = m4trs(H.x, H.y + bob, H.z, pitch, yaw, roll, 1, 1, 1);

  const BROWN = [0.45, 0.28, 0.14];
  const DARK = [0.16, 0.10, 0.06];
  const WHITE = [0.92, 0.9, 0.85];

  if (G.inv > 0 && Math.floor(t * 12) % 2 === 0) return; // blink while invincible

  // body
  drawBox(m4mul(base, m4trs(0, 0, 0, 0, 0, 0, 0.85, 0.8, 1.7)), BROWN);
  // neck + head chain
  const nod = H.grounded ? Math.sin(H.phase * 2) * 0.06 : 0;
  const neckBase = m4mul(base, m4trs(0, 0.3, -0.72, -0.55 + nod, 0, 0, 1, 1, 1));
  drawBox(m4mul(neckBase, m4trs(0, 0.45, 0, 0, 0, 0, 0.34, 0.9, 0.34)), BROWN);
  drawBox(m4mul(neckBase, m4trs(0, 0.45, 0.17, 0, 0, 0, 0.12, 0.9, 0.12)), DARK); // mane
  const headBase = m4mul(neckBase, m4trs(0, 0.92, 0, 0.35, 0, 0, 1, 1, 1));
  drawBox(m4mul(headBase, m4trs(0, 0.1, -0.28, 0, 0, 0, 0.26, 0.3, 0.6)), BROWN);  // head
  drawBox(m4mul(headBase, m4trs(0, 0.08, -0.58, 0, 0, 0, 0.2, 0.22, 0.22)), DARK);  // muzzle
  drawBox(m4mul(headBase, m4trs(0.1, 0.28, -0.05, 0, 0, 0, 0.08, 0.2, 0.08)), BROWN); // ears
  drawBox(m4mul(headBase, m4trs(-0.1, 0.28, -0.05, 0, 0, 0, 0.08, 0.2, 0.08)), BROWN);
  // tail
  const sway = Math.sin(t * 6) * 0.15 + Math.sin(H.phase) * 0.1;
  drawBox(m4mul(base, m4mul(m4trs(0, 0.25, 0.85, 0.7 + sway, 0, 0, 1, 1, 1), m4trs(0, -0.45, 0.05, 0, 0, 0, 0.16, 0.9, 0.16))), DARK);
  // legs (FL, FR, HL, HR) + socks
  const legs = [
    { x: 0.3, z: -0.6, off: 0 },
    { x: -0.3, z: -0.6, off: Math.PI },
    { x: 0.3, z: 0.6, off: Math.PI },
    { x: -0.3, z: 0.6, off: 0 }
  ];
  for (const L of legs) {
    let sw2;
    if (H.grounded) sw2 = sw(L.off);
    else sw2 = (L.z < 0) ? -0.7 : 0.9; // tucked while airborne
    const legM = m4mul(base, m4mul(m4trs(L.x, -0.35, L.z, sw2, 0, 0, 1, 1, 1), m4trs(0, -0.6, 0, 0, 0, 0, 0.2, 1.2, 0.2)));
    drawBox(legM, BROWN);
    drawBox(m4mul(legM, m4trs(0, -1.02, 0, 0, 0, 0, 0.21, 0.3, 0.21)), WHITE);
  }
  // saddle + rider
  drawBox(m4mul(base, m4trs(0, 0.42, 0.1, 0, 0, 0, 0.6, 0.12, 0.9)), [0.62, 0.12, 0.12]);
  drawBox(m4mul(base, m4trs(0, 0.78, 0.15, 0, 0, 0, 0.45, 0.62, 0.3)), [0.15, 0.25, 0.62]);
  drawBox(m4mul(base, m4trs(0, 1.24, 0.12, 0, 0, 0, 0.28, 0.3, 0.28)), [0.9, 0.7, 0.5]);
  drawBox(m4mul(base, m4trs(0, 1.38, 0.12, 0, 0, 0, 0.31, 0.14, 0.31)), [0.62, 0.12, 0.12]);
}

function render() {
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(SKY[0], SKY[1], SKY[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const asp = canvas.width / Math.max(1, canvas.height);
  gl.uniformMatrix4fv(uProj, false, m4persp(60 * Math.PI / 180, asp, 0.1, 600));

  let eye, target;
  if (G.state === 'title') {
    const a = G.time * 0.35;
    eye = [G.horse.x + Math.sin(a) * 9, G.horse.y + 4.2, G.horse.z + Math.cos(a) * 9];
    target = [G.horse.x, G.horse.y + 1.6, G.horse.z];
  } else {
    eye = [G.cam.x, G.cam.y, G.cam.z];
    target = [G.horse.x, G.horse.y + 1.6, G.horse.z - 6];
  }
  gl.uniformMatrix4fv(uView, false, m4lookAt(eye, target, [0, 1, 0]));
  gl.uniform3fv(uLightDir, LIGHT);
  gl.uniform3fv(uFogColor, SKY);
  gl.uniform1f(uFogDensity, 0.0055);

  // terrain chunks
  for (const entry of chunks.values()) drawMesh(entry.mesh, m4trs(0, 0, 0, 0, 0, 0, 1, 1, 1), 1);

  // clouds
  for (const c of clouds) {
    const m = m4trs(c.x, c.y, c.z, 0, 0, 0, 3.2 * c.s, 1.1 * c.s, 1.8 * c.s);
    drawBox(m, [0.98, 0.99, 1.0]);
    drawBox(m4trs(c.x - 2 * c.s, c.y + 0.5 * c.s, c.z + 0.4 * c.s, 0, 0, 0, 2 * c.s, 0.8 * c.s, 1.2 * c.s), [0.95, 0.97, 1.0]);
    drawBox(m4trs(c.x + 2 * c.s, c.y + 0.4 * c.s, c.z - 0.3 * c.s, 0, 0, 0, 1.8 * c.s, 0.7 * c.s, 1.1 * c.s), [0.95, 0.97, 1.0]);
  }

  // obstacles
  for (const o of G.obstacles) {
    if (o.type === 'fence') {
      const WOOD = [0.55, 0.38, 0.22];
      drawBox(m4trs(o.x - 0.85, o.gy + 0.6, o.z, 0, 0, 0, 0.18, 1.2, 0.18), WOOD);
      drawBox(m4trs(o.x + 0.85, o.gy + 0.6, o.z, 0, 0, 0, 0.18, 1.2, 0.18), WOOD);
      drawBox(m4trs(o.x, o.gy + 0.55, o.z, 0, 0, 0, 1.95, 0.12, 0.1), WOOD);
      drawBox(m4trs(o.x, o.gy + 1.0, o.z, 0, 0, 0, 1.95, 0.12, 0.1), WOOD);
    } else {
      drawBox(m4trs(o.x, o.gy + o.s * 0.4, o.z, 0, o.ry, 0, o.s, o.s * 0.8, o.s), [0.46, 0.46, 0.5]);
    }
  }

  // carrots
  for (const c of G.carrots) {
    if (c.taken) continue;
    const ry = G.time * 3 + c.ph;
    const y = c.y + Math.sin(G.time * 4 + c.ph) * 0.15;
    drawBox(m4trs(c.x, y + 0.25, c.z, 0, ry, 0, 0.22, 0.5, 0.22), [0.95, 0.5, 0.1]);
    drawBox(m4trs(c.x, y + 0.6, c.z, 0, ry, 0, 0.16, 0.25, 0.16), [0.2, 0.62, 0.15]);
  }

  // blob shadow
  const H = G.horse;
  const gy = hgt(H.x, H.z);
  const shA = Math.max(0.08, 0.32 * (1 - H.jumpY * 0.22));
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  drawMesh(shadowMesh, m4trs(H.x, gy + 0.04, H.z, 0, H.vx * 0.06, 0, 1.3, 1, 2.0), shA);
  gl.depthMask(true);
  gl.disable(gl.BLEND);

  renderHorse();
}

function updateHUD() {
  elHud.textContent = 'Score ' + G.score + '   Dist ' + Math.floor(G.dist) + 'm   Carrots ' + G.carrotsGot +
    '   Hearts ' + '♥'.repeat(Math.max(0, G.hearts)) + '♡'.repeat(Math.max(0, 3 - G.hearts)) +
    '   Speed ' + G.speed.toFixed(0) + '   Best ' + G.high;
  let msg = '';
  if (G.state === 'title') {
    msg = '🐴 GALLOP! 🐴\n\nPress SPACE or click to ride\n\n← → steer   SPACE jump over fences & rocks   grab 🥕 for +10';
  } else if (G.state === 'over') {
    msg = '💥 GAME OVER 💥\n\nScore: ' + G.score + '   Best: ' + G.high + '\n\nPress R to ride again';
  } else if (G.state === 'paused') {
    msg = '⏸ PAUSED\n\nPress P to resume';
  }
  elMsg.textContent = msg;
  elFlash.style.opacity = String(Math.max(0, G.flash));
}

// ============================== main loop ==============================
let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.05) dt = 0.05;
  if (dt <= 0) dt = 0.0001;
  G.time += dt;
  if (G.state === 'playing') update(dt);
  else updateClouds(dt * 0.2);
  if (G.state === 'title') updateChunks();
  render();
  updateHUD();
}
updateChunks();
requestAnimationFrame(loop);

window.__game = G;

})();
