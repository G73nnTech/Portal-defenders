import * as THREE from '../lib/three.module.min.js';
import { glowTexture, swirlTexture, shadowTexture } from './fx.js';
import { occ, OCC_GLSL, patchMaterial } from './realism.js';
import { instance } from './models.js';

/**
 * The cast. Original designs, loosely inspired by folklore spirits:
 *  wraith    - small hooded spirit with clawed hands, a void where the face should be (indoor)
 *  revenant  - horned skull under a ragged hood, slow and tough (indoor)
 *  shade     - bone-winged skull spirit with a torn tail, swarms out of portals (outdoor)
 *  warden    - giant horned, winged gatekeeper with a burning core (outdoor boss)
 *  wendigo   - gaunt, antlered stalker from northern folklore. It freezes while you watch it
 *              and closes in when you look away (indoor, from wave 2)
 *  skitter   - winged insect horror that clings to your real walls, crawls level with
 *              you and pounces (indoor, from wave 3)
 *  nightwing - bat spirit that flutters in and bites, then peels away (indoor from wave 3, outdoor swarms)
 * Speeds are metres per second; size is relative to the spawn scale.
 */
export const TYPES = {
  wraith:   { hp: 1,  speed: 0.6,  dmg: 8,  rate: 1.1, size: 1,   body: 0x04070b, rim: 0x5fe3d3, points: 100,  flying: false },
  revenant: { hp: 3,  speed: 0.32, dmg: 15, rate: 1.6, size: 1.3, body: 0x060905, rim: 0xa8ff7a, points: 250,  flying: false },
  shade:    { hp: 1,  speed: 3.2,  dmg: 6,  rate: 0,   size: 1,   body: 0x07040c, rim: 0xb57bff, points: 80,   flying: true },
  wendigo:  { hp: 5,  speed: 1.7,  dmg: 18, rate: 1.4, size: 1.4, body: 0x0a0604, rim: 0xffb38a, points: 400,  flying: false },
  skitter:  { hp: 2,  speed: 0.9,  dmg: 10, rate: 0,   size: 1,   body: 0x070604, rim: 0xc8ff6a, points: 300,  flying: false },
  nightwing:{ hp: 1,  speed: 2.4,  dmg: 5,  rate: 0,   size: 1,   body: 0x060406, rim: 0xff7a9a, points: 120,  flying: true },
  warden:   { hp: 14, speed: 1.3,  dmg: 20, rate: 0,   size: 3,   body: 0x0c0305, rim: 0xff4d3a, points: 1000, flying: true },
};
// older names still work
TYPES.crawler = TYPES.wraith; TYPES.lurker = TYPES.revenant; TYPES.flier = TYPES.shade; TYPES.guardian = TYPES.warden;
const BUILD = { crawler: 'wraith', lurker: 'revenant', flier: 'shade', guardian: 'warden' };

/**
 * Realistic models used when they have loaded (procedural shapes otherwise).
 * height is in metres; eyes are glow positions in the model's normalised space
 * (1 unit = model height), or on the head bone when bone is true.
 */
const MODEL = {
  wraith:   { name: 'hag',    height: 1.45, grounded: true, reach: 0.85, hit: [0.32, 0.55, 0.32], rimHex: 0x9fe3ff, look: { see: 0.8, darken: 0.8, rim: 0.65 }, eyes: { bone: true, x: 0.032, y: 0.09, z: 0.1, size: 0.05 } },
  revenant: { name: 'skull',  height: 0.34, reach: 0.75, hit: [0.6, 0.6, 0.6], rimHex: 0xcfe9ff, look: { see: 0.9, darken: 0.95, rim: 0.45 }, eyes: { x: 0.16, y: 0.06, z: 0.33, size: 0.22 } },
  shade:    { name: 'skull',  height: 0.3,  hit: [0.65, 0.65, 0.65], rimHex: 0xd8c8ff, look: { see: 0.85, darken: 0.9, rim: 0.5 }, eyes: { x: 0.16, y: 0.06, z: 0.33, size: 0.22 } },
  wendigo:  { name: 'wendigo', height: 1.95, grounded: true, reach: 0.95, hit: [0.3, 0.5, 0.28], rimHex: 0xd6ecff, look: { see: 0.85, darken: 0.75, rim: 0.55 }, eyes: { x: 0.022, y: 0.265, z: 0.12, size: 0.045 } },
  skitter:  { name: 'insect', height: 0.42, wall: true, noShadow: true, reach: 0.55, hit: [0.6, 0.6, 0.6], rimHex: 0xd9ffb0, look: { see: 0.9, darken: 0.55, rim: 0.6 }, eyes: null },
  nightwing:{ name: 'bat', height: 0.32, hit: [1.1, 0.9, 1.1], rimHex: 0xffc2d0, look: { see: 0.9, darken: 0.6, rim: 0.55 }, eyes: null },
  warden:   { name: 'reaper', height: 3.2,  hit: [0.3, 0.55, 0.3], look: { see: 0.75, darken: 0.55, rim: 0.6 }, eyes: { x: 0.025, y: 0.36, z: 0.07, size: 0.035 } },
};

const EYE_CALM = new THREE.Color(0x8ff7ea);
const EYE_ANGRY = new THREE.Color(0xff2a1f);
const RIM_ANGRY = new THREE.Color(0xff6a2b);

/* ----------------------------------------------------------- ghost shader */

const NOISE = /* glsl */`
  float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x){
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }`;

/**
 * Dark, see-through body with a glowing outline (fresnel rim), a fluttering torn hem
 * below `hem`, and a burn-away dissolve used when the creature dies.
 */
function ghostMaterial(body, rim, { hem = -99, wave = 0, alpha = 0.5, side = THREE.FrontSide } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    side,
    uniforms: {
      uTime: { value: 0 }, uBody: { value: new THREE.Color(body) }, uRim: { value: new THREE.Color(rim) },
      uOpacity: { value: 1 }, uAlpha: { value: alpha }, uHem: { value: hem }, uWave: { value: wave },
      uDissolve: { value: 0 }, uFlash: { value: 0 },
      ...occ,
    },
    vertexShader: /* glsl */`
      uniform float uTime, uHem, uWave;
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){
        vec3 p = position;
        float below = clamp((uHem + 0.35 - p.y) / 0.6, 0.0, 1.0);
        float a = atan(p.z, p.x);
        p.xz += normalize(p.xz + 1e-4) * (sin(a * 5.0 + uTime * 3.0 + p.y * 6.0) * 0.05 + sin(a * 9.0 - uTime * 4.3) * 0.025) * uWave * below;
        p.y += sin(a * 4.0 + uTime * 2.0) * 0.03 * uWave * below;
        vP = position;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vV = -mv.xyz;
        vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uOpacity, uAlpha, uHem, uDissolve, uFlash;
      uniform vec3 uBody, uRim;
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      ${NOISE}
      ${OCC_GLSL}
      void main(){
        float n = vnoise(vP * 7.0 + vec3(0.0, uTime * 0.7, 0.0));
        if (vP.y < uHem + n * 0.4 - 0.2) discard;          // torn, ragged hem
        if (n < uDissolve) discard;                        // death burn-away
        float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float smoke = vnoise(vP * 3.0 - vec3(0.0, uTime * 0.5, 0.0));
        vec3 col = uBody + uRim * uExposure * (fres * 1.15 + smoke * 0.08);
        float burn = uDissolve > 0.0 ? 1.0 - smoothstep(uDissolve, uDissolve + 0.12, n) : 0.0;
        col += uRim * burn * 2.5 + vec3(uFlash);
        float flicker = 0.8 + 0.2 * vnoise(vec3(uTime * 7.0, vP.y * 2.0, 0.0));
        float a = (uAlpha * (0.6 + smoke * 0.8) + fres * (1.0 - uAlpha)) * uOpacity * flicker * occlusion();
        col += grain() * 0.05;
        gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
      }`,
  });
}

/* ----------------------------------------------------------- shared geometry */

const lathe = (pts, seg = 28) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg);
const tube = (pts, r, seg = 16) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z))), seg, r, 6, false);

const G = {
  // hooded robe, top of hood at y 0.75, hem at -0.7 (centre of mass near the origin)
  robe: lathe([[0, 0.75], [0.1, 0.74], [0.2, 0.67], [0.25, 0.55], [0.25, 0.42], [0.33, 0.33], [0.37, 0.16], [0.41, -0.1], [0.47, -0.4], [0.55, -0.7]]),
  face: new THREE.CircleGeometry(0.14, 24),
  eye: new THREE.SphereGeometry(0.022, 8, 6),
  arm: tube([[0.28, 0.28, 0.02], [0.4, 0.12, 0.18], [0.36, 0.0, 0.4]], 0.035),
  finger: new THREE.ConeGeometry(0.014, 0.16, 5).rotateX(Math.PI / 2).translate(0, 0, 0.08),
  skull: new THREE.SphereGeometry(0.15, 18, 14),
  socket: new THREE.SphereGeometry(0.045, 10, 8),
  jaw: new THREE.BoxGeometry(0.15, 0.05, 0.1),
  horn: tube([[0.09, 0.0, 0.0], [0.2, 0.1, -0.03], [0.27, 0.24, -0.12], [0.22, 0.36, -0.24]], 0.03),
  hornTip: new THREE.ConeGeometry(0.03, 0.12, 6),
  // shade: small torso tapering into a long torn tail
  shadeBody: lathe([[0, 0.22], [0.1, 0.18], [0.15, 0.04], [0.12, -0.14], [0.06, -0.4], [0.02, -0.7], [0, -0.78]], 20),
  wingBone: tube([[0.08, 0.1, 0], [0.42, 0.34, -0.04], [0.85, 0.22, -0.08]], 0.018, 12),
  wingFinger1: tube([[0.42, 0.34, -0.04], [0.62, 0.0, -0.06], [0.7, -0.18, -0.06]], 0.011, 8),
  wingFinger2: tube([[0.42, 0.34, -0.04], [0.45, 0.0, -0.05], [0.42, -0.2, -0.04]], 0.011, 8),
  wing: (() => {
    const s = new THREE.Shape();
    const pts = [[0.08, 0.1], [0.42, 0.34], [0.85, 0.22], [0.78, 0.05], [0.7, -0.18], [0.58, -0.07], [0.42, -0.2], [0.27, -0.05], [0.1, -0.1]];
    s.moveTo(pts[0][0], pts[0][1]);
    pts.slice(1).forEach(([x, y]) => s.lineTo(x, y));
    return new THREE.ShapeGeometry(s);
  })(),
  hit: new THREE.SphereGeometry(0.85, 10, 8),
  shadow: new THREE.CircleGeometry(0.5, 24),
};
const hitMat = new THREE.MeshBasicMaterial({ visible: false });
const boneMat = () => new THREE.MeshStandardMaterial({ color: 0xcfc6b0, roughness: 0.75, metalness: 0, transparent: true });
const hornMat = () => new THREE.MeshStandardMaterial({ color: 0x2a231b, roughness: 0.6, metalness: 0.1, transparent: true });

/* ----------------------------------------------------------- builders */

function makeEyes(parts, y, z, spread, size) {
  for (const sx of [-1, 1]) {
    const glow = new THREE.Sprite(parts.track(new THREE.SpriteMaterial({
      map: glowTexture(), color: EYE_CALM.clone(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    })));
    glow.scale.setScalar(size);
    glow.position.set(sx * spread, y, z);
    const core = new THREE.Mesh(G.eye, parts.track(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true })));
    core.scale.setScalar(size * 2.6);
    core.position.set(sx * spread, y, z);
    parts.group.add(glow, core);
    parts.eyes.push(glow.material);
  }
}

function makeArms(parts, rimMat) {
  const claw = parts.track(new THREE.MeshBasicMaterial({ color: 0xe8e0cc, transparent: true }));
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.scale.x = sx;
    pivot.add(new THREE.Mesh(G.arm, rimMat));
    for (let i = 0; i < 3; i++) {
      const f = new THREE.Mesh(G.finger, claw);
      f.position.set(0.36, 0.0, 0.4);
      f.rotation.set((i - 1) * 0.25, (i - 1) * 0.3, 0);
      pivot.add(f);
    }
    parts.group.add(pivot);
    parts.arms.push(pivot);
  }
}

function makeSkull(parts, y, z, horns) {
  const bone = parts.track(boneMat());
  const skull = new THREE.Mesh(G.skull, bone);
  skull.scale.set(0.9, 1, 1);
  skull.position.set(0, y, z);
  const jaw = new THREE.Mesh(G.jaw, bone);
  jaw.position.set(0, y - 0.13, z + 0.06);
  parts.group.add(skull, jaw);
  parts.jaw = jaw;
  const dark = parts.track(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true }));
  for (const sx of [-1, 1]) {
    const s = new THREE.Mesh(G.socket, dark);
    s.position.set(sx * 0.055, y + 0.01, z + 0.11);
    parts.group.add(s);
  }
  makeEyes(parts, y + 0.01, z + 0.15, 0.055, 0.11);
  if (horns) {
    const hm = parts.track(hornMat());
    for (const sx of [-1, 1]) {
      const h = new THREE.Group();
      h.scale.set(sx * horns, horns, horns);
      h.position.set(0, y + 0.08, z - 0.02);
      h.add(new THREE.Mesh(G.horn, hm));
      const tip = new THREE.Mesh(G.hornTip, hm);
      tip.position.set(0.22, 0.42, -0.27);
      tip.rotation.x = -0.6;
      h.add(tip);
      parts.group.add(h);
    }
  }
}

function makeWings(parts, scale) {
  const membrane = parts.track(ghostMaterial(parts.t.body, parts.t.rim, { alpha: 0.55, side: THREE.DoubleSide }));
  const bone = parts.track(boneMat());
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.08, -0.04);
    pivot.scale.set(sx * scale, scale, scale);
    pivot.add(new THREE.Mesh(G.wing, membrane), new THREE.Mesh(G.wingBone, bone),
      new THREE.Mesh(G.wingFinger1, bone), new THREE.Mesh(G.wingFinger2, bone));
    parts.group.add(pivot);
    parts.wings.push(pivot);
  }
}

function buildMesh(type) {
  const t = TYPES[type];
  const kind = BUILD[type] || type;
  const parts = {
    t, group: new THREE.Group(), mats: [], ghosts: [], eyes: [], arms: [], wings: [], jaw: null, core: null,
    track(m) { this.mats.push({ m, base: m.opacity ?? 1 }); if (m.uniforms) this.ghosts.push(m); else patchMaterial(m); return m; },
  };
  const g = parts.group;

  if (kind === 'wraith' || kind === 'revenant' || kind === 'warden' || kind === 'wendigo') {
    const robe = new THREE.Mesh(G.robe, parts.track(ghostMaterial(t.body, t.rim, { hem: -0.25, wave: 1, side: THREE.DoubleSide })));
    g.add(robe);
    if (kind === 'wraith') {
      // an empty black void inside the hood, with two eyes floating in it
      const face = new THREE.Mesh(G.face, parts.track(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true })));
      face.scale.set(0.95, 1.25, 1);
      face.position.set(0, 0.5, 0.21);
      face.rotation.x = -0.12;
      g.add(face);
      makeEyes(parts, 0.52, 0.24, 0.05, 0.12);
    } else {
      makeSkull(parts, 0.47, 0.17, kind === 'warden' ? 1.6 : 1);
    }
    makeArms(parts, parts.track(ghostMaterial(t.body, t.rim, { alpha: 0.7 })));
    if (kind === 'warden') {
      makeWings(parts, 1.5);
      const core = new THREE.Sprite(parts.track(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xff3f6a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      })));
      core.scale.setScalar(0.45);
      core.position.set(0, 0.1, 0.44);
      g.add(core);
      parts.core = core;
    }
  } else {
    // shade
    g.add(new THREE.Mesh(G.shadeBody, parts.track(ghostMaterial(t.body, t.rim, { hem: -0.45, wave: 1.4, side: THREE.DoubleSide }))));
    makeSkull(parts, 0.3, 0.02, 0.6);
    makeWings(parts, 1);
  }

  // faint aura so the silhouette reads against dark rooms
  const aura = new THREE.Sprite(parts.track(new THREE.SpriteMaterial({
    map: glowTexture(), color: t.rim, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false,
  })));
  aura.scale.setScalar(kind === 'shade' ? 1.6 : 2.2);
  g.add(aura);
  return parts;
}

function buildModelParts(type) {
  const t = TYPES[type], M = MODEL[type];
  if (!M) return null;
  const inst = instance(M.name, M.rimHex ?? t.rim, M.look);
  if (!inst) return null;
  const parts = {
    t, M, group: new THREE.Group(), mats: [], ghosts: [], U: inst.ghosts.slice(), eyes: [], arms: [], wings: [], jaw: null, core: null,
    mixer: inst.mixer, action: null, modelMats: inst.mats,
    track(m) { this.mats.push({ m, base: m.opacity ?? 1 }); patchMaterial(m); return m; },
  };
  parts.group.add(inst.group);
  const names = Object.keys(inst.actions);
  if (names.length) { parts.action = inst.actions[names[0]]; parts.action.play(); parts.action.time = Math.random() * parts.action.getClip().duration; }
  const e = M.eyes;
  for (const sx of e ? [-1, 1] : []) {
    const glow = new THREE.Sprite(parts.track(new THREE.SpriteMaterial({
      map: glowTexture(), color: EYE_CALM.clone(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    })));
    if (e.bone && inst.head) {
      inst.group.updateMatrixWorld(true);
      const ws = inst.head.getWorldScale(new THREE.Vector3()).x || 1;
      glow.position.set(sx * e.x / M.height / ws, e.y / M.height / ws, e.z / M.height / ws);
      glow.scale.setScalar(e.size / M.height / ws);
      inst.head.add(glow);
    } else {
      glow.position.set(sx * e.x, e.y, e.z);
      glow.scale.setScalar(e.size);
      parts.group.add(glow);
    }
    parts.eyes.push(glow.material);
  }
  return parts;
}

/* ----------------------------------------------------------- creature */

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmp3 = new THREE.Vector3();
const m4 = new THREE.Matrix4(), q1 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export class Creature {
  constructor(type, pos, scale, scene) {
    this.type = BUILD[type] || type;
    this.t = TYPES[this.type];
    this.hp = this.t.hp;
    this.alive = true;
    this.dead = false;
    this.state = this.t.flying ? 'hunting' : 'hidden';
    this.reveal = 0;
    this.hiddenTime = 0;
    this.autoReveal = 22 + Math.random() * 10; // a creature never hides forever
    this.timer = 0;
    this.phase = Math.random() * 10;
    this.attackCd = 0.8;
    this.lunge = 0;
    this.flash = 0;
    this.retreat = 0;
    this.anger = this.t.flying ? 1 : 0;
    this.wispT = 0;
    this.vel = new THREE.Vector3();
    this.retreatDir = new THREE.Vector3();

    this.parts = buildModelParts(this.type);
    if (this.parts) {
      this.model = this.parts.M;
      this.size = this.model.height * (0.9 + Math.random() * 0.2);
    } else {
      this.parts = buildMesh(this.type);
      this.parts.U = this.parts.ghosts.map((m) => m.uniforms);
      this.size = scale * this.t.size;
    }
    this.U = this.parts.U;
    this.mesh = this.parts.group;
    this.mesh.scale.setScalar(this.size);
    this.mesh.position.copy(pos);
    this.hitbox = new THREE.Mesh(G.hit, hitMat);
    if (this.model) this.hitbox.scale.fromArray(this.model.hit); else this.hitbox.scale.set(0.7, 0.95, 0.7);
    this.hitbox.userData.creature = this;
    this.mesh.add(this.hitbox);
    this.scene = scene;
    scene.add(this.mesh);
    if (!this.t.flying && !(this.model && this.model.noShadow)) {
      // soft contact shadow on the real floor, so it reads as being in the room
      this.shadowMat = patchMaterial(new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0 }));
      this.shadow = new THREE.Mesh(G.shadow, this.shadowMat);
      this.shadow.rotation.x = -Math.PI / 2;
      this.shadow.scale.setScalar(this.model ? Math.max(0.5, this.size * 0.55) : this.size * 1.3);
      scene.add(this.shadow);
    }
    this.setAlpha(this.state === 'hidden' ? 0 : 1);
    this.applyMood();
  }

  get shootable() { return this.alive && this.state !== 'hidden'; }
  get threatening() { return this.alive && (this.state === 'hunting' || this.state === 'attacking'); }

  setAlpha(a) {
    this.alphaNow = a;
    for (const u of this.U) u.uOpacity.value = a;
    for (const { m, base } of this.parts.mats) if (!m.uniforms) m.opacity = base * a;
    this.mesh.visible = a > 0.01;
  }

  /** Eyes go from cold cyan to red, and the rim warms, as the creature turns hostile. */
  applyMood() {
    const k = this.anger;
    for (const e of this.parts.eyes) e.color.copy(EYE_CALM).lerp(EYE_ANGRY, k);
    const base = (this.model && this.model.rimHex) ?? this.t.rim;
    for (const u of this.U) u.uRim.value.setHex(base).lerp(RIM_ANGRY, k * 0.35);
  }

  /** Returns how strongly the detector picks this creature up (0..1). */
  update(dt, ctx) {
    this.phase += dt;
    const p = this.mesh.position;
    const dist = p.distanceTo(ctx.head);
    let signal = 0;

    if (this.wall) this.orientOnWall(dt, ctx);
    else if (this.state !== 'dying') {
      // stay upright and turn to face you, tilting only a little toward your eye height
      const flat = Math.hypot(ctx.head.x - p.x, ctx.head.z - p.z);
      this.mesh.lookAt(tmp.set(ctx.head.x, p.y, ctx.head.z));
      const pitch = Math.atan2(ctx.head.y - p.y, flat);
      this.mesh.rotateX(-THREE.MathUtils.clamp(pitch * (this.t.flying ? 0.8 : 0.4), -0.5, 0.5));
      if (this.type === 'wendigo') this.mesh.rotateZ(this.twitch > 0 ? 0.2 : 0); // still as a statue, then a sudden jerk
      else this.mesh.rotateZ(Math.sin(this.phase * 1.1) * 0.06);
    }
    this.animate(dt);

    switch (this.state) {
      case 'hidden': {
        const dir = tmp.subVectors(p, ctx.head).normalize();
        const ang = ctx.fwd.angleTo(dir);
        if (dist < 10 && ang < 0.55) signal = (1 - ang / 0.55) * Math.max(0.25, 1 - dist / 12);
        if (ang < 0.24 && dist < 10) this.reveal += dt / 0.8;
        else this.reveal = Math.max(0, this.reveal - dt * 0.4);
        this.hiddenTime += dt;
        this.setAlpha(this.reveal * (Math.random() < 0.5 ? 0.45 : 0.1)); // faint shimmer while locking on
        if (this.reveal >= 1 || this.hiddenTime > this.autoReveal) {
          this.state = 'revealing';
          this.timer = 0;
          ctx.sfx.reveal(p);
        }
        break;
      }
      case 'revealing': {
        this.timer += dt;
        const k = Math.min(1, this.timer / 0.7);
        this.setAlpha(Math.random() < 0.25 ? 0.2 : k);
        for (const u of this.U) u.uDissolve.value = (1 - k) * 0.9; // materialises out of smoke
        if (k >= 1) {
          for (const u of this.U) u.uDissolve.value = 0;
          this.setAlpha(1);
          this.state = 'hunting';
          ctx.sfx.screech(p);
        }
        break;
      }
      case 'hunting':
        if (this.wall) this.skitter(dt, ctx, dist);
        else if (this.t.flying) this.fly(dt, ctx, dist); else this.stalk(dt, ctx, dist);
        break;
      case 'attacking': {
        this.attackCd -= dt;
        if (this.attackCd <= 0) {
          this.attackCd = this.t.rate;
          this.lunge = 0.3;
          ctx.sfx.attack(p);
          ctx.damage(this.t.dmg, this);
        }
        if (dist > this.reach() * 1.6) this.state = 'hunting';
        break;
      }
      case 'dying': {
        this.timer += dt;
        const k = Math.min(1, this.timer / 0.6);
        for (const u of this.U) u.uDissolve.value = k;
        this.mesh.scale.setScalar(this.size * (1 + k * 0.25));
        this.mesh.position.y += dt * 0.3 * this.size;
        this.setAlpha(1 - k * k);
        if (k >= 1) this.remove();
        break;
      }
    }

    // turn hostile once revealed
    const want = this.state === 'hunting' || this.state === 'attacking' ? 1 : 0;
    if (Math.abs(want - this.anger) > 0.01 && this.state !== 'dying') {
      this.anger += Math.sign(want - this.anger) * Math.min(Math.abs(want - this.anger), dt * 2);
      this.applyMood();
    }

    // ghostly wisps trailing off the hem
    if (ctx.fx && this.mesh.visible && this.state !== 'hidden') {
      this.wispT -= dt;
      if (this.wispT <= 0) {
        this.wispT = 0.09;
        tmp.set((Math.random() - 0.5) * 0.6, this.t.flying ? -0.5 : -0.55, (Math.random() - 0.5) * 0.6);
        this.mesh.localToWorld(tmp);
        ctx.fx.burst(tmp, this.t.rim, 1, 0.12 * Math.min(this.size, 0.5) + 0.05, Math.min(this.size * 0.18, 0.12), 0.9, 1.5);
      }
    }

    if (this.shadow) {
      const show = ctx.floorY != null && this.mesh.visible;
      this.shadow.visible = show;
      if (show) {
        const h = p.y - ctx.floorY;
        this.shadow.position.set(p.x, ctx.floorY + 0.005, p.z);
        this.shadowMat.opacity = THREE.MathUtils.clamp(0.75 - h * 0.6, 0.12, 0.6) * this.alphaNow;
      }
    }
    const fl = this.flash > 0 ? (this.flash -= dt, Math.max(0, this.flash) / 0.1) : 0;
    for (const u of this.U) u.uFlash.value = fl * 0.9;
    return signal;
  }

  reach() { return this.model && this.model.reach ? this.model.reach : 0.7 + this.size * 0.8; }

  /** Ground spirits: glide toward you at chest height, weaving side to side. */
  stalk(dt, ctx, dist) {
    const p = this.mesh.position;
    const target = tmp.copy(ctx.head).addScaledVector(ctx.fwdFlat, 0.6);
    target.y -= 0.25;
    const dir = tmp2.subVectors(target, p);
    const d = dir.length();
    dir.normalize();
    const side = tmp3.crossVectors(dir, UP).normalize().multiplyScalar(Math.sin(this.phase * 1.8) * 0.6);
    dir.add(side).normalize();
    if (this.type === 'wendigo') { this.creep(dt, ctx, dist, dir, d); return; }
    // wraiths glide in bursts, revenants advance steadily
    const surge = this.type === 'wraith' ? 0.35 + Math.pow(Math.max(0, Math.sin(this.phase * 2.4)), 3) * 1.6 : 0.9;
    p.addScaledVector(dir, this.t.speed * surge * dt);
    p.y += Math.sin(this.phase * 2) * 0.0015;
    if (ctx.floorY != null) {
      if (this.model && this.model.grounded) p.y += (ctx.floorY + this.size * 0.5 - p.y) * Math.min(1, dt * 4); // walks on the real floor
      else p.y = Math.max(p.y, ctx.floorY + this.size * 0.75);
    }
    if (dist < this.reach() || d < 0.15) { this.state = 'attacking'; this.attackCd = 0.35; }
  }

  /**
   * Wendigo: stands dead still while it is on your screen. Look away and it rushes
   * you, and every so often it blinks a stride closer in a flicker of smoke.
   */
  creep(dt, ctx, dist, dir, d) {
    const p = this.mesh.position;
    const toMe = tmp3.subVectors(p, ctx.head).normalize();
    const watched = ctx.fwd.angleTo(toMe) < 0.62 && dist < 14;
    this.unseen = watched ? 0 : (this.unseen || 0) + dt;
    this.twitch = Math.max(0, (this.twitch || 0) - dt);
    if (watched) {
      // frozen, except for the odd jerk of the head that tells you it's alive
      if (Math.random() < dt * 0.5) this.twitch = 0.12;
    } else {
      p.addScaledVector(dir.set(dir.x, 0, dir.z).normalize(), this.t.speed * dt);
      if (this.unseen > 1.1 && d > this.reach() + 0.9) {
        this.unseen = 0;
        p.addScaledVector(dir, 0.8);
        this.flash = 0.1;
        ctx.sfx.reveal(p);
        if (ctx.fx) ctx.fx.burst(p, this.t.rim, 8, 0.6, 0.12, 0.8, 0.6);
      }
    }
    if (ctx.floorY != null) p.y += (ctx.floorY + this.size * 0.5 - p.y) * Math.min(1, dt * 6);
    if (dist < this.reach()) { this.state = 'attacking'; this.attackCd = 0.25; }
  }

  /** Hide an indoor flyer until the detector finds it, like the ground spirits. */
  conceal() {
    this.state = 'hidden';
    this.anger = 0;
    this.setAlpha(0);
    this.applyMood();
  }

  /** Stick a wall creature to a real surface (point + outward normal). */
  cling(point, normal) {
    this.wall = { point: point.clone(), normal: normal.clone().normalize() };
    this.mode = 'crawl';
    this.pounceCd = 1.5 + Math.random();
    this.mesh.position.copy(point).addScaledVector(this.wall.normal, this.size * 0.25);
    this.heading = new THREE.Vector3();
  }

  /** Belly to the wall, facing where it crawls (or you, while it pounces). */
  orientOnWall(dt, ctx) {
    const n = this.wall.normal, p = this.mesh.position;
    let fwd;
    if (this.mode === 'pounce') { fwd = tmp.subVectors(ctx.head, p).normalize(); this.mesh.lookAt(ctx.head); return; }
    fwd = tmp.copy(this.heading.lengthSq() > 1e-4 ? this.heading : tmp2.subVectors(ctx.head, p));
    fwd.addScaledVector(n, -fwd.dot(n));
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 1, 0).addScaledVector(n, -n.y);
    fwd.normalize();
    const right = tmp2.crossVectors(n, fwd).normalize();
    m4.makeBasis(right, n, fwd);
    q1.setFromRotationMatrix(m4);
    this.mesh.quaternion.slerp(q1, Math.min(1, dt * 8));
  }

  /**
   * Skitter: crawls across the wall to get level with you, then leaps off it, bites,
   * and scuttles back to the wall to do it again.
   */
  skitter(dt, ctx, dist) {
    const p = this.mesh.position, n = this.wall.normal, W = this.wall.point;
    const off = this.size * 0.25;
    if (this.mode === 'crawl') {
      // the spot on the wall closest to you, zig-zagging so it is harder to hit
      const t = tmp3.copy(ctx.head).addScaledVector(n, -tmp2.subVectors(ctx.head, W).dot(n));
      t.addScaledVector(tmp2.crossVectors(n, UP).normalize(), Math.sin(this.phase * 1.3) * 0.7);
      if (ctx.floorY != null) t.y = THREE.MathUtils.clamp(t.y, ctx.floorY + 0.2, ctx.floorY + 2.3);
      t.addScaledVector(n, off);
      const step = tmp2.subVectors(t, p);
      const len = step.length();
      const burst = 0.4 + Math.pow(Math.max(0, Math.sin(this.phase * 3.1)), 2) * 1.6; // insect stop-start
      if (len > 0.02) { this.heading.copy(step).normalize(); p.addScaledVector(this.heading, Math.min(len, this.t.speed * burst * dt)); }
      this.pounceCd -= dt;
      if (this.pounceCd <= 0 && dist < 3.2) {
        this.mode = 'pounce';
        this.anchor = p.clone();
        ctx.sfx.screech(p);
      }
    } else if (this.mode === 'pounce') {
      p.addScaledVector(tmp2.subVectors(ctx.head, p).normalize(), 3.4 * dt);
      if (dist < this.reach()) {
        ctx.sfx.attack(p);
        ctx.damage(this.t.dmg, this);
        this.lunge = 0.3;
        this.mode = 'return';
      }
    } else { // back to the wall
      const step = tmp2.subVectors(this.anchor, p);
      const len = step.length();
      this.heading.copy(step).normalize();
      p.addScaledVector(this.heading, Math.min(len, 2.6 * dt));
      if (len < 0.05) { this.mode = 'crawl'; this.pounceCd = 2 + Math.random() * 1.5; }
    }
  }

  /** Flying spirits: swoop at you, strike, peel away, come back. */
  fly(dt, ctx, dist) {
    const p = this.mesh.position;
    const desired = tmp;
    if (this.retreat > 0) {
      this.retreat -= dt;
      desired.copy(this.retreatDir);
    } else {
      desired.subVectors(ctx.head, p).normalize();
      const side = tmp2.crossVectors(desired, UP).normalize();
      desired.addScaledVector(side, Math.sin(this.phase * 1.7) * 0.5);
      desired.y += Math.cos(this.phase * 1.3) * 0.25;
    }
    for (const o of ctx.creatures) {
      if (o === this || !o.alive || !o.t.flying) continue;
      const dd = p.distanceTo(o.mesh.position);
      const r = (this.size + o.size) * 0.9;
      if (dd < r && dd > 1e-4) desired.addScaledVector(tmp2.subVectors(p, o.mesh.position).normalize(), (r - dd) / r * 1.5);
    }
    desired.normalize().multiplyScalar(this.t.speed);
    this.vel.lerp(desired, Math.min(1, dt * 2.2));
    p.addScaledVector(this.vel, dt);
    if (ctx.floorY != null) p.y = Math.max(p.y, ctx.floorY + 0.4);

    if (this.retreat <= 0 && dist < 0.8 + this.size * 0.5) {
      ctx.sfx.attack(p);
      ctx.damage(this.t.dmg, this);
      this.lunge = 0.3;
      this.retreat = 1.4 + Math.random();
      this.retreatDir.subVectors(p, ctx.head).normalize();
      this.retreatDir.y = Math.abs(this.retreatDir.y) + 0.6;
      this.retreatDir.x += (Math.random() - 0.5) * 1.5;
      this.retreatDir.normalize();
    }
  }

  animate(dt) {
    const P = this.parts, ph = this.phase;
    for (const u of this.U) u.uTime.value = ph;
    if (P.mixer) {
      const rate = { hidden: 0.12, revealing: 0.3, hunting: 0.75, attacking: 1.5, dying: 0.4 }[this.state] ?? 1;
      P.mixer.update(dt * rate);
    }
    // arms hang and sway, then claw forward when attacking
    const reach = this.state === 'attacking' || this.lunge > 0 ? 1 : 0;
    P.arms.forEach((a, i) => {
      const target = -0.25 - reach * (0.9 + Math.sin(ph * 14 + i * 2) * 0.3);
      a.rotation.x += (target + Math.sin(ph * 1.5 + i) * 0.15 - a.rotation.x) * Math.min(1, dt * 8);
      a.rotation.z = Math.sin(ph * 1.2 + i * 1.7) * 0.12;
    });
    const flap = this.type === 'warden' ? 4 : 11;
    P.wings.forEach((w) => { w.rotation.z = Math.sin(ph * flap) * 0.55 * Math.sign(w.scale.x); w.rotation.y = 0.3 * Math.sign(w.scale.x); });
    if (P.jaw) {
      const open = reach || this.state === 'revealing' ? 0.06 + Math.abs(Math.sin(ph * 18)) * 0.04 : 0;
      P.jaw.position.y += ((0.37 - open) - P.jaw.position.y) * Math.min(1, dt * 12) * (this.type === 'shade' ? 0 : 1);
      P.jaw.rotation.x = open * 4;
    }
    if (P.core) P.core.scale.setScalar(0.4 + Math.sin(ph * 6) * 0.08);
    // whole body bobs like it is drifting in a current
    if (this.lunge > 0 && this.state !== 'dying') {
      this.lunge -= dt;
      const k = Math.sin(Math.max(0, this.lunge) / 0.3 * Math.PI);
      this.mesh.scale.setScalar(this.size * (1 + 0.25 * k));
    }
  }

  /** Returns true if this shot killed it. */
  hurt(dir) {
    if (!this.alive) return false;
    this.hp--;
    this.flash = 0.1;
    this.mesh.position.addScaledVector(dir, 0.08 + this.size * 0.15);
    if (this.t.flying) this.vel.addScaledVector(dir, 1.5);
    if (this.hp <= 0) {
      this.alive = false;
      this.state = 'dying';
      this.timer = 0;
      return true;
    }
    return false;
  }

  remove() {
    this.dead = true;
    this.alive = false;
    this.scene.remove(this.mesh);
    this.parts.mats.forEach(({ m }) => m.dispose());
    (this.parts.modelMats || []).forEach((m) => m.dispose());
    if (this.shadow) { this.scene.remove(this.shadow); this.shadowMat.dispose(); }
  }
}

/* ----------------------------------------------------------- portal */

/** A rift in the sky that opens, releases a queue of creatures, then closes. */
export class Portal {
  constructor(scene, pos, queue, radius = 3) {
    this.scene = scene;
    this.queue = queue;
    this.spawnTimer = 0.6;
    this.open = 0;
    this.state = 'opening';
    this.done = false;
    this.radius = radius;
    this.phase = 0;

    const g = this.group = new THREE.Group();
    g.position.copy(pos);
    const add = (o) => { g.add(o); return o; };
    this.ring = add(new THREE.Mesh(
      new THREE.TorusGeometry(radius, radius * 0.07, 12, 64),
      new THREE.MeshBasicMaterial({ color: 0xff5af5, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
    ));
    const discMat = (op) => new THREE.MeshBasicMaterial({
      map: swirlTexture(), transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.disc = add(new THREE.Mesh(new THREE.CircleGeometry(radius, 48), discMat(0.9)));
    this.disc2 = add(new THREE.Mesh(new THREE.CircleGeometry(radius * 0.8, 48), discMat(0.6)));
    this.disc2.position.z = 0.05;
    const glow = add(new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xc040ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false,
    })));
    glow.scale.setScalar(radius * 4.5);
    this.sparks = [];
    for (let i = 0; i < 14; i++) {
      const s = add(new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xaef6ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      })));
      s.userData.a = Math.random() * Math.PI * 2;
      s.userData.s = (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random());
      this.sparks.push(s);
    }
    g.scale.setScalar(0.001);
    scene.add(g);
  }

  get position() { return this.group.position; }
  get exhausted() { return this.state === 'open' && this.queue.length === 0; }

  update(dt, head, spawn) {
    this.phase += dt;
    this.group.lookAt(head);
    this.disc.rotation.z += dt * 1.6;
    this.disc2.rotation.z -= dt * 2.4;
    for (const s of this.sparks) {
      s.userData.a += dt * s.userData.s * 2;
      const r = this.radius * (1 + Math.sin(this.phase * 9 + s.userData.a * 3) * 0.06);
      s.position.set(Math.cos(s.userData.a) * r, Math.sin(s.userData.a) * r, 0.1);
      s.scale.setScalar(this.radius * (0.15 + Math.random() * 0.25));
    }
    if (this.state === 'opening') {
      this.open = Math.min(1, this.open + dt / 2.4);
      const t = this.open, c = 1.7;
      const s = 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); // ease out with overshoot
      this.group.scale.setScalar(Math.max(0.001, s));
      if (this.open >= 1) this.state = 'open';
    } else if (this.state === 'open') {
      this.ring.scale.setScalar(1 + Math.sin(this.phase * 6) * 0.03);
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.queue.length) {
        const type = this.queue.shift();
        const p = tmp.set((Math.random() - 0.5) * this.radius, (Math.random() - 0.5) * this.radius, 0.5);
        this.group.localToWorld(p);
        spawn(type, p.clone());
        this.spawnTimer = type === 'guardian' || type === 'warden' ? 1.5 : 0.3 + Math.random() * 0.45;
      }
    } else if (this.state === 'closing') {
      this.open -= dt / 1.2;
      this.group.scale.setScalar(Math.max(0.001, this.open));
      this.group.rotation.z += dt * 4;
      if (this.open <= 0) this.dispose();
    }
  }

  close() { if (this.state !== 'closing') { this.state = 'closing'; this.open = 1; } }

  dispose() {
    if (this.done) return;
    this.done = true;
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.material) o.material.dispose(); if (o.geometry && !(o instanceof THREE.Sprite)) o.geometry.dispose(); });
  }
}
