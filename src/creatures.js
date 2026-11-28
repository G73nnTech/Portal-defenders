import * as THREE from '../lib/three.module.min.js';
import { glowTexture, swirlTexture } from './fx.js';

/**
 * Creature types. Sizes are relative: indoor creatures are scaled to the room,
 * outdoor ones to the sky. Speeds are metres per second.
 */
export const TYPES = {
  crawler:  { hp: 1,  speed: 0.55, dmg: 8,  rate: 1.1, size: 1,   color: 0x38ffd0, points: 100,  flying: false },
  lurker:   { hp: 3,  speed: 0.3,  dmg: 15, rate: 1.6, size: 1.5, color: 0xb46bff, points: 250,  flying: false },
  flier:    { hp: 1,  speed: 3.2,  dmg: 6,  rate: 0,   size: 1,   color: 0xff8a3a, points: 80,   flying: true, wings: true },
  guardian: { hp: 14, speed: 1.3,  dmg: 20, rate: 0,   size: 3,   color: 0xff3a6b, points: 1000, flying: true, wings: true, crown: true },
};

// Geometry is shared by every creature; materials are per creature so each can fade on its own.
const G = {
  core: new THREE.IcosahedronGeometry(0.5, 1),
  shell: new THREE.IcosahedronGeometry(0.68, 1),
  eye: new THREE.SphereGeometry(0.2, 16, 12),
  pupil: new THREE.SphereGeometry(0.1, 12, 10),
  mouth: new THREE.CircleGeometry(0.17, 20),
  tendril: new THREE.ConeGeometry(0.07, 0.55, 5).rotateX(Math.PI).translate(0, -0.275, 0),
  spike: new THREE.ConeGeometry(0.06, 0.3, 5).translate(0, 0.15, 0),
  hit: new THREE.SphereGeometry(0.85, 10, 8),
  wing: (() => {
    const s = new THREE.Shape();
    s.moveTo(0, 0); s.lineTo(0.95, 0.35); s.lineTo(0.8, 0.05); s.lineTo(0.9, -0.2); s.lineTo(0, -0.12);
    return new THREE.ShapeGeometry(s);
  })(),
};
const hitMat = new THREE.MeshBasicMaterial({ visible: false });

function buildMesh(type) {
  const t = TYPES[type];
  const col = new THREE.Color(t.color);
  const g = new THREE.Group();
  const mats = [];
  const mat = (m) => { mats.push(m); return m; };

  const coreMat = mat(new THREE.MeshStandardMaterial({
    color: col.clone().multiplyScalar(0.35), emissive: col, emissiveIntensity: 0.8,
    roughness: 0.35, flatShading: true, transparent: true, opacity: 0.92,
  }));
  const core = new THREE.Mesh(G.core, coreMat);
  g.add(core);

  const shell = new THREE.Mesh(G.shell, mat(new THREE.MeshBasicMaterial({
    color: col, wireframe: true, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false,
  })));
  g.add(shell);

  const glow = new THREE.Sprite(mat(new THREE.SpriteMaterial({
    map: glowTexture(), color: col, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false,
  })));
  glow.scale.setScalar(2.6);
  g.add(glow);

  const eye = new THREE.Mesh(G.eye, mat(new THREE.MeshBasicMaterial({ color: 0xfff4dc, transparent: true, opacity: 1 })));
  eye.position.set(0, 0.1, 0.36);
  g.add(eye);
  const pupil = new THREE.Mesh(G.pupil, mat(new THREE.MeshBasicMaterial({ color: 0x08020e, transparent: true, opacity: 1 })));
  pupil.scale.set(0.35, 1, 0.6);
  pupil.position.set(0, 0.1, 0.54);
  g.add(pupil);

  const mouth = new THREE.Mesh(G.mouth, mat(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.9, side: THREE.DoubleSide })));
  mouth.position.set(0, -0.2, 0.47);
  mouth.scale.y = 0.15;
  g.add(mouth);

  const tendrils = [];
  const n = t.flying ? 3 : 5;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const pivot = new THREE.Object3D();
    pivot.position.set(Math.cos(a) * 0.28, -0.3, Math.sin(a) * 0.28);
    pivot.add(new THREE.Mesh(G.tendril, coreMat));
    g.add(pivot);
    tendrils.push(pivot);
  }

  const wings = [];
  if (t.wings) {
    const wingMat = mat(new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    for (const side of [1, -1]) {
      const pivot = new THREE.Object3D();
      pivot.position.set(0.3 * side, 0.08, -0.05);
      const w = new THREE.Mesh(G.wing, wingMat);
      w.scale.x = side;
      pivot.add(w);
      g.add(pivot);
      wings.push(pivot);
    }
  }

  if (t.crown) {
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(G.spike, coreMat);
      const a = (i - 2) * 0.35;
      s.position.set(Math.sin(a) * 0.4, 0.35, Math.cos(a) * 0.1);
      s.rotation.z = -a;
      g.add(s);
    }
  }

  return { group: g, mats, core, coreMat, shell, glow, mouth, tendrils, wings };
}

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmp3 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color(0xffffff);

export class Creature {
  constructor(type, pos, scale, scene) {
    this.type = type;
    this.t = TYPES[type];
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
    this.vel = new THREE.Vector3();
    this.retreatDir = new THREE.Vector3();

    this.parts = buildMesh(type);
    this.mesh = this.parts.group;
    this.size = scale * this.t.size;
    this.mesh.scale.setScalar(this.size);
    this.mesh.position.copy(pos);
    this.baseOpacity = this.parts.mats.map((m) => m.opacity);
    this.baseEmissive = this.parts.coreMat.emissive.clone();
    this.hitbox = new THREE.Mesh(G.hit, hitMat);
    this.hitbox.userData.creature = this;
    this.mesh.add(this.hitbox);
    this.scene = scene;
    scene.add(this.mesh);
    this.setAlpha(this.state === 'hidden' ? 0 : 1);
  }

  get shootable() { return this.alive && this.state !== 'hidden'; }
  get threatening() { return this.alive && (this.state === 'hunting' || this.state === 'attacking'); }

  setAlpha(a) {
    this.parts.mats.forEach((m, i) => { m.opacity = this.baseOpacity[i] * a; });
    this.mesh.visible = a > 0.01;
  }

  /** Returns how strongly the detector picks this creature up (0..1). */
  update(dt, ctx) {
    this.phase += dt;
    const p = this.mesh.position;
    const dist = p.distanceTo(ctx.head);
    let signal = 0;

    if (this.state !== 'dying') this.mesh.lookAt(ctx.head);
    this.animate(dt);

    switch (this.state) {
      case 'hidden': {
        const dir = tmp.subVectors(p, ctx.head).normalize();
        const ang = ctx.fwd.angleTo(dir);
        if (dist < 10 && ang < 0.55) signal = (1 - ang / 0.55) * Math.max(0.25, 1 - dist / 12);
        if (ang < 0.24 && dist < 10) this.reveal += dt / 0.8;
        else this.reveal = Math.max(0, this.reveal - dt * 0.4);
        this.hiddenTime += dt;
        // a faint shimmer while you are locking on
        this.setAlpha(this.reveal * (Math.random() < 0.5 ? 0.4 : 0.1));
        if (this.reveal >= 1 || this.hiddenTime > this.autoReveal) {
          this.state = 'revealing';
          this.timer = 0;
          ctx.sfx.reveal(p);
        }
        break;
      }
      case 'revealing': {
        this.timer += dt;
        const k = Math.min(1, this.timer / 0.6);
        this.setAlpha(Math.random() < 0.25 ? 0.2 : k);
        const j = (1 - k) * 0.35;
        this.mesh.scale.set(this.size * (1 + (Math.random() - 0.5) * j), this.size * (1 + (Math.random() - 0.5) * j), this.size);
        if (k >= 1) {
          this.mesh.scale.setScalar(this.size);
          this.setAlpha(1);
          this.state = 'hunting';
          ctx.sfx.screech(p);
        }
        break;
      }
      case 'hunting':
        if (this.t.flying) this.fly(dt, ctx, dist); else this.stalk(dt, ctx, dist);
        break;
      case 'attacking': {
        this.attackCd -= dt;
        if (this.attackCd <= 0) {
          this.attackCd = this.t.rate;
          this.lunge = 0.25;
          ctx.sfx.attack(p);
          ctx.damage(this.t.dmg, this);
        }
        if (dist > this.reach() * 1.6) this.state = 'hunting';
        break;
      }
      case 'dying': {
        this.timer += dt;
        const k = Math.min(1, this.timer / 0.45);
        this.mesh.scale.setScalar(this.size * (1 + k * 0.9));
        this.mesh.rotation.z += dt * 12;
        this.setAlpha(1 - k);
        if (k >= 1) this.remove();
        break;
      }
    }

    // white flash when hit, scale pulse when lunging
    if (this.flash > 0) {
      this.flash -= dt;
      this.parts.coreMat.emissive.copy(this.flash > 0 ? WHITE : this.baseEmissive);
    }
    if (this.lunge > 0 && this.state !== 'dying') {
      this.lunge -= dt;
      const k = Math.sin(Math.max(0, this.lunge) / 0.25 * Math.PI);
      this.mesh.scale.setScalar(this.size * (1 + 0.35 * k));
    }
    return signal;
  }

  reach() { return 0.7 + this.size * 0.8; }

  /** Ground creatures: float toward you at chest height, weaving side to side. */
  stalk(dt, ctx, dist) {
    const p = this.mesh.position;
    const target = tmp.copy(ctx.head).addScaledVector(ctx.fwdFlat, 0.6);
    target.y -= 0.25;
    const dir = tmp2.subVectors(target, p);
    const d = dir.length();
    dir.normalize();
    const side = tmp3.crossVectors(dir, UP).normalize().multiplyScalar(Math.sin(this.phase * 2.2) * 0.6);
    dir.add(side).normalize();
    const hop = this.type === 'crawler' ? Math.max(0, Math.sin(this.phase * 7)) : 0.5;
    p.addScaledVector(dir, this.t.speed * (0.4 + hop) * dt);
    p.y += Math.sin(this.phase * 3) * 0.002;
    if (ctx.floorY != null) p.y = Math.max(p.y, ctx.floorY + this.size * 0.55);
    if (dist < this.reach() || d < 0.15) { this.state = 'attacking'; this.attackCd = 0.35; }
  }

  /** Flying creatures: swoop at you, strike, peel away, come back. */
  fly(dt, ctx, dist) {
    const p = this.mesh.position;
    const desired = tmp;
    if (this.retreat > 0) {
      this.retreat -= dt;
      desired.copy(this.retreatDir);
    } else {
      desired.subVectors(ctx.head, p).normalize();
      // weave so swarms do not fly in a straight line
      const side = tmp2.crossVectors(desired, UP).normalize();
      desired.addScaledVector(side, Math.sin(this.phase * 1.7) * 0.5);
      desired.y += Math.cos(this.phase * 1.3) * 0.25;
    }
    // separation from the rest of the swarm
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
      this.lunge = 0.25;
      this.retreat = 1.4 + Math.random();
      this.retreatDir.subVectors(p, ctx.head).normalize();
      this.retreatDir.y = Math.abs(this.retreatDir.y) + 0.6;
      this.retreatDir.x += (Math.random() - 0.5) * 1.5;
      this.retreatDir.normalize();
    }
  }

  animate(dt) {
    const P = this.parts, ph = this.phase;
    P.shell.rotation.y += dt * 0.9;
    P.shell.rotation.x += dt * 0.35;
    P.core.scale.setScalar(1 + Math.sin(ph * 4) * 0.06);
    P.glow.material.rotation = ph * 0.5;
    P.tendrils.forEach((t, i) => { t.rotation.x = Math.sin(ph * 3 + i) * 0.45; t.rotation.z = Math.cos(ph * 2.5 + i * 1.3) * 0.35; });
    P.wings.forEach((w, i) => { w.rotation.z = (i ? -1 : 1) * Math.sin(ph * (this.type === 'guardian' ? 7 : 18)) * 0.7; });
    const open = this.state === 'attacking' || this.lunge > 0 || this.state === 'revealing' ? 0.7 + Math.sin(ph * 20) * 0.3 : 0.15;
    P.mouth.scale.y += (open - P.mouth.scale.y) * Math.min(1, dt * 12);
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
    this.parts.mats.forEach((m) => m.dispose());
  }
}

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
    // crackling arcs around the rim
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
        this.spawnTimer = type === 'guardian' ? 1.5 : 0.3 + Math.random() * 0.45;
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
