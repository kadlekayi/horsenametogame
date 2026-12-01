'use strict';
// Headless smoke test: runs js/game.js in a vm with a stubbed DOM + WebGL context,
// drives frames and key events, and asserts core game flow works.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'game.js'), 'utf8');

const glStub = new Proxy({}, {
  get(t, p) {
    if (typeof p !== 'string') return undefined;
    if (/^[A-Z][A-Z0-9_]*$/.test(p)) return 1;
    return function () { return {}; };
  }
});

function makeEl() {
  return {
    textContent: '', innerText: '', className: '', width: 800, height: 600,
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, removeEventListener() {},
    getContext() { return glStub; }
  };
}

const els = {};
const listeners = {};
const rafQueue = [];
let now = 0;

const sandbox = {
  console, Math, JSON, Object, Array, Number, String, Boolean, Date, RegExp, Error, TypeError,
  Float32Array, Uint16Array, Uint8Array, Int32Array, isNaN, isFinite, parseInt, parseFloat,
  performance: { now: () => now },
  requestAnimationFrame: (cb) => { rafQueue.push(cb); },
  innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
  localStorage: { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); } },
  addEventListener(t, cb) { (listeners[t] = listeners[t] || []).push(cb); },
  removeEventListener() {},
  document: {
    getElementById(id) { if (!els[id]) els[id] = makeEl(); return els[id]; },
    createElement() { return makeEl(); },
    addEventListener(t, cb) { (listeners[t] = listeners[t] || []).push(cb); },
    body: makeEl(),
    hidden: false
  }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'game.js' });

function frame(dt) {
  now += dt * 1000;
  const q = rafQueue.splice(0, rafQueue.length);
  for (const cb of q) cb(now);
}
function key(code, down) {
  const ev = { code, preventDefault() {} };
  const list = listeners['keydown'] || [];
  if (down) for (const cb of list) cb(ev);
  else for (const cb of (listeners['keyup'] || [])) cb(ev);
}
function press(code) { key(code, true); key(code, false); }

let failures = 0;
function assert(cond, label) {
  if (cond) { console.log('PASS  ' + label); }
  else { failures++; console.log('FAIL  ' + label); }
}

const G = sandbox.window.__game;
assert(!!G, 'game object exposed as window.__game');
assert(G.state === 'title', 'starts in title state');

for (let i = 0; i < 10; i++) frame(1 / 60);
assert(G.state === 'title', 'stays in title before input');

press('Space');
assert(G.state === 'playing', 'Space starts the game');

const z0 = G.horse.z;
for (let i = 0; i < 600; i++) frame(1 / 60); // 10 simulated seconds
assert(G.horse.z < z0 - 50, 'horse runs forward (z=' + G.horse.z.toFixed(1) + ')');
assert(G.score > 0, 'score accumulates (' + G.score + ')');
assert(G.obstacles.length + G.carrots.length > 0, 'obstacles/carrots spawned');
assert(G.speed > 10, 'speed ramps up (' + G.speed.toFixed(1) + ')');

press('Space');
let jumped = false;
for (let i = 0; i < 40; i++) { frame(1 / 60); if (G.horse.jumpY > 0.5) jumped = true; }
assert(jumped, 'Space makes the horse jump (maxJump=' + G.maxJump.toFixed(2) + ')');

press('ArrowLeft'); press('KeyM'); press('KeyP');
assert(G.state === 'paused', 'P pauses');
press('KeyP');
assert(G.state === 'playing', 'P resumes');
press('KeyM'); // unmute, must not throw without AudioContext

// force a crash: drop a rock right on the horse
const heartsBefore = G.hearts;
G.inv = 0;
G.obstacles.push({ type: 'rock', x: G.horse.x, z: G.horse.z - 2, gy: 0, s: 1, ry: 0, hw: 0.6, ht: 0.9 });
for (let i = 0; i < 10 && G.state === 'playing'; i++) frame(1 / 60);
assert(G.hearts === heartsBefore - 1, 'hitting an obstacle costs a heart (' + G.hearts + ')');
assert(G.inv > 0, 'invincibility window after crash');

// lethal crash -> game over
G.hearts = 1; G.inv = 0;
G.obstacles.push({ type: 'rock', x: G.horse.x, z: G.horse.z - 2, gy: 0, s: 1, ry: 0, hw: 0.6, ht: 0.9 });
for (let i = 0; i < 10 && G.state === 'playing'; i++) frame(1 / 60);
assert(G.state === 'over', 'losing last heart ends the game');

press('KeyR');
assert(G.state === 'playing' && G.hearts === 3 && G.score === 0, 'R restarts cleanly');

for (let i = 0; i < 300; i++) frame(1 / 60); // 5 more seconds of play
assert(G.state === 'playing', 'still running after restart');

console.log(failures === 0 ? '\nALL TESTS PASSED' : '\n' + failures + ' TEST(S) FAILED');
process.exit(failures === 0 ? 0 : 1);
