import * as THREE from '../lib/three.module.min.js';
import { Sfx } from './audio.js';
import { Blaster } from './weapon.js';
import { Creature, Portal, TYPES } from './creatures.js';
import { Fx } from './fx.js';
import { Hud } from './hud.js';
import { occ, updateDepth, applyLightEstimate, tickGrain } from './realism.js';
import { loadModels } from './models.js';
import { Recorder, MAX_SECONDS } from './recorder.js';

/* ------------------------------------------------------------------ setup */

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.getElementById('stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 300);
scene.add(camera);

// "head" follows the phone's pose every frame. The blaster hangs off it.
const head = new THREE.Object3D();
scene.add(head);
const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x302040, 1.3);
scene.add(hemi);
const probe = new THREE.LightProbe();
probe.intensity = 0;
scene.add(probe);
occ.uNear.value = camera.near;
occ.uFar.value = camera.far;
const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(1, 3, 2);
scene.add(sun);

const sfx = new Sfx();
const hud = new Hud();
const fx = new Fx(scene);
const blaster = new Blaster(sfx);
const projInv = new THREE.Matrix4();
const recorder = new Recorder({
  renderer, scene, sfx, blaster,
  getHud: () => ({ wave: game.wave, score: game.score, hurt: hud.dmg }),
});

/** World position just in front of the drawn blaster's barrel tip, so tracers leave the gun. */
function tipWorld(out) {
  const t = blaster.tipScreen();
  const cam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  projInv.copy(cam.projectionMatrix).invert();
  out.set((t.x / window.innerWidth) * 2 - 1, -((t.y / window.innerHeight) * 2 - 1), 0.5).applyMatrix4(projInv);
  out.multiplyScalar(-0.35 / out.z);
  return head.localToWorld(out);
}

const UP = new THREE.Vector3(0, 1, 0);
const raycaster = new THREE.Raycaster();
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const m4 = new THREE.Matrix4(), q1 = new THREE.Quaternion();

const game = {
  mode: 'indoor',
  ar: false,
  state: 'menu',      // menu | scanning | skyscan | playing | intermission | over
  stateTime: 0,
  wave: 0,
  score: 0,
  combo: 0,
  comboTime: 0,
  health: 100,
  creatures: [],
  portal: null,
  surfaces: [],       // points on real surfaces found by the phone
  floorY: null,
  firing: false,
};

const xr = { session: null, refSpace: null, viewerSpace: null, hitSources: [], planeTick: 0, depth: false, lightProbe: null, binding: null, frame: null, view: null };
const preview = { room: null, yaw: 0, pitch: 0, keys: {}, dragging: false, lx: 0, ly: 0 };

/* ------------------------------------------------------------------ menu */

const btnAR = document.getElementById('btn-ar');
const note = document.getElementById('menu-note');

document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => {
  game.mode = b.dataset.mode;
  document.querySelectorAll('.mode').forEach((o) => {
    o.classList.toggle('on', o === b);
    o.setAttribute('aria-checked', String(o === b));
  });
}));

(async () => {
  let ok = false;
  try { ok = !!navigator.xr && await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { ok = false; }
  if (ok) {
    btnAR.textContent = 'Loading creatures…';
    await loadModels();
    btnAR.disabled = false;
    btnAR.textContent = 'Start AR';
  } else {
    btnAR.textContent = 'AR not available here';
    note.textContent = window.isSecureContext
      ? 'Open this page in Chrome on an ARCore Android phone (like the Galaxy S24 FE) to play in AR. The preview works anywhere.'
      : 'AR needs a secure (https) link. The preview works anywhere.';
  }
})();

const btnPreview = document.getElementById('btn-preview');
const models = loadModels((k) => { btnPreview.textContent = k < 1 ? `Loading creatures… ${Math.round(k * 100)}%` : 'Try preview (no camera)'; });
btnAR.addEventListener('click', startAR);
document.getElementById('btn-preview').addEventListener('click', startPreview);
document.getElementById('btn-reload').addEventListener('click', (e) => { e.stopPropagation(); blaster.reload(); });
document.getElementById('btn-again').addEventListener('click', (e) => { e.stopPropagation(); beginGame(); });
document.getElementById('btn-quit').addEventListener('click', (e) => { e.stopPropagation(); exitGame(); });
document.getElementById('btn-exit').addEventListener('click', (e) => { e.stopPropagation(); exitGame(); });

/* ------------------------------------------------------------------ clip recorder */

const btnRec = document.getElementById('btn-rec');
const btnVoice = document.getElementById('btn-voice');
const clipBox = document.getElementById('clip-box');
const clipVideo = document.getElementById('clip-video');
const btnShareOver = document.getElementById('btn-share-over');
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

if (!recorder.supported) btnRec.hidden = true;

btnVoice.addEventListener('click', async () => {
  const on = btnVoice.getAttribute('aria-pressed') === 'true';
  if (on) recorder.disableMic();
  else if (!(await recorder.enableMic())) {
    note.textContent = 'Microphone was blocked. Allow it in Chrome site settings to add your voice.';
    return;
  }
  btnVoice.setAttribute('aria-pressed', String(!on));
  btnVoice.querySelector('b').textContent = on ? 'Off' : 'On';
});

function toggleRecording() {
  if (recorder.active) { stopRecording(); return; }
  sfx.init();
  if (!recorder.start()) return;
  btnRec.classList.add('on');
  hud.message('RECORDING', recorder.mic ? 'Game sound and your voice. Up to 1 minute.' : 'Game sound only. Up to 1 minute.', 1.6);
}

async function stopRecording(quiet) {
  if (!recorder.active) return;
  btnRec.classList.remove('on');
  btnRec.querySelector('span').textContent = 'REC';
  const clip = await recorder.stop();
  if (!clip || !clip.blob.size) return;
  clipVideo.src = clip.url;
  clipBox.hidden = false;
  btnShareOver.hidden = false;
  if (!quiet && game.state !== 'menu' && game.state !== 'over') hud.message('CLIP SAVED', 'Share it from the menu or the end screen.', 2.5);
}

async function shareClip() {
  const clip = recorder.clip;
  if (!clip) return;
  const file = new File([clip.blob], clip.name, { type: clip.type.split(';')[0] });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Portal Defenders', text: 'Look what I found in my room 👻' }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  saveClip();
}

function saveClip() {
  const clip = recorder.clip;
  if (!clip) return;
  const a = document.createElement('a');
  a.href = clip.url; a.download = clip.name;
  document.body.appendChild(a); a.click(); a.remove();
}

btnRec.addEventListener('click', (e) => { e.stopPropagation(); toggleRecording(); });
document.getElementById('btn-share').addEventListener('click', shareClip);
document.getElementById('btn-save').addEventListener('click', saveClip);
btnShareOver.addEventListener('click', (e) => { e.stopPropagation(); shareClip(); });

// Taps on HUD buttons must not also fire the blaster in AR.
document.querySelectorAll('.ui-btn').forEach((b) => b.addEventListener('beforexrselect', (e) => e.preventDefault()));

/* ------------------------------------------------------------------ AR session */

// Extra hit-test rays fanned out from the screen centre, so the room is mapped faster.
const RAYS = [[0, 0], [0.35, -0.3], [-0.35, -0.3], [0, -0.55], [0.6, 0], [-0.6, 0], [0, 0.35], [0.4, 0.3], [-0.4, 0.3]];

async function startAR() {
  sfx.init();
  note.textContent = '';
  note.classList.remove('err');
  try {
    const session = await navigator.xr.requestSession('immersive-ar', {
      optionalFeatures: ['hit-test', 'dom-overlay', 'plane-detection', 'local-floor', 'depth-sensing', 'light-estimation', 'camera-access'],
      domOverlay: { root: document.getElementById('overlay') },
      depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] },
    });
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
    xr.session = session;
    xr.refSpace = renderer.xr.getReferenceSpace();
    xr.viewerSpace = await session.requestReferenceSpace('viewer');
    xr.hitSources = [];
    if (session.requestHitTestSource && window.XRRay) {
      for (const [x, y] of RAYS) {
        try {
          const offsetRay = new XRRay({ x: 0, y: 0, z: 0, w: 1 }, { x, y, z: -1, w: 0 });
          xr.hitSources.push(await session.requestHitTestSource({ space: xr.viewerSpace, offsetRay }));
        } catch (e) { /* some rays may be refused; the rest still work */ }
      }
    }
    xr.binding = null;
    if (window.XRWebGLBinding) {
      try { xr.binding = new XRWebGLBinding(session, renderer.getContext()); } catch (e) { xr.binding = null; }
    }
    xr.depth = !!session.depthUsage;
    xr.lightProbe = null;
    if (session.requestLightProbe) {
      try { xr.lightProbe = await session.requestLightProbe(); } catch (e) { xr.lightProbe = null; }
    }
    session.addEventListener('selectstart', triggerDown);
    session.addEventListener('selectend', triggerUp);
    session.addEventListener('end', onSessionEnd);
    game.ar = true;
    scene.background = null;
    if (preview.room) preview.room.visible = false;
    beginGame();
  } catch (err) {
    note.textContent = 'Could not start AR: ' + (err && err.message ? err.message : err);
    note.classList.add('err');
  }
}

function onSessionEnd() {
  stopRecording(true);
  xr.binding = null;
  xr.hitSources.forEach((s) => s.cancel && s.cancel());
  xr.session = null;
  xr.hitSources = [];
  xr.depth = false;
  xr.lightProbe = null;
  occ.uDepthOn.value = 0;
  probe.intensity = 0;
  hemi.intensity = 1.3;
  occ.uExposure.value = 1;
  game.ar = false;
  toMenu();
}

function readAR(frame) {
  const pose = frame.getViewerPose(xr.refSpace);
  xr.view = pose ? pose.views[0] : null;
  if (pose) {
    head.matrix.fromArray(pose.transform.matrix);
    head.matrix.decompose(head.position, head.quaternion, head.scale);
    if (xr.depth) updateDepth(frame, pose.views[0], xr.session);
  }
  if (xr.lightProbe) {
    try { applyLightEstimate(frame.getLightEstimate(xr.lightProbe), { probe, sun, hemi }); } catch (e) { /* estimate not ready yet */ }
  }
  if (game.mode !== 'indoor') return;
  for (const src of xr.hitSources) {
    const res = frame.getHitTestResults(src);
    if (!res.length) continue;
    const hp = res[0].getPose(xr.refSpace);
    if (!hp) continue;
    m4.fromArray(hp.transform.matrix);
    v1.setFromMatrixPosition(m4);
    q1.setFromRotationMatrix(m4);
    v2.set(0, 1, 0).applyQuaternion(q1); // hit pose's Y axis is the surface normal
    addSurface(v1, v2);
  }
  // Detected planes (where supported) add more spawn spots, sampled now and then.
  if (frame.detectedPlanes && ++xr.planeTick % 30 === 0) {
    frame.detectedPlanes.forEach((plane) => {
      const pp = frame.getPose(plane.planeSpace, xr.refSpace);
      if (!pp) return;
      m4.fromArray(pp.transform.matrix);
      q1.setFromRotationMatrix(m4);
      v2.set(0, 1, 0).applyQuaternion(q1);
      const poly = plane.polygon || [];
      for (let i = 0; i < poly.length; i += Math.max(1, Math.floor(poly.length / 4))) {
        v1.set(poly[i].x * 0.6, 0, poly[i].z * 0.6).applyMatrix4(m4);
        addSurface(v1, v2);
      }
    });
  }
}

function addSurface(pos, normal) {
  for (const s of game.surfaces) if (s.pos.distanceToSquared(pos) < 0.09) return;
  game.surfaces.push({ pos: pos.clone(), normal: normal.clone() });
  if (game.surfaces.length > 300) game.surfaces.shift();
  if (normal.y > 0.8 && pos.y < head.position.y - 0.3) {
    game.floorY = game.floorY === null ? pos.y : Math.min(game.floorY, pos.y);
  }
}

/* ------------------------------------------------------------------ preview mode (no camera) */

function buildPreviewRoom() {
  const g = new THREE.Group();
  const line = new THREE.LineBasicMaterial({ color: 0x2b4a66 });
  const grid = new THREE.GridHelper(8, 16, 0x37f2ff, 0x1a2a3a);
  grid.material.transparent = true;
  grid.material.opacity = 0.5;
  g.add(grid);
  const wire = (w, h, d, x, y, z) => {
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)), line);
    e.position.set(x, y, z);
    g.add(e);
  };
  wire(8, 2.6, 8, 0, 1.3, 0);          // room
  wire(1.4, 0.75, 0.8, 1.2, 0.375, -2); // table
  wire(2, 0.45, 0.9, -2, 0.225, -1.5);  // sofa
  wire(0.6, 1.8, 0.4, 3, 0.9, 1);       // cupboard
  scene.add(g);
  return g;
}

function previewSurfaces() {
  game.surfaces = [];
  game.floorY = 0;
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 40; i++) addSurface(new THREE.Vector3((Math.random() - 0.5) * 7, 0, (Math.random() - 0.5) * 7), up);
  for (let i = 0; i < 6; i++) addSurface(new THREE.Vector3(1.2 + (Math.random() - 0.5) * 1.2, 0.75, -2 + (Math.random() - 0.5) * 0.6), up);
  for (let i = 0; i < 6; i++) addSurface(new THREE.Vector3(-2 + (Math.random() - 0.5) * 1.8, 0.45, -1.5 + (Math.random() - 0.5) * 0.7), up);
  for (let i = 0; i < 8; i++) addSurface(new THREE.Vector3((Math.random() - 0.5) * 7, 0.4 + Math.random() * 1.6, -4), new THREE.Vector3(0, 0, 1));
}

async function startPreview() {
  sfx.init();
  await models;
  game.ar = false;
  scene.background = new THREE.Color(game.mode === 'indoor' ? 0x0a0c14 : 0x101a33);
  if (!preview.room) preview.room = buildPreviewRoom();
  preview.room.visible = game.mode === 'indoor';
  head.position.set(0, 1.5, 1.5);
  preview.yaw = 0;
  preview.pitch = game.mode === 'indoor' ? -0.1 : 0.25;
  beginGame();
}

const hudEl = document.getElementById('hud');
hudEl.addEventListener('pointerdown', (e) => {
  if (game.ar || e.target.closest('.ui-btn')) return;
  preview.dragging = true;
  preview.lx = e.clientX; preview.ly = e.clientY;
  hudEl.setPointerCapture(e.pointerId);
  triggerDown();
});
hudEl.addEventListener('pointermove', (e) => {
  if (game.ar || !preview.dragging) return;
  preview.yaw -= (e.clientX - preview.lx) * 0.005;
  preview.pitch = Math.max(-1.3, Math.min(1.3, preview.pitch - (e.clientY - preview.ly) * 0.005));
  preview.lx = e.clientX; preview.ly = e.clientY;
});
const endDrag = () => { if (!game.ar) { preview.dragging = false; triggerUp(); } };
hudEl.addEventListener('pointerup', endDrag);
hudEl.addEventListener('pointercancel', endDrag);
window.addEventListener('keydown', (e) => {
  preview.keys[e.key.toLowerCase()] = true;
  if (e.key.toLowerCase() === 'r') blaster.reload();
  if (e.key === ' ') triggerDown();
});
window.addEventListener('keyup', (e) => {
  preview.keys[e.key.toLowerCase()] = false;
  if (e.key === ' ') triggerUp();
});

function readPreview(dt) {
  const k = preview.keys;
  head.rotation.set(preview.pitch, preview.yaw, 0, 'YXZ');
  if (k.arrowleft) preview.yaw += dt * 1.8;
  if (k.arrowright) preview.yaw -= dt * 1.8;
  const f = v1.set(-Math.sin(preview.yaw), 0, -Math.cos(preview.yaw));
  const r = v2.set(-f.z, 0, f.x);
  const sp = 1.8 * dt;
  if (k.w) head.position.addScaledVector(f, sp);
  if (k.s) head.position.addScaledVector(f, -sp);
  if (k.d) head.position.addScaledVector(r, sp);
  if (k.a) head.position.addScaledVector(r, -sp);
  head.updateMatrixWorld();
  camera.position.copy(head.position);
  camera.quaternion.copy(head.quaternion);
}

/* ------------------------------------------------------------------ game flow */

function setState(s) { game.state = s; game.stateTime = 0; }

function beginGame() {
  clearWorld();
  Object.assign(game, { wave: 0, score: 0, combo: 0, health: 100, firing: false });
  blaster.ammo = blaster.max;
  blaster.reloading = 0;
  hud.screen('hud');
  if (!game.ar && game.mode === 'indoor') previewSurfaces();
  if (game.ar && game.mode === 'indoor' && game.surfaces.length < 12) {
    setState('scanning');
  } else if (game.mode === 'indoor') {
    setState('intermission');
    game.stateTime = 1.5;
  } else {
    setState('skyscan');
  }
}

function clearWorld() {
  game.creatures.forEach((c) => !c.dead && c.remove());
  game.creatures = [];
  if (game.portal) game.portal.dispose();
  game.portal = null;
}

function toMenu() {
  stopRecording(true);
  clearWorld();
  setState('menu');
  sfx.setHum(0, 0);
  hud.screen('menu');
}

function exitGame() {
  if (xr.session) xr.session.end(); // onSessionEnd returns to the menu
  else toMenu();
}

function startWave() {
  game.wave++;
  setState('playing');
  if (game.mode === 'indoor') {
    const { area } = roomMetrics();
    const cap = THREE.MathUtils.clamp(Math.floor(area / 2.5), 2, 8);
    const count = Math.min(cap, 1 + game.wave);
    // creature size follows the size of the room: about 16 cm in a small room, up to 32 cm in a big one
    const scale = THREE.MathUtils.clamp(0.16 + area * 0.006, 0.2, 0.34);
    for (let i = 0; i < count; i++) {
      const wendigo = (game.wave >= 2 && i === count - 1) || (game.wave >= 5 && i === count - 2);
      const type = wendigo ? 'wendigo' : (game.wave >= 2 && i === 0) || (game.wave >= 4 && i % 3 === 0) ? 'lurker' : 'crawler';
      game.creatures.push(new Creature(type, pickSpawn(scale), scale, scene));
    }
    // wall crawlers and bat spirits join from wave 3
    if (game.wave >= 3) {
      for (let i = 0; i < (game.wave >= 5 ? 2 : 1); i++) {
        const c = new Creature('skitter', head.position, scale, scene);
        const w = pickWall();
        c.cling(w.pos, w.normal);
        game.creatures.push(c);
      }
      const bats = game.wave >= 5 ? 3 : 2;
      for (let i = 0; i < bats; i++) {
        const c = new Creature('nightwing', pickSpawn(scale).add(v1.set(0, 0.8, 0)), scale, scene);
        c.conceal();
        game.creatures.push(c);
      }
    }
    const total = game.creatures.length;
    const sub = game.wave === 2 ? `${total} signals. Something tall is with them. It only moves when you look away.`
      : game.wave === 3 ? `${total} signals. Check the walls, and listen for wings.`
      : `${total} signals in this room. Sweep your phone to find them.`;
    hud.message(`WAVE ${game.wave}`, sub, game.wave === 2 || game.wave === 3 ? 4.5 : 3.5);
  } else {
    const fwd = flatForward(v1);
    const yaw = (Math.random() - 0.5) * 1.6;
    const dir = fwd.applyAxisAngle(UP, yaw);
    const pos = head.position.clone().addScaledVector(dir, 22).add(v2.set(0, 9 + Math.random() * 4, 0));
    const queue = [];
    const fliers = 5 + game.wave * 3;
    for (let i = 0; i < fliers; i++) queue.push(i % 3 === 2 ? 'nightwing' : 'flier');
    if (game.wave >= 2) queue.push('guardian');
    game.portal = new Portal(scene, pos, queue, 2.6 + Math.min(game.wave, 4) * 0.3);
    sfx.portal(pos);
    hud.message(`WAVE ${game.wave}`, 'A portal is tearing open in the sky!', 3);
  }
}

function roomMetrics() {
  const b = new THREE.Box3();
  game.surfaces.forEach((s) => b.expandByPoint(s.pos));
  const size = b.isEmpty() ? new THREE.Vector3(3, 0, 3) : b.getSize(new THREE.Vector3());
  return { area: Math.max(4, size.x * size.z) };
}

function flatForward(out) {
  head.getWorldDirection(out); // object -Z is "forward" for a camera-like pose
  out.multiplyScalar(-1);
  out.y = 0;
  if (out.lengthSq() < 1e-6) out.set(0, 0, -1);
  return out.normalize();
}

/** A spot on a real surface, not too close, preferably out of view so creatures come "from behind the sofa". */
/** A spot on a real wall (vertical surface) for crawlers, or the floor if no wall is mapped yet. */
function pickWall() {
  const fwd = flatForward(v3);
  const walls = game.surfaces.filter((s) => Math.abs(s.normal.y) < 0.35 && s.pos.distanceTo(head.position) > 1.2
    && !game.creatures.some((c) => c.mesh.position.distanceTo(s.pos) < 0.5));
  if (walls.length) {
    walls.sort((a, b) => (v1.subVectors(a.pos, head.position).normalize().dot(fwd) + Math.random()) - (v2.subVectors(b.pos, head.position).normalize().dot(fwd) + Math.random()));
    return walls[0]; // prefers walls away from where you are looking
  }
  return { pos: pickSpawn(0.2).setY(game.floorY ?? head.position.y - 1.3), normal: UP };
}

function pickSpawn(scale) {
  const fwd = flatForward(v3);
  const scored = game.surfaces.map((s) => {
    const d = v1.subVectors(s.pos, head.position);
    const dist = d.length();
    const dot = d.normalize().dot(fwd);
    let score = Math.random();
    if (dist < 1.2 || dist > 6) score -= 5;
    if (dot < 0.4) score += 0.8;
    if (game.creatures.some((c) => c.mesh.position.distanceTo(s.pos) < 0.6)) score -= 2;
    return { s, score };
  }).sort((a, b) => b.score - a.score);
  if (scored.length && scored[0].score > -1) {
    const s = scored[0].s;
    return s.pos.clone().addScaledVector(s.normal, scale * 0.6).add(v1.set(0, scale * 0.3, 0));
  }
  // no mapped surfaces: a ring around the player at about waist height
  const a = Math.random() * Math.PI * 2, r = 1.6 + Math.random() * 1.5;
  return head.position.clone().add(v1.set(Math.cos(a) * r, -0.6, Math.sin(a) * r));
}

function spawnFromPortal(type, pos) {
  const scale = type === 'guardian' ? 0.75 : 0.6;
  const c = new Creature(type, pos, scale, scene);
  c.vel.subVectors(head.position, pos).normalize().multiplyScalar(2);
  game.creatures.push(c);
  fx.burst(pos, TYPES[type].rim, 10, 3, 0.4);
}

function damage(amount) {
  if (game.state === 'over') return;
  game.health = Math.max(0, game.health - amount);
  hud.damage(amount);
  sfx.hurt();
  if (navigator.vibrate) navigator.vibrate(120);
  game.combo = 0;
  if (game.health <= 0) {
    setState('over');
    game.firing = false;
    sfx.gameOver();
    hud.gameOver(game.score, game.wave);
    if (recorder.active) setTimeout(() => stopRecording(true), 2500); // keep the final moment in the clip
  }
}

/* ------------------------------------------------------------------ shooting */

function triggerDown() {
  if (game.state === 'menu' || game.state === 'over') return;
  game.firing = true;
  tryFire();
}
function triggerUp() { game.firing = false; }

function aimRay() {
  head.updateMatrixWorld();
  const origin = head.getWorldPosition(v1);
  const dir = head.getWorldDirection(v2).multiplyScalar(-1);
  raycaster.set(origin, dir);
  raycaster.far = 200;
  return raycaster.intersectObjects(game.creatures.filter((c) => c.shootable).map((c) => c.hitbox), false)[0];
}

function tryFire() {
  const r = blaster.fire();
  if (r === 'empty') { blaster.reload(); return; }
  if (!r) return;
  const hit = aimRay();
  const dir = raycaster.ray.direction.clone();
  const end = hit ? hit.point.clone() : raycaster.ray.origin.clone().addScaledVector(dir, 40);
  head.updateMatrixWorld();
  fx.tracer(tipWorld(v3), end);
  if (!hit) return;
  const c = hit.object.userData.creature;
  const killed = c.hurt(dir);
  const s = THREE.MathUtils.clamp(c.size * 0.25, 0.03, 0.12);
  fx.burst(hit.point, c.t.rim, killed ? 26 : 8, killed ? 2.5 * c.size + 0.6 : 1.2 * c.size + 0.3, s);
  hud.hit(killed);
  if (killed) {
    sfx.death(hit.point);
    game.combo = game.comboTime > 0 ? game.combo + 1 : 1;
    game.comboTime = 2.5;
    game.score += c.t.points * (1 + (game.combo - 1) * 0.25);
  } else {
    sfx.hit(hit.point);
  }
}

/* ------------------------------------------------------------------ main loop */

const clock = new THREE.Clock();
const ctx = { head: new THREE.Vector3(), fwd: new THREE.Vector3(), fwdFlat: new THREE.Vector3(), sfx, fx, damage, creatures: null, floorY: null };

renderer.setAnimationLoop((time, frame) => {
  const dt = Math.min(0.05, clock.getDelta());
  tickGrain(time / 1000);
  if (game.ar && frame) readAR(frame);
  else if (game.state !== 'menu') readPreview(dt);
  head.updateMatrixWorld();

  if (game.state !== 'menu') tick(dt);

  fx.update(dt);
  blaster.update(dt);
  hud.update(dt);
  renderer.render(scene, camera);

  if (recorder.active) {
    const xrInfo = game.ar && frame && xr.view ? { frame, view: xr.view, binding: xr.binding, session: xr.session } : null;
    recorder.capture(xrInfo, game.ar ? null : renderer.domElement);
    const s = recorder.seconds;
    btnRec.querySelector('span').textContent = `${fmtTime(s)} / ${fmtTime(MAX_SECONDS)}`;
    if (s >= MAX_SECONDS) stopRecording();
  }
});

function tick(dt) {
  game.stateTime += dt;
  game.comboTime -= dt;

  head.getWorldPosition(ctx.head);
  head.getWorldDirection(ctx.fwd).multiplyScalar(-1);
  flatForward(ctx.fwdFlat);
  ctx.creatures = game.creatures;
  ctx.floorY = game.floorY;
  sfx.setListener(ctx.head, ctx.fwd, v1.set(0, 1, 0).applyQuaternion(head.quaternion));

  if (game.firing && game.state !== 'over') tryFire();

  switch (game.state) {
    case 'scanning': {
      const n = game.surfaces.length;
      hud.message('SCANNING', 'Slowly sweep your phone across the floor and furniture.', 0, Math.min(1, n / 14));
      if ((n >= 14 && game.stateTime > 3) || (game.stateTime > 15 && n >= 3) || game.stateTime > 25) {
        hud.message('ROOM MAPPED', 'Something is in here with you…', 2);
        setState('intermission');
        game.stateTime = 1.5;
      }
      break;
    }
    case 'skyscan':
      hud.message('SKY SCAN', 'Hold your phone up and look around the sky.', 0, Math.min(1, game.stateTime / 3));
      if (game.stateTime > 3) startWave();
      break;
    case 'intermission':
      if (game.stateTime > 3.5) startWave();
      break;
    case 'playing': {
      const p = game.portal;
      const allDead = game.creatures.every((c) => !c.alive);
      if (allDead && (!p || p.exhausted)) {
        if (p) p.close();
        sfx.waveClear();
        game.score += 500 * game.wave;
        hud.message('WAVE CLEARED', `+${500 * game.wave} bonus. Lens recharged a little.`, 3);
        game.health = Math.min(100, game.health + 15);
        setState('intermission');
      }
      break;
    }
  }

  // creatures
  let signal = 0, threat = null, threatD = Infinity, hidden = null, hiddenD = Infinity;
  for (const c of game.creatures) {
    if (c.dead) continue;
    if (game.state === 'over') { c.animate(dt); continue; }
    signal = Math.max(signal, c.update(dt, ctx));
    const d = c.mesh.position.distanceTo(ctx.head);
    if (c.threatening && d < threatD) { threat = c; threatD = d; }
    if (c.state === 'hidden' && d < hiddenD) { hidden = c; hiddenD = d; }
  }
  game.creatures = game.creatures.filter((c) => !c.dead);

  if (game.portal) {
    game.portal.update(dt, ctx.head, spawnFromPortal);
    if (game.portal.done) game.portal = null;
    else if (game.portal.state === 'opening') signal = Math.max(signal, 0.6 + Math.random() * 0.4);
  }

  hud.meter(signal);
  sfx.setHum(game.state === 'over' ? 0 : signal, dt);
  hud.threat(offscreenSide(threat));
  // when nothing is in view, a soft arrow points toward the nearest hidden signal or the portal
  const target = signal < 0.1 ? (hidden || (game.portal && !game.portal.done ? { mesh: { position: game.portal.position } } : null)) : null;
  hud.hint(threat ? 0 : offscreenSide(target, 0.35));
  hud.onTarget(!!(game.state === 'playing' && aimRayCached()));
  hud.stats(game, blaster);
}

let aimFrame = 0, aimCache = null;
function aimRayCached() {
  if (++aimFrame % 4 === 0) aimCache = aimRay();
  return aimCache;
}

/** -1 / 1 when the creature is off the left / right of the screen, 0 when visible or none. */
function offscreenSide(c, cone = 0.45) {
  if (!c) return 0;
  const local = head.worldToLocal(v1.copy(c.mesh.position));
  const ang = Math.atan2(local.x, -local.z);
  if (Math.abs(ang) < cone && local.z < 0) return 0;
  return ang < 0 ? -1 : 1;
}

window.addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// exposed for automated tests
window.__game = { game, head, blaster, preview, fire: tryFire };
