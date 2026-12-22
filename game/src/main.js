// Tangerine Turbo — Sunset Kart Grand Prix
// An original top-down kart racer: eight karts on a starting grid, three laps
// of a coastal sunset circuit, pick-up item crates, drifting, rival drivers,
// a live standings tower, a minimap, and a finish line you can cross first.
// Everything is hand-drawn canvas vector art with synthesised WebAudio sound;
// no libraries, images, fonts or audio files, and no network requests.
//
// Controls: arrows / WASD drive, Shift drifts, Space uses the held item,
// hold the mouse to steer toward the pointer, P pauses, M mutes, R restarts.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
function fmtTime(t) {
  if (!isFinite(t)) return '--:--.-';
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}
function ordinal(n) { return n + (['th', 'st', 'nd', 'rd'][((n % 100) > 10 && (n % 100) < 14) ? 0 : Math.min(n % 10, 4)] || 'th'); }

// ---------------------------------------------------------------- track ----
// The circuit is a closed Catmull-Rom spline through these control points.
// World units are pixels; the camera follows the player around it.
const CONTROL = [
  [420, 1180], [300, 820], [430, 470], [820, 300], [1240, 380], [1560, 250],
  [1960, 330], [2210, 640], [2050, 950], [2280, 1240], [1980, 1520],
  [1500, 1420], [1180, 1600], [760, 1500], [520, 1390],
];
const ROAD_HALF = 96;          // half the asphalt width
const SAMPLES = 900;
const track = [];              // {x, y, tx, ty, s} centreline samples
let TRACK_LEN = 0;
(function buildTrack() {
  const n = CONTROL.length;
  const pt = (i) => CONTROL[((i % n) + n) % n];
  const raw = [];
  for (let i = 0; i < n; i++) {
    const p0 = pt(i - 1), p1 = pt(i), p2 = pt(i + 1), p3 = pt(i + 2);
    const steps = Math.ceil(SAMPLES / n);
    for (let j = 0; j < steps; j++) {
      const t = j / steps, t2 = t * t, t3 = t2 * t;
      const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t +
        (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      raw.push([cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  let s = 0;
  for (let i = 0; i < raw.length; i++) {
    const [x, y] = raw[i], [nx, ny] = raw[(i + 1) % raw.length];
    const [px, py] = raw[(i - 1 + raw.length) % raw.length];
    const dx = nx - px, dy = ny - py, m = Math.hypot(dx, dy) || 1;
    track.push({ x, y, tx: dx / m, ty: dy / m, s });
    s += Math.hypot(nx - x, ny - y);
  }
  TRACK_LEN = s;
})();
// Sample lookup by arc length s (wraps), and the nearest sample to a point,
// searched in a window around a hint so progress can never jump the circuit.
function sampleAt(s) {
  s = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  let lo = 0, hi = track.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (track[mid].s <= s) lo = mid; else hi = mid - 1; }
  const a = track[lo], b = track[(lo + 1) % track.length];
  const seg = ((b.s - a.s + TRACK_LEN) % TRACK_LEN) || 1;
  const t = clamp((s - a.s) / seg, 0, 1);
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), tx: a.tx, ty: a.ty, idx: lo };
}
function nearestIdx(x, y, hint) {
  let best = hint, bd = Infinity;
  for (let k = -70; k <= 70; k++) {
    const i = ((hint + k) % track.length + track.length) % track.length;
    const d = (track[i].x - x) ** 2 + (track[i].y - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bd) };
}

// ------------------------------------------------------------- scenery -----
// Deterministic decoration scattered away from the asphalt: palms, pines,
// flowers, tents, lamps and tire stacks, placed once with a seeded shuffle.
let seed = 20261223;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const scenery = [];
(function scatter() {
  let guard = 0;
  while (scenery.length < 340 && guard++ < 6000) {
    const x = 60 + rnd() * 2400, y = 60 + rnd() * 1720;
    let near = Infinity;
    for (let i = 0; i < track.length; i += 6)
      near = Math.min(near, Math.hypot(track[i].x - x, track[i].y - y));
    if (near < ROAD_HALF + 46) continue;
    const kind = rnd();
    scenery.push({ x, y, r: 12 + rnd() * 26, tone: rnd(),
      kind: kind < 0.42 ? 'palm' : kind < 0.72 ? 'pine' : kind < 0.9 ? 'flower' : 'rock' });
  }
})();
// Item crates sit in rows across the road at four points of the lap.
const crateRows = [0.16, 0.38, 0.61, 0.84];
const crates = [];
for (const f of crateRows)
  for (const off of [-52, 0, 52]) {
    const c = sampleAt(f * TRACK_LEN);
    crates.push({ x: c.x - c.ty * off, y: c.y + c.tx * off, live: true, timer: 0, spin: rnd() * TAU });
  }

// --------------------------------------------------------------- racers ----
const RACERS = [
  { name: 'YOU',    body: '#ff7a1a', suit: '#fff3e0', skill: 1.0 },
  { name: 'MANGO',  body: '#ffc21c', suit: '#5a3200', skill: 0.965 },
  { name: 'PEPPER', body: '#e63b2e', suit: '#ffe9e6', skill: 0.975 },
  { name: 'MINTY',  body: '#2ec4a6', suit: '#07332a', skill: 0.955 },
  { name: 'PLUM',   body: '#8b5cf6', suit: '#f1eaff', skill: 0.97 },
  { name: 'COCOA',  body: '#9a5b33', suit: '#fff0dd', skill: 0.945 },
  { name: 'SKYE',   body: '#38b6ff', suit: '#06283d', skill: 0.96 },
  { name: 'ROSE',   body: '#ff5c8a', suit: '#3d0a1c', skill: 0.95 },
];
const ITEMS = [
  { id: 'chili',  label: 'CHILI BOOST', icon: '🌶' },
  { id: 'bubble', label: 'BUBBLE SHIELD', icon: '🫧' },
  { id: 'oil',    label: 'OIL SLICK', icon: '🛢' },
  { id: 'spring', label: 'SPRING HOP', icon: '🌀' },
];
const LAPS = 3;
let mode = 'title';            // title | countdown | race | finished
let paused = false, showHelp = false, muted = false;
let raceTime = 0, countdown = 0, banner = '', bannerT = 0, shake = 0;
let karts = [], slicks = [], particles = [], floaters = [];
let cam = { x: 420, y: 1180, zoom: 1 };
const keys = {};
let pointer = null;            // {x, y, down} in canvas space

function makeKart(def, gridSlot) {
  // Grid: two columns behind the start line, player in pole position's row.
  const row = Math.floor(gridSlot / 2), col = gridSlot % 2;
  const s = -40 - row * 64;
  const c = sampleAt(s), off = col === 0 ? -42 : 42;
  return {
    def, name: def.name, isPlayer: gridSlot === 0,
    x: c.x - c.ty * off, y: c.y + c.tx * off,
    angle: Math.atan2(c.ty, c.tx), speed: 0, steerVis: 0,
    idx: c.idx, s, progress: s, lap: 1, lapStart: 0, lapTimes: [],
    item: null, boost: 0, shield: 0, spin: 0, hop: 0, driftCharge: 0,
    drifting: false, finished: false, finishTime: 0, place: gridSlot + 1,
    lane: (rnd() - 0.5) * 90, laneT: rnd() * 4, wobble: rnd() * TAU,
    offroad: false, aiItemT: 2 + rnd() * 5,
  };
}
function resetRace() {
  seed = 20261223 + Math.floor(performance.now() % 997);
  karts = RACERS.map((d, i) => makeKart(d, i));
  slicks = []; particles = []; floaters = [];
  for (const c of crates) { c.live = true; c.timer = 0; }
  raceTime = 0; banner = ''; bannerT = 0; paused = false;
  const p = karts[0]; cam.x = p.x; cam.y = p.y;
}
const player = () => karts[0];
function showBanner(text, secs = 2.2) { banner = text; bannerT = secs; }

// ---------------------------------------------------------------- audio ----
let audio = null, engineOsc = null, engineGain = null;
function ensureAudio() {
  if (audio || muted) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = audio.createOscillator(); engineOsc.type = 'sawtooth';
    const filt = audio.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 700;
    engineGain = audio.createGain(); engineGain.gain.value = 0;
    engineOsc.connect(filt).connect(engineGain).connect(audio.destination);
    engineOsc.start();
  } catch (e) { audio = null; }
}
function beep(freq, dur = 0.12, type = 'square', vol = 0.06, slide = 0) {
  if (!audio || muted) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + dur);
}
const sfx = {
  count: (go) => beep(go ? 880 : 440, go ? 0.45 : 0.16, 'square', 0.07),
  pickup: () => { beep(660, 0.09); setTimeout(() => beep(990, 0.12), 70); },
  boost: () => beep(300, 0.4, 'sawtooth', 0.05, 700),
  spin: () => beep(700, 0.5, 'triangle', 0.07, -560),
  hop: () => beep(400, 0.22, 'sine', 0.07, 500),
  lap: () => { beep(784, 0.12); setTimeout(() => beep(1046, 0.2), 110); },
  fanfare: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.3, 'triangle', 0.08), i * 140)),
  thud: () => beep(120, 0.15, 'sine', 0.09, -60),
};

// ---------------------------------------------------------------- input ----
addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault();
  ensureAudio();
  if (e.key.toLowerCase() === 'm') { muted = !muted; if (engineGain) engineGain.gain.value = 0; }
  if (e.key.toLowerCase() === 'p' && (mode === 'race' || mode === 'countdown')) paused = !paused;
  if (e.key.toLowerCase() === 'h') showHelp = !showHelp;
  if (e.key.toLowerCase() === 'r' && mode !== 'title') startCountdown();
  if (e.key === ' ' && mode === 'race' && !paused) useItem(player());
  if (e.key === 'Enter' && (mode === 'title' || mode === 'finished')) startCountdown();
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
canvas.addEventListener('pointerdown', (e) => {
  ensureAudio();
  const p = canvasPos(e); pointer = { ...p, down: true };
  for (const b of buttons) if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) b.action();
});
canvas.addEventListener('pointermove', (e) => { if (pointer) Object.assign(pointer, canvasPos(e)); });
addEventListener('pointerup', () => { if (pointer) pointer.down = false; });
let buttons = [];   // rebuilt each frame by the draw code

function startCountdown() {
  resetRace(); mode = 'countdown'; countdown = 3.6; showHelp = false;
}

// ------------------------------------------------------------ race logic ---
function grantItem(k) {
  // Drivers further back draw stronger items more often.
  const r = Math.random(), back = (k.place - 1) / 7;
  k.item = r < 0.3 + back * 0.25 ? ITEMS[0]
         : r < 0.55 ? ITEMS[1] : r < 0.8 ? ITEMS[2] : ITEMS[3];
  if (k.isPlayer) { sfx.pickup(); addFloater(k.x, k.y - 34, k.item.label + '!', '#ffd166'); }
}
function useItem(k) {
  if (!k.item || k.spin > 0 || k.finished) return;
  const item = k.item; k.item = null;
  if (item.id === 'chili') { k.boost = Math.max(k.boost, 1.6); if (k.isPlayer) sfx.boost(); }
  if (item.id === 'bubble') { k.shield = 6; if (k.isPlayer) sfx.hop(); }
  if (item.id === 'spring') { k.hop = 0.55; k.boost = Math.max(k.boost, 0.7); if (k.isPlayer) sfx.hop(); }
  if (item.id === 'oil') {
    slicks.push({ x: k.x - Math.cos(k.angle) * 34, y: k.y - Math.sin(k.angle) * 34, life: 14, owner: k });
    if (k.isPlayer) addFloater(k.x, k.y - 34, 'OIL DROPPED', '#c9b8ff');
  }
}
function spinOut(k, why) {
  if (k.shield > 0) { k.shield = 0; addFloater(k.x, k.y - 34, 'SHIELD SAVED!', '#9be7ff'); return; }
  if (k.hop > 0.15) return;                    // airborne karts sail over trouble
  k.spin = 1.1; k.speed *= 0.25; k.boost = 0;
  if (k.isPlayer) { sfx.spin(); shake = 7; showBanner(why, 1.4); }
  for (let i = 0; i < 14; i++) particles.push(starPuff(k));
}
function starPuff(k) {
  const a = Math.random() * TAU;
  return { x: k.x, y: k.y - 8, vx: Math.cos(a) * 60, vy: Math.sin(a) * 60 - 30,
           life: 0.6, max: 0.6, r: 3 + Math.random() * 3, color: '#ffe066', star: true };
}
function addFloater(x, y, text, color) { floaters.push({ x, y, text, color, life: 1.4 }); }

const TOP_SPEED = 430;
function driveKart(k, dt, input) {
  // input: {throttle -1..1, steer -1..1, drift bool}
  const top = TOP_SPEED * (k.isPlayer ? 1 : k.def.skill) *
              (k.boost > 0 ? 1.38 : 1) * (k.offroad && k.hop <= 0 ? 0.52 : 1);
  if (k.spin > 0) { k.spin -= dt; k.angle += dt * 9; k.speed = lerp(k.speed, 0, dt * 3); }
  else {
    if (input.throttle > 0) k.speed += (k.boost > 0 ? 460 : 300) * dt * input.throttle;
    else if (input.throttle < 0) k.speed += (k.speed > 12 ? -520 : -190) * dt;
    else k.speed = lerp(k.speed, 0, dt * 0.55);
    k.speed = clamp(k.speed, -120, Math.max(top, k.speed - 260 * dt));
    if (k.speed > top) k.speed = Math.max(top, k.speed - 300 * dt);
    const grip = clamp(Math.abs(k.speed) / 130, 0, 1);
    const turnRate = (input.drift ? 3.1 : 2.15) * grip * Math.sign(k.speed || 1);
    k.angle += input.steer * turnRate * dt;
    k.steerVis = lerp(k.steerVis, input.steer, dt * 10);
    k.drifting = input.drift && Math.abs(input.steer) > 0.25 && k.speed > 190;
    if (k.drifting) {
      k.driftCharge = Math.min(1.4, k.driftCharge + dt);
      if (Math.random() < 0.75) particles.push({
        x: k.x - Math.cos(k.angle) * 16, y: k.y - Math.sin(k.angle) * 16,
        vx: (Math.random() - 0.5) * 90, vy: (Math.random() - 0.5) * 90,
        life: 0.4, max: 0.4, r: 2.5, color: k.driftCharge > 0.8 ? '#6ee7ff' : '#ffb703' });
    } else if (k.driftCharge > 0.8) {         // release a charged drift = mini boost
      k.boost = Math.max(k.boost, 0.65); k.driftCharge = 0;
      if (k.isPlayer) { sfx.boost(); addFloater(k.x, k.y - 34, 'DRIFT BOOST!', '#6ee7ff'); }
    } else k.driftCharge = Math.max(0, k.driftCharge - dt * 2);
  }
  k.boost = Math.max(0, k.boost - dt);
  k.shield = Math.max(0, k.shield - dt);
  k.hop = Math.max(0, k.hop - dt);
  k.x += Math.cos(k.angle) * k.speed * dt;
  k.y += Math.sin(k.angle) * k.speed * dt;
  // Progress along the centreline, unwrapped across laps.
  const near = nearestIdx(k.x, k.y, k.idx);
  k.idx = near.idx; k.offroad = near.dist > ROAD_HALF + 6;
  let s = track[near.idx].s;
  let delta = s - k.s;
  if (delta < -TRACK_LEN / 2) delta += TRACK_LEN;
  if (delta > TRACK_LEN / 2) delta -= TRACK_LEN;
  k.progress += clamp(delta, -40, 40); k.s = s;
  if (near.dist > ROAD_HALF + 150) {           // soft barrier: nudge back in
    const c = track[near.idx], dx = k.x - c.x, dy = k.y - c.y, m = Math.hypot(dx, dy) || 1;
    k.x = c.x + dx / m * (ROAD_HALF + 150); k.y = c.y + dy / m * (ROAD_HALF + 150);
    k.speed *= 0.82;
  }
  const lapNow = Math.floor(k.progress / TRACK_LEN) + 1;
  if (lapNow > k.lap && mode === 'race') {
    k.lapTimes.push(raceTime - k.lapStart); k.lapStart = raceTime; k.lap = lapNow;
    if (k.isPlayer && !k.finished) {
      if (lapNow === LAPS) { showBanner('FINAL LAP!', 2); sfx.lap(); }
      else if (lapNow <= LAPS) { showBanner('LAP ' + lapNow + ' / ' + LAPS, 1.6); sfx.lap(); }
    }
  }
  if (!k.finished && k.progress >= LAPS * TRACK_LEN) {
    k.finished = true; k.finishTime = raceTime;
    if (k.isPlayer) finishRace();
  }
  if (k.boost > 0 && Math.random() < 0.8) particles.push({
    x: k.x - Math.cos(k.angle) * 22, y: k.y - Math.sin(k.angle) * 22,
    vx: -Math.cos(k.angle) * 120 + (Math.random() - 0.5) * 50,
    vy: -Math.sin(k.angle) * 120 + (Math.random() - 0.5) * 50,
    life: 0.32, max: 0.32, r: 5 + Math.random() * 5, color: Math.random() < 0.5 ? '#ff8500' : '#ffd60a' });
}
function aiInput(k, dt) {
  k.laneT -= dt;
  if (k.laneT <= 0) { k.laneT = 2.5 + Math.random() * 3; k.lane = (Math.random() - 0.5) * 105; }
  const look = 130 + Math.abs(k.speed) * 0.55;
  const c = sampleAt(k.progress + look);
  const tx = c.x - c.ty * k.lane, ty = c.y + c.tx * k.lane;
  const want = Math.atan2(ty - k.y, tx - k.x);
  const diff = angDiff(want, k.angle);
  // Ease off for sharp bends ahead, judged by centreline direction change.
  const ahead = sampleAt(k.progress + 320);
  const bend = Math.abs(angDiff(Math.atan2(ahead.ty, ahead.tx), Math.atan2(c.ty, c.tx)));
  let throttle = bend > 0.85 ? 0.35 : bend > 0.5 ? 0.7 : 1;
  if (Math.abs(diff) > 1.1) throttle = 0.15;
  if (Math.abs(diff) > 2.2 && Math.abs(k.speed) < 60) throttle = -0.65;  // reverse out of a nose-in stop
  // Mild rubber-banding keeps the pack honest but beatable.
  const gap = player().progress - k.progress;
  k.def = k.def; // (skill fixed; throttle carries the catch-up)
  throttle *= clamp(1 + gap / 9000, 0.9, 1.09);
  k.aiItemT -= dt;
  if (k.item && k.aiItemT <= 0) { useItem(k); k.aiItemT = 3 + Math.random() * 5; }
  return { throttle, steer: clamp(diff * 2.4, -1, 1), drift: Math.abs(diff) > 0.55 && k.speed > 260 };
}
function playerInput() {
  let throttle = 0, steer = 0;
  if (keys['arrowup'] || keys['w']) throttle += 1;
  if (keys['arrowdown'] || keys['s']) throttle -= 1;
  if (keys['arrowleft'] || keys['a']) steer -= 1;
  if (keys['arrowright'] || keys['d']) steer += 1;
  if (pointer && pointer.down && mode === 'race') {
    const p = player();
    const wx = cam.x + (pointer.x - W / 2) / cam.zoom, wy = cam.y + (pointer.y - H / 2) / cam.zoom;
    const diff = angDiff(Math.atan2(wy - p.y, wx - p.x), p.angle);
    steer = clamp(diff * 2.2, -1, 1); throttle = Math.abs(diff) > 2.4 ? -0.4 : 1;
  }
  return { throttle, steer, drift: !!(keys['shift']) };
}
function updateRace(dt) {
  raceTime += dt;
  for (const k of karts) {
    if (k.finished) { driveKart(k, dt, { throttle: 0.4, steer: 0, drift: false }); continue; }
    driveKart(k, dt, k.isPlayer ? playerInput() : aiInput(k, dt));
  }
  // Kart-to-kart bumps: gentle separation, the faster kart keeps its line.
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    const a = karts[i], b = karts[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d > 0.01 && d < 40) {
      const push = (40 - d) / 2, ux = dx / d, uy = dy / d;
      a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
      const slower = a.speed < b.speed ? a : b;
      slower.speed *= 0.94;
      if ((a.isPlayer || b.isPlayer) && Math.abs(a.speed - b.speed) > 130) { sfx.thud(); shake = Math.max(shake, 3); }
    }
  }
  for (const c of crates) {
    if (!c.live) { c.timer -= dt; if (c.timer <= 0) c.live = true; continue; }
    for (const k of karts)
      if (!k.item && !k.finished && Math.hypot(k.x - c.x, k.y - c.y) < 34) {
        c.live = false; c.timer = 7; grantItem(k); break;
      }
  }
  for (const sl of slicks) {
    sl.life -= dt;
    for (const k of karts)
      if (k !== sl.owner && k.spin <= 0 && Math.hypot(k.x - sl.x, k.y - sl.y) < 26) {
        spinOut(k, 'OIL SLICK!'); sl.life = 0;
      }
  }
  slicks = slicks.filter((s) => s.life > 0);
  rankKarts();
}
function rankKarts() {
  const ranked = [...karts].sort((a, b) =>
    (b.finished - a.finished) || (a.finished ? a.finishTime - b.finishTime : b.progress - a.progress));
  ranked.forEach((k, i) => { k.place = i + 1; });
  return ranked;
}
function finishRace() {
  mode = 'finished'; sfx.fanfare();
  const p = player();
  showBanner(p.place === 1 ? 'YOU WIN THE GRAND PRIX!' : 'FINISHED ' + ordinal(p.place).toUpperCase(), 4);
  for (let i = 0; i < 90; i++) particles.push({
    x: p.x + (Math.random() - 0.5) * 300, y: p.y - 60 - Math.random() * 120,
    vx: (Math.random() - 0.5) * 60, vy: 40 + Math.random() * 90,
    life: 1.6, max: 1.6, r: 3 + Math.random() * 3,
    color: ['#ff7a1a', '#ffd60a', '#2ec4a6', '#ff5c8a', '#38b6ff'][i % 5] });
}

// --------------------------------------------------------------- drawing ---
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function ribbon(halfWidth, style) {
  ctx.beginPath();
  for (let i = 0; i <= track.length; i++) {
    const p = track[i % track.length];
    const x = p.x - p.ty * halfWidth, y = p.y + p.tx * halfWidth;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  for (let i = track.length; i >= 0; i--) {
    const p = track[i % track.length];
    ctx.lineTo(p.x + p.ty * halfWidth, p.y - p.tx * halfWidth);
  }
  ctx.closePath(); ctx.fillStyle = style; ctx.fill();
}
function drawWorld(now) {
  const view = { x0: cam.x - W / 2 / cam.zoom - 80, y0: cam.y - H / 2 / cam.zoom - 80,
                 x1: cam.x + W / 2 / cam.zoom + 80, y1: cam.y + H / 2 / cam.zoom + 80 };
  // Sunset meadow: warm grass with mowing stripes and a sandy shore band.
  const g = ctx.createLinearGradient(view.x0, view.y0, view.x1, view.y1);
  g.addColorStop(0, '#7fb069'); g.addColorStop(0.55, '#5d9c59'); g.addColorStop(1, '#48784a');
  ctx.fillStyle = g; ctx.fillRect(view.x0, view.y0, view.x1 - view.x0, view.y1 - view.y0);
  ctx.fillStyle = 'rgba(255,214,140,0.10)';
  for (let x = Math.floor(view.x0 / 180) * 180; x < view.x1; x += 360)
    ctx.fillRect(x, view.y0, 180, view.y1 - view.y0);
  // Infield lake with a glittering sunset reflection.
  ctx.save();
  ctx.beginPath(); ctx.ellipse(1330, 900, 330, 215, -0.25, 0, TAU);
  const lake = ctx.createLinearGradient(1000, 700, 1660, 1100);
  lake.addColorStop(0, '#ffb26b'); lake.addColorStop(0.45, '#4a90c4'); lake.addColorStop(1, '#2c5f8a');
  ctx.fillStyle = lake; ctx.fill();
  ctx.clip();
  ctx.fillStyle = 'rgba(255,240,200,0.35)';
  for (let i = 0; i < 26; i++) {
    const y = 730 + i * 14, wob = Math.sin(now * 2 + i * 1.7) * 26;
    ctx.fillRect(1240 + wob - i * 2, y, 90 + (i % 5) * 22, 3);
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(240,220,170,0.8)'; ctx.lineWidth = 10;
  ctx.beginPath(); ctx.ellipse(1330, 900, 334, 219, -0.25, 0, TAU); ctx.stroke();
  // Road: gravel shoulder, kerbs, asphalt, centre dashes.
  ribbon(ROAD_HALF + 26, '#cbb37e');
  ribbon(ROAD_HALF + 13, '#e8e3d8');
  for (let i = 0; i < track.length; i += 4) {           // red/white kerb blocks
    const p = track[i];
    if (p.x < view.x0 || p.x > view.x1 || p.y < view.y0 || p.y > view.y1) continue;
    ctx.fillStyle = (i / 4) % 2 ? '#d64541' : '#f4f1ea';
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(p.x - p.ty * side * (ROAD_HALF + 6), p.y + p.tx * side * (ROAD_HALF + 6));
      ctx.rotate(Math.atan2(p.ty, p.tx)); ctx.fillRect(-13, -7, 26, 14); ctx.restore();
    }
  }
  ribbon(ROAD_HALF, '#4a4a55');
  ribbon(ROAD_HALF - 4, '#55555f');
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  for (let i = 0; i < track.length; i += 10) {
    const p = track[i];
    if (p.x < view.x0 || p.x > view.x1 || p.y < view.y0 || p.y > view.y1) continue;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.ty, p.tx));
    ctx.fillRect(-14, -3, 28, 6); ctx.restore();
  }
  drawStartLine(); drawGrandstand(now);
  for (const s of scenery) {
    if (s.x < view.x0 || s.x > view.x1 || s.y < view.y0 || s.y > view.y1) continue;
    drawScenery(s, now);
  }
  for (const sl of slicks) {
    ctx.save(); ctx.translate(sl.x, sl.y);
    ctx.fillStyle = 'rgba(28,20,44,0.85)';
    ctx.beginPath(); ctx.ellipse(0, 0, 30, 19, 0.4, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(150,120,255,0.5)';
    ctx.beginPath(); ctx.ellipse(-7, -5, 13, 6, 0.4, 0, TAU); ctx.fill();
    ctx.restore();
  }
  for (const c of crates) if (c.live) drawCrate(c, now);
  const sorted = [...karts].sort((a, b) => a.y - b.y);
  for (const k of sorted) drawKart(k, now);
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.color;
    if (p.star) { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.life * 7);
      ctx.fillRect(-p.r, -1.4, p.r * 2, 2.8); ctx.fillRect(-1.4, -p.r, 2.8, p.r * 2); ctx.restore(); }
    else { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center'; ctx.font = 'bold 19px system-ui, sans-serif';
  for (const f of floaters) {
    ctx.globalAlpha = clamp(f.life, 0, 1);
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(30,10,40,0.8)';
    ctx.strokeText(f.text, f.x, f.y); ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
}
function drawStartLine() {
  const c = sampleAt(0), ang = Math.atan2(c.ty, c.tx);
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(ang);
  const cols = 8, rows = 3, cw = (ROAD_HALF * 2) / cols;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    ctx.fillStyle = (i + j) % 2 ? '#191922' : '#f6f3ec';
    ctx.fillRect(-12 + j * 8, -ROAD_HALF + i * cw, 8, cw);
  }
  // Gantry posts and banner over the line.
  ctx.fillStyle = '#33333f';
  ctx.fillRect(-6, -ROAD_HALF - 34, 12, 34); ctx.fillRect(-6, ROAD_HALF, 12, 34);
  ctx.fillStyle = '#ff7a1a'; roundRect(-16, -ROAD_HALF - 30, 32, (ROAD_HALF + 30) * 2, 8); ctx.fill();
  ctx.fillStyle = '#fff7ea'; ctx.font = 'bold 21px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.save(); ctx.rotate(Math.PI / 2); ctx.fillText('TANGERINE TURBO · START / FINISH', 0, 7); ctx.restore();
  ctx.restore();
  // Painted grid slots behind the line.
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 3;
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2), col = slot % 2;
    const cc = sampleAt(-40 - row * 64), off = col === 0 ? -42 : 42;
    ctx.save();
    ctx.translate(cc.x - cc.ty * off, cc.y + cc.tx * off);
    ctx.rotate(Math.atan2(cc.ty, cc.tx));
    ctx.strokeRect(-24, -17, 48, 34); ctx.restore();
  }
}
function drawGrandstand(now) {
  const c = sampleAt(-150), ang = Math.atan2(c.ty, c.tx);
  ctx.save();
  ctx.translate(c.x + c.ty * (ROAD_HALF + 105), c.y - c.tx * (ROAD_HALF + 105));
  ctx.rotate(ang);
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; roundRect(-128, -38, 268, 92, 10); ctx.fill();
  ctx.fillStyle = '#8a5a3b'; roundRect(-135, -46, 270, 92, 10); ctx.fill();
  const crowd = ['#ffd60a', '#ff5c8a', '#38b6ff', '#2ec4a6', '#fff3e0', '#ff7a1a'];
  for (let r = 0; r < 4; r++) for (let i = 0; i < 22; i++) {
    const bob = Math.sin(now * 6 + i * 1.3 + r) * 1.6;
    ctx.fillStyle = crowd[(i * 7 + r * 3) % crowd.length];
    ctx.beginPath(); ctx.arc(-118 + i * 11, -30 + r * 17 + bob, 4.4, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = '#e63b2e'; roundRect(-142, -62, 284, 18, 8); ctx.fill();
  ctx.fillStyle = '#fff7ea'; ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('SUNSET CIRCUIT', 0, -49);
  ctx.restore();
}
function drawScenery(s, now) {
  ctx.save(); ctx.translate(s.x, s.y);
  ctx.fillStyle = 'rgba(40,30,10,0.22)';
  ctx.beginPath(); ctx.ellipse(7, 9, s.r * 0.9, s.r * 0.42, 0.5, 0, TAU); ctx.fill();
  if (s.kind === 'palm') {
    ctx.strokeStyle = '#8a5a3b'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(0, 6); ctx.quadraticCurveTo(4, -s.r * 0.5, 9, -s.r * 0.8); ctx.stroke();
    ctx.strokeStyle = s.tone < 0.5 ? '#2e8b57' : '#3aa655'; ctx.lineWidth = 4.4; ctx.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + s.tone * 3 + Math.sin(now * 1.4 + s.x) * 0.05;
      ctx.beginPath(); ctx.moveTo(9, -s.r * 0.8);
      ctx.quadraticCurveTo(9 + Math.cos(a) * s.r * 0.8, -s.r * 0.8 + Math.sin(a) * s.r * 0.55 - 7,
                           9 + Math.cos(a) * s.r * 1.25, -s.r * 0.8 + Math.sin(a) * s.r * 0.85 + 8);
      ctx.stroke();
    }
    ctx.fillStyle = '#ff8c1a';
    ctx.beginPath(); ctx.arc(5, -s.r * 0.72, 4, 0, TAU); ctx.arc(13, -s.r * 0.66, 4, 0, TAU); ctx.fill();
  } else if (s.kind === 'pine') {
    ctx.fillStyle = '#6d4426'; ctx.fillRect(-3, 0, 6, 12);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = ['#2f6b3c', '#38804a', '#43a05a'][i];
      ctx.beginPath();
      ctx.moveTo(0, -s.r * (0.5 + i * 0.42));
      ctx.lineTo(s.r * (0.85 - i * 0.2), 8 - i * s.r * 0.34);
      ctx.lineTo(-s.r * (0.85 - i * 0.2), 8 - i * s.r * 0.34);
      ctx.closePath(); ctx.fill();
    }
  } else if (s.kind === 'flower') {
    const cols = ['#ff5c8a', '#ffd60a', '#ff8c1a', '#c77dff'];
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = cols[(i + Math.floor(s.tone * 9)) % 4];
      ctx.beginPath();
      ctx.arc(Math.cos(i * 2.4 + s.tone * 8) * s.r * 0.55, Math.sin(i * 2.4) * s.r * 0.4, 3.6, 0, TAU);
      ctx.fill();
    }
  } else {
    ctx.fillStyle = '#9a958c';
    ctx.beginPath(); ctx.ellipse(0, 0, s.r * 0.7, s.r * 0.48, s.tone * 3, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath(); ctx.ellipse(-s.r * 0.2, -s.r * 0.16, s.r * 0.34, s.r * 0.2, s.tone * 3, 0, TAU); ctx.fill();
  }
  ctx.restore();
}
function drawCrate(c, now) {
  const bob = Math.sin(now * 3.4 + c.spin) * 3;
  ctx.save(); ctx.translate(c.x, c.y + bob);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 16 - bob, 17, 6, 0, 0, TAU); ctx.fill();
  ctx.rotate(Math.sin(now * 2 + c.spin) * 0.16);
  const g = ctx.createLinearGradient(-15, -15, 15, 15);
  g.addColorStop(0, '#ffe29a'); g.addColorStop(0.5, '#ffb703'); g.addColorStop(1, '#fb8500');
  ctx.fillStyle = g; roundRect(-16, -16, 32, 32, 7); ctx.fill();
  ctx.strokeStyle = '#fff7ea'; ctx.lineWidth = 2.6; roundRect(-16, -16, 32, 32, 7); ctx.stroke();
  ctx.fillStyle = '#7a3b00'; ctx.font = 'bold 21px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', 0, 1);
  ctx.restore(); ctx.textBaseline = 'alphabetic';
}
function drawKart(k, now) {
  const hopH = k.hop > 0 ? Math.sin((0.55 - k.hop) / 0.55 * Math.PI) * 26 : 0;
  ctx.save(); ctx.translate(k.x, k.y);
  ctx.fillStyle = 'rgba(20,12,30,0.32)';
  ctx.beginPath(); ctx.ellipse(4, 7, 25, 14, k.angle, 0, TAU); ctx.fill();
  ctx.translate(0, -hopH); ctx.rotate(k.angle);
  const scale = 1 + hopH / 90; ctx.scale(scale, scale);
  // Wheels (front pair turns with steering).
  ctx.fillStyle = '#1c1c24';
  for (const [wx, wy, front] of [[14, -14, 1], [14, 14, 1], [-14, -15, 0], [-14, 15, 0]]) {
    ctx.save(); ctx.translate(wx, wy); if (front) ctx.rotate(k.steerVis * 0.45);
    roundRect(-7, -4.6, 14, 9.2, 3.4); ctx.fill();
    ctx.fillStyle = '#cfd4dc'; ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, TAU); ctx.fill();
    ctx.fillStyle = '#1c1c24'; ctx.restore();
  }
  // Body: nose cone, side pods, seat, rear wing, exhausts.
  ctx.fillStyle = k.def.body;
  ctx.beginPath();
  ctx.moveTo(26, 0); ctx.quadraticCurveTo(24, -11, 8, -12); ctx.lineTo(-16, -13);
  ctx.quadraticCurveTo(-24, -12, -24, 0); ctx.quadraticCurveTo(-24, 12, -16, 13);
  ctx.lineTo(8, 12); ctx.quadraticCurveTo(24, 11, 26, 0); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.moveTo(25, 0); ctx.quadraticCurveTo(16, -5, 4, -5);
  ctx.lineTo(4, 5); ctx.quadraticCurveTo(16, 5, 25, 0); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.22)'; roundRect(-20, -10, 15, 20, 5); ctx.fill();
  ctx.fillStyle = k.def.body; roundRect(-27, -16, 7, 32, 3); ctx.fill();
  ctx.fillStyle = '#2b2b36'; ctx.fillRect(-29, -9, 5, 5); ctx.fillRect(-29, 4, 5, 5);
  if (k.boost > 0) {
    const fl = 16 + Math.random() * 16;
    ctx.fillStyle = '#ff8500';
    ctx.beginPath(); ctx.moveTo(-29, -7); ctx.lineTo(-29 - fl, -6.5); ctx.lineTo(-29, -4); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-29, 4); ctx.lineTo(-29 - fl, 6.5); ctx.lineTo(-29, 9); ctx.fill();
    ctx.fillStyle = '#ffe066';
    ctx.beginPath(); ctx.moveTo(-29, -6.6); ctx.lineTo(-29 - fl * 0.55, -5.6); ctx.lineTo(-29, -4.6); ctx.fill();
  }
  // Driver: suit, arms to the wheel, helmet with visor stripe.
  ctx.fillStyle = k.def.suit;
  ctx.beginPath(); ctx.ellipse(-6, 0, 10, 9, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = k.def.suit; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-2, -7); ctx.lineTo(7, -6); ctx.moveTo(-2, 7); ctx.lineTo(7, 6); ctx.stroke();
  ctx.strokeStyle = '#26262f'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(8, 0, 6.5, -1.2, 1.2); ctx.stroke();
  ctx.fillStyle = k.def.body;
  ctx.beginPath(); ctx.arc(-7, 0, 8.6, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath(); ctx.arc(-7, 0, 8.6, -0.62, 0.62); ctx.lineTo(-7, 0); ctx.fill();
  ctx.fillStyle = '#20303f';
  ctx.beginPath(); ctx.arc(-4.4, 0, 5.4, -0.85, 0.85); ctx.lineTo(-4.4, 0); ctx.fill();
  ctx.restore();
  if (k.shield > 0) {
    ctx.save(); ctx.translate(k.x, k.y - hopH);
    ctx.strokeStyle = 'rgba(155,231,255,0.9)'; ctx.lineWidth = 3;
    ctx.fillStyle = 'rgba(155,231,255,0.16)';
    ctx.beginPath(); ctx.arc(0, 0, 34 + Math.sin(now * 6) * 2, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath(); ctx.ellipse(-12, -14, 9, 5, -0.7, 0, TAU); ctx.fill();
    ctx.restore();
  }
  if (k.isPlayer && mode !== 'title') {          // player marker arrow
    const bob = Math.sin(now * 5) * 3;
    ctx.fillStyle = '#ffd60a'; ctx.strokeStyle = 'rgba(60,30,0,0.7)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(k.x, k.y - 40 + bob); ctx.lineTo(k.x - 9, k.y - 54 + bob); ctx.lineTo(k.x + 9, k.y - 54 + bob);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  if (!k.isPlayer && mode !== 'title') {
    ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(20,10,30,0.65)';
    ctx.strokeText(k.name, k.x, k.y - 30); ctx.fillStyle = '#fff'; ctx.fillText(k.name, k.x, k.y - 30);
  }
}

// ------------------------------------------------------------------- HUD ---
function panel(x, y, w, h, fill = 'rgba(26,14,38,0.72)') {
  ctx.fillStyle = fill; roundRect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,190,120,0.45)'; ctx.lineWidth = 1.6; roundRect(x, y, w, h, 14); ctx.stroke();
}
function drawButton(x, y, w, h, label, action, primary = false) {
  const hover = pointer && pointer.x >= x && pointer.x <= x + w && pointer.y >= y && pointer.y <= y + h;
  ctx.fillStyle = primary ? (hover ? '#ff8c2e' : '#ff7a1a') : (hover ? 'rgba(70,44,92,0.95)' : 'rgba(44,26,62,0.9)');
  roundRect(x, y, w, h, 13); ctx.fill();
  ctx.strokeStyle = 'rgba(255,220,170,0.8)'; ctx.lineWidth = 2; roundRect(x, y, w, h, 13); ctx.stroke();
  ctx.fillStyle = '#fff7ea'; ctx.font = 'bold 21px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1); ctx.textBaseline = 'alphabetic';
  buttons.push({ x, y, w, h, action });
}
function drawMinimap() {
  const x = 26, y = H - 196, w = 216, h = 170;
  panel(x, y, w, h);
  const sx = (wx) => x + 14 + (wx / 2560) * (w - 28);
  const sy = (wy) => y + 12 + (wy / 1840) * (h - 24);
  ctx.strokeStyle = 'rgba(255,240,220,0.85)'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
  ctx.beginPath();
  track.forEach((p, i) => i === 0 ? ctx.moveTo(sx(p.x), sy(p.y)) : ctx.lineTo(sx(p.x), sy(p.y)));
  ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = '#4a4a55'; ctx.lineWidth = 2.6; ctx.stroke();
  for (const k of karts) {
    ctx.fillStyle = k.def.body; ctx.strokeStyle = k.isPlayer ? '#fff' : 'rgba(0,0,0,0.5)';
    ctx.lineWidth = k.isPlayer ? 2.4 : 1.2;
    ctx.beginPath(); ctx.arc(sx(k.x), sy(k.y), k.isPlayer ? 6 : 4.4, 0, TAU); ctx.fill(); ctx.stroke();
  }
  ctx.fillStyle = '#ffe9c9'; ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('SUNSET CIRCUIT', x + 14, y + 20);
}
function drawStandings() {
  const ranked = [...karts].sort((a, b) => a.place - b.place);
  const x = W - 196, y = 22, w = 174, h = 34 + ranked.length * 25;
  panel(x, y, w, h);
  ctx.fillStyle = '#ffd9a0'; ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('STANDINGS', x + 14, y + 22);
  ranked.forEach((k, i) => {
    const ry = y + 46 + i * 25;
    if (k.isPlayer) { ctx.fillStyle = 'rgba(255,122,26,0.32)'; roundRect(x + 7, ry - 16, w - 14, 22, 7); ctx.fill(); }
    ctx.fillStyle = k.def.body; roundRect(x + 13, ry - 11, 15, 11, 3); ctx.fill();
    ctx.fillStyle = '#fff7ea'; ctx.font = (k.isPlayer ? 'bold ' : '') + '14px system-ui, sans-serif';
    ctx.fillText((i + 1) + '  ' + k.name, x + 36, ry);
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(255,233,201,0.85)';
    const leader = ranked[0];
    const gap = i === 0 ? '—' : k.finished ? '🏁'
      : '+' + ((leader.progress - k.progress) / 100).toFixed(1) + 's';
    ctx.fillText(gap, x + w - 12, ry);
    ctx.textAlign = 'left';
  });
}
function drawHUD(now) {
  const p = player();
  panel(22, 20, 218, 104);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd9a0'; ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.fillText('POSITION', 40, 46);
  ctx.fillStyle = '#ffffff'; ctx.font = 'bold 52px system-ui, sans-serif';
  ctx.fillText(ordinal(p.place), 38, 98);
  ctx.font = 'bold 17px system-ui, sans-serif'; ctx.fillStyle = '#ffe9c9';
  ctx.fillText('/ 8', 138, 98);
  panel(256, 20, 238, 104);
  ctx.fillStyle = '#ffd9a0'; ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.fillText('LAP ' + Math.min(p.lap, LAPS) + ' / ' + LAPS, 274, 46);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.fillText(fmtTime(raceTime), 272, 82);
  ctx.font = '14px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,233,201,0.9)';
  const best = p.lapTimes.length ? Math.min(...p.lapTimes) : NaN;
  ctx.fillText('best lap ' + fmtTime(best), 274, 108);
  // Item slot and drift meter, bottom centre-right.
  panel(W - 252, H - 128, 106, 106);
  ctx.fillStyle = '#ffd9a0'; ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('ITEM · SPACE', W - 199, H - 104);
  if (p.item) {
    ctx.font = '44px system-ui, sans-serif'; ctx.fillText(p.item.icon, W - 199, H - 56);
    ctx.font = 'bold 12px system-ui, sans-serif'; ctx.fillStyle = '#fff';
    ctx.fillText(p.item.label, W - 199, H - 34);
  } else {
    ctx.font = '30px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,233,201,0.4)';
    ctx.fillText('?', W - 199, H - 58);
    ctx.font = '12px system-ui, sans-serif'; ctx.fillText('grab a crate', W - 199, H - 36);
  }
  panel(W - 132, H - 128, 110, 106);
  ctx.fillStyle = '#ffd9a0'; ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillText('SPEED', W - 77, H - 104);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 36px system-ui, sans-serif';
  ctx.fillText(String(Math.round(Math.abs(p.speed) * 0.36)), W - 77, H - 62);
  ctx.font = '13px system-ui, sans-serif'; ctx.fillStyle = '#ffe9c9';
  ctx.fillText('km/h', W - 77, H - 42);
  ctx.fillStyle = 'rgba(255,255,255,0.22)'; roundRect(W - 122, H - 34, 90, 8, 4); ctx.fill();
  ctx.fillStyle = p.driftCharge > 0.8 ? '#6ee7ff' : '#ffb703';
  roundRect(W - 122, H - 34, 90 * clamp(p.driftCharge / 1.4, 0, 1), 8, 4); ctx.fill();
  drawMinimap(); drawStandings();
  if (p.offroad && mode === 'race') {
    ctx.fillStyle = 'rgba(255,220,150,0.95)'; ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.fillText('OFF ROAD — SLOW!', W / 2, H - 26);
  }
  if (bannerT > 0) {
    ctx.globalAlpha = clamp(bannerT, 0, 1);
    ctx.font = 'bold 54px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(46,16,54,0.85)';
    ctx.strokeText(banner, W / 2, 168);
    const bg = ctx.createLinearGradient(0, 120, 0, 175);
    bg.addColorStop(0, '#ffe29a'); bg.addColorStop(1, '#ff7a1a');
    ctx.fillStyle = bg; ctx.fillText(banner, W / 2, 168);
    ctx.globalAlpha = 1;
  }
  if (paused) {
    ctx.fillStyle = 'rgba(18,8,28,0.55)'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff7ea'; ctx.font = 'bold 46px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('PAUSED', W / 2, H / 2 - 10);
    ctx.font = '18px system-ui, sans-serif'; ctx.fillText('P to resume · R to restart', W / 2, H / 2 + 28);
  }
}
function drawTitle(now) {
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  sky.addColorStop(0, 'rgba(43,16,66,0.88)'); sky.addColorStop(0.6, 'rgba(146,52,84,0.55)');
  sky.addColorStop(1, 'rgba(255,140,60,0.12)');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd9a0'; ctx.font = 'bold 21px system-ui, sans-serif';
  ctx.fillText('☀  SUNSET CIRCUIT GRAND PRIX  ☀', W / 2, 96);
  ctx.font = 'bold 96px system-ui, sans-serif';
  ctx.lineWidth = 13; ctx.strokeStyle = 'rgba(52,18,54,0.9)';
  ctx.strokeText('TANGERINE TURBO', W / 2, 196);
  const tg = ctx.createLinearGradient(0, 115, 0, 200);
  tg.addColorStop(0, '#ffe9a8'); tg.addColorStop(0.55, '#ffb703'); tg.addColorStop(1, '#ff6d1a');
  ctx.fillStyle = tg; ctx.fillText('TANGERINE TURBO', W / 2, 196);
  ctx.fillStyle = '#fff3e0'; ctx.font = '22px system-ui, sans-serif';
  ctx.fillText('Eight karts, three laps, one golden hour. Drift the bends,', W / 2, 244);
  ctx.fillText('grab the crates, and cross the finish line first.', W / 2, 274);
  panel(W / 2 - 330, 300, 660, 118);
  ctx.fillStyle = '#ffe9c9'; ctx.font = '18px system-ui, sans-serif';
  ctx.fillText('↑ / W accelerate    ↓ / S brake    ← → / A D steer', W / 2, 338);
  ctx.fillText('SHIFT drift (release for boost)    SPACE use item', W / 2, 368);
  ctx.fillText('Hold the mouse to steer toward the pointer · P pause · M mute', W / 2, 398);
  drawButton(W / 2 - 150, 448, 300, 64, '🏁  START RACE', startCountdown, true);
  drawButton(W / 2 - 150, 528, 300, 52, 'HOW TO PLAY', () => { showHelp = true; });
  ctx.fillStyle = 'rgba(255,240,220,0.85)'; ctx.font = '15px system-ui, sans-serif';
  ctx.fillText('🌶 chili boost · 🫧 bubble shield · 🛢 oil slick · 🌀 spring hop', W / 2, 626);
}
function drawHelp() {
  ctx.fillStyle = 'rgba(18,8,28,0.72)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 360, 92, 720, 520, 'rgba(34,18,50,0.96)');
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd9a0';
  ctx.font = 'bold 34px system-ui, sans-serif'; ctx.fillText('HOW TO PLAY', W / 2, 152);
  ctx.fillStyle = '#fff3e0'; ctx.font = '19px system-ui, sans-serif';
  const lines = [
    'You start on the grid with seven rival karts. Race 3 laps of',
    'Sunset Circuit — the standings tower and minimap track everyone.',
    '',
    'Drive: arrows or WASD. Hold the mouse to steer to the pointer.',
    'Drift: hold SHIFT while steering; release a charged drift for boost.',
    'Grass and sand slow you down — keep it on the asphalt!',
    '',
    'Drive through a glowing ? crate to pick up an item, SPACE to use it:',
    '🌶 Chili Boost — a burst of top speed',
    '🫧 Bubble Shield — blocks one oil slick',
    '🛢 Oil Slick — dropped behind you; rivals spin on it',
    '🌀 Spring Hop — leap ahead with a boost',
    '',
    'Cross the chequered line first to win the Grand Prix.',
  ];
  lines.forEach((l, i) => ctx.fillText(l, W / 2, 198 + i * 30));
  drawButton(W / 2 - 110, 532, 220, 54, 'GOT IT', () => { showHelp = false; }, true);
}
function drawFinish(now) {
  const p = player();
  const ranked = [...karts].sort((a, b) => a.place - b.place);
  ctx.fillStyle = 'rgba(24,10,36,0.58)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 330, 66, 660, 500, 'rgba(34,18,50,0.94)');
  ctx.textAlign = 'center';
  ctx.font = '54px system-ui, sans-serif'; ctx.fillText(p.place === 1 ? '🏆' : '🏁', W / 2, 140);
  ctx.fillStyle = '#ffe29a'; ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.fillText(p.place === 1 ? 'GRAND PRIX CHAMPION!' : 'YOU FINISHED ' + ordinal(p.place).toUpperCase(), W / 2, 198);
  ctx.fillStyle = '#ffe9c9'; ctx.font = '19px system-ui, sans-serif';
  const best = p.lapTimes.length ? Math.min(...p.lapTimes) : NaN;
  ctx.fillText('Your time ' + fmtTime(p.finishTime) + '   ·   best lap ' + fmtTime(best), W / 2, 234);
  // Podium steps for the top three.
  const steps = [[1, 118], [0, 158], [2, 92]];
  steps.forEach(([rank, h], col) => {
    const k = ranked[rank]; if (!k) return;
    const x = W / 2 - 210 + col * 150, y = 470 - h;
    ctx.fillStyle = ['#ffd60a', '#d9dee6', '#e09a5a'][rank];
    roundRect(x, y, 120, h, 8); ctx.fill();
    ctx.fillStyle = k.def.body; roundRect(x + 28, y - 40, 64, 30, 9); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + 60, y - 25, 11, 0, TAU); ctx.fill();
    ctx.fillStyle = '#2a1230'; ctx.font = 'bold 17px system-ui, sans-serif';
    ctx.fillText(k.name, x + 60, y + 30);
    ctx.font = 'bold 30px system-ui, sans-serif'; ctx.fillText(String(rank + 1), x + 60, y + 72);
  });
  ctx.fillStyle = '#fff3e0'; ctx.font = '16px system-ui, sans-serif';
  const rest = ranked.slice(3).map((k, i) => (i + 4) + ' ' + k.name).join('   ·   ');
  ctx.fillText(rest, W / 2, 506);
  drawButton(W / 2 - 150, 590, 300, 58, '↻  RACE AGAIN', startCountdown, true);
}
function drawCountdown() {
  const n = Math.ceil(countdown - 0.6);
  ctx.textAlign = 'center';
  // Start lights.
  panel(W / 2 - 118, 66, 236, 76);
  for (let i = 0; i < 3; i++) {
    const lit = countdown <= 3.6 - i && countdown > 0.6;
    ctx.fillStyle = countdown <= 0.6 ? '#2ec4a6' : lit ? '#e63b2e' : 'rgba(255,255,255,0.18)';
    ctx.beginPath(); ctx.arc(W / 2 - 64 + i * 64, 104, 24, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.arc(W / 2 - 72 + i * 64, 96, 7, 0, TAU); ctx.fill();
  }
  ctx.font = 'bold 92px system-ui, sans-serif';
  ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(46,16,54,0.85)';
  const label = countdown <= 0.6 ? 'GO!' : String(clamp(n, 1, 3));
  ctx.strokeText(label, W / 2, 262); ctx.fillStyle = '#ffe29a'; ctx.fillText(label, W / 2, 262);
  ctx.font = 'bold 19px system-ui, sans-serif'; ctx.fillStyle = '#fff3e0';
  ctx.fillText('On the grid — hold ↑ to launch!', W / 2, 300);
}

// ------------------------------------------------------------- main loop ---
let lastT = performance.now(), lastCount = 4;
function frame(nowMs) {
  requestAnimationFrame(frame);
  const now = nowMs / 1000;
  let dt = Math.min(0.05, (nowMs - lastT) / 1000); lastT = nowMs;
  buttons = [];
  if (!paused && !staged) {
    if (mode === 'countdown') {
      countdown -= dt;
      const n = Math.ceil(countdown - 0.6);
      if (n !== lastCount && n >= 0) { lastCount = n; sfx.count(n === 0); }
      if (countdown <= 0) { mode = 'race'; showBanner('GO!', 0.9); }
    } else if (mode === 'race') updateRace(dt);
    else if (mode === 'finished') {
      for (const k of karts) if (!k.finished) driveKart(k, dt, aiInput(k, dt));
      const ranked = [...karts].sort((a, b) =>
        (b.finished - a.finished) || (a.finished ? a.finishTime - b.finishTime : b.progress - a.progress));
      ranked.forEach((k, i) => { if (!k.finished || k.isPlayer) k.place = i + 1; });
    }
    for (const p of particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.star ? 60 : 0) * dt; }
    particles = particles.filter((p) => p.life > 0);
    for (const f of floaters) { f.life -= dt; f.y -= 34 * dt; }
    floaters = floaters.filter((f) => f.life > 0);
    bannerT = Math.max(0, bannerT - dt);
    shake = Math.max(0, shake - dt * 26);
  }
  const p = player();
  if (staged) { cam.x = p.x; cam.y = p.y; cam.zoom = mode === 'countdown' ? 0.94 : 1.0; }
  const focus = mode === 'title' ? sampleAt(-90) : p;
  cam.x = lerp(cam.x, focus.x + Math.cos(p.angle) * Math.abs(p.speed) * 0.16, 1 - Math.pow(0.0015, dt));
  cam.y = lerp(cam.y, focus.y + Math.sin(p.angle) * Math.abs(p.speed) * 0.16, 1 - Math.pow(0.0015, dt));
  cam.zoom = lerp(cam.zoom, mode === 'title' ? 0.82 : 1.02 - Math.abs(p.speed) / 5200, dt * 2.4);
  if (engineGain && audio) {
    const on = (mode === 'race' || mode === 'countdown') && !muted && !paused;
    engineGain.gain.value = lerp(engineGain.gain.value, on ? 0.016 + Math.abs(p.speed) / 430 * 0.03 : 0, 0.12);
    engineOsc.frequency.value = 55 + Math.abs(p.speed) * 0.42 + (p.boost > 0 ? 36 : 0);
  }
  ctx.save();
  ctx.fillStyle = '#48784a'; ctx.fillRect(0, 0, W, H);
  ctx.translate(W / 2 + (Math.random() - 0.5) * shake, H / 2 + (Math.random() - 0.5) * shake);
  ctx.scale(cam.zoom, cam.zoom); ctx.translate(-cam.x, -cam.y);
  drawWorld(now);
  ctx.restore();
  // Warm sunset vignette over the whole frame.
  const vg = ctx.createRadialGradient(W / 2, H * 0.42, H * 0.34, W / 2, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(255,170,80,0.05)'); vg.addColorStop(1, 'rgba(46,14,54,0.34)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  if (mode === 'title') drawTitle(now);
  else {
    drawHUD(now);
    if (mode === 'countdown') drawCountdown();
    if (mode === 'finished') drawFinish(now);
  }
  if (showHelp) drawHelp();
}

// ------------------------------------------------- staged screenshot modes -
// ?shot=grid|race|boost|finish stages a deterministic scene for screenshots;
// ?auto=1 lets the AI drive the player kart (used by the smoke test).
const params = new URLSearchParams(location.search);
const staged = params.has('shot');   // screenshot scenes hold their pose
resetRace();
function placeKart(k, progress, lane, speed) {
  const c = sampleAt(progress);
  k.x = c.x - c.ty * lane; k.y = c.y + c.tx * lane;
  k.angle = Math.atan2(c.ty, c.tx); k.speed = speed;
  k.idx = c.idx; k.s = ((progress % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  k.progress = progress; k.lap = Math.floor(progress / TRACK_LEN) + 1;
}
if (params.get('shot') === 'grid') { mode = 'countdown'; countdown = 2.4; }
if (params.get('shot') === 'race') {
  mode = 'race'; raceTime = 31.4;
  const base = TRACK_LEN * 1.16;
  karts.forEach((k, i) => placeKart(k, base + [0, 64, -52, -104, -158, -214, -272, -332][i],
                                    [-24, 30, 44, -46, -8, 18, -30, 38][i], 372 - i * 7));
  karts[0].item = ITEMS[0]; karts[0].lapTimes = [15.8]; karts[0].lapStart = 15.8;
  slicks.push({ x: karts[0].x + 120, y: karts[0].y + 46, life: 9, owner: karts[1] });
  rankKarts(); showBanner('LAP 2 / 3', 9);
}
if (params.get('shot') === 'boost') {
  mode = 'race'; raceTime = 44.6;
  const base = TRACK_LEN * 2.62;
  karts.forEach((k, i) => placeKart(k, base + [0, -58, -112, -176, -238, -310, -388, -470][i],
                                    [6, -38, 40, -16, 30, -44, 12, -26][i], 404 - i * 9));
  karts[0].boost = 1.4; karts[0].shield = 4; karts[0].item = ITEMS[1];
  karts[0].lapTimes = [15.8, 15.1]; karts[0].lapStart = 30.9;
  rankKarts(); showBanner('FINAL LAP!', 9);
}
if (params.get('shot') === 'finish') {
  mode = 'finished'; raceTime = 46.2;
  const base = LAPS * TRACK_LEN + 130;
  karts.forEach((k, i) => placeKart(k, base - i * 95, [0, -36, 38, -14, 26, -42, 16, -28][i], 300 - i * 14));
  karts.forEach((k, i) => { k.finished = i < 3; k.finishTime = 46.2 + i * 0.9; k.place = i + 1; });
  karts[0].lapTimes = [15.8, 15.1, 15.3];
}
if (params.get('auto') === '1') {
  mode = 'race';
  setInterval(() => { if (mode === 'race') {
    const p = player(), inp = aiInput(p, 0.05);
    keys['arrowup'] = inp.throttle > 0.3; keys['arrowdown'] = inp.throttle < -0.3;
    keys['arrowleft'] = inp.steer < -0.18;
    keys['arrowright'] = inp.steer > 0.18; keys['shift'] = inp.drift;
    if (p.item && Math.random() < 0.02) useItem(p);
  } }, 50);
}
window.__kartState = { get mode() { return mode; }, get karts() { return karts; },
                       get raceTime() { return raceTime; }, trackLen: TRACK_LEN };
requestAnimationFrame(frame);
