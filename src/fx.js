import * as THREE from '../lib/three.module.min.js';
import { patchMaterial } from './realism.js';

let glow = null;
/** Soft round white glow, tinted per use. Shared by every sprite in the game. */
export function glowTexture() {
  if (glow) return glow;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glow = new THREE.CanvasTexture(c);
  glow.colorSpace = THREE.SRGBColorSpace;
  return glow;
}

let shadow = null;
/** Soft dark blob for contact shadows. */
export function shadowTexture() {
  if (shadow) return shadow;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.4)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  shadow = new THREE.CanvasTexture(c);
  return shadow;
}

let swirl = null;
/** Spiral texture used for the inside of a portal. */
export function swirlTexture() {
  if (swirl) return swirl;
  const s = 256, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const bg = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  bg.addColorStop(0, 'rgba(255,255,255,0.95)');
  bg.addColorStop(0.15, 'rgba(255,120,255,0.8)');
  bg.addColorStop(0.6, 'rgba(90,20,160,0.5)');
  bg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = bg;
  g.fillRect(0, 0, s, s);
  g.translate(s / 2, s / 2);
  for (let arm = 0; arm < 5; arm++) {
    g.rotate((Math.PI * 2) / 5);
    g.beginPath();
    for (let t = 0; t < 1; t += 0.01) {
      const r = t * s * 0.5, a = t * 5.5;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.strokeStyle = 'rgba(200,255,255,0.55)';
    g.lineWidth = 6;
    g.stroke();
  }
  swirl = new THREE.CanvasTexture(c);
  swirl.colorSpace = THREE.SRGBColorSpace;
  return swirl;
}

/** Particle bursts and laser tracers, pooled so nothing is allocated mid-fight. */
export class Fx {
  constructor(scene) {
    this.scene = scene;
    this.parts = [];
    for (let i = 0; i < 320; i++) {
      const m = patchMaterial(new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 0);
      const s = new THREE.Sprite(m);
      s.visible = false;
      s.userData = { vel: new THREE.Vector3(), life: 0, max: 1, size: 0.05 };
      scene.add(s);
      this.parts.push(s);
    }
    this.tracers = [];
    const geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    geo.translate(0, 0.5, 0);
    geo.rotateX(Math.PI / 2); // extends along +z from origin
    for (let i = 0; i < 8; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0x9ff8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const t = new THREE.Mesh(geo, m);
      t.visible = false;
      t.userData.life = 0;
      scene.add(t);
      this.tracers.push(t);
    }
    this.next = 0;
    this.nextT = 0;
  }

  burst(pos, color, count = 12, speed = 1.5, size = 0.05, life = 0.6, rise = 0) {
    for (let i = 0; i < count; i++) {
      const s = this.parts[this.next];
      this.next = (this.next + 1) % this.parts.length;
      s.position.copy(pos);
      s.material.color.set(color);
      s.userData.vel.set(Math.random() - 0.5, Math.random() - 0.3 + rise, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.4 + Math.random()));
      s.userData.life = s.userData.max = life * (0.6 + Math.random() * 0.6);
      s.userData.size = size * (0.6 + Math.random() * 0.8);
      s.visible = true;
    }
  }

  tracer(from, to, color = 0x9ff8ff) {
    const t = this.tracers[this.nextT];
    this.nextT = (this.nextT + 1) % this.tracers.length;
    t.position.copy(from);
    t.lookAt(to);
    t.scale.set(0.004, 0.004, from.distanceTo(to));
    t.material.color.set(color);
    t.material.opacity = 1;
    t.userData.life = 0.09;
    t.visible = true;
  }

  update(dt) {
    for (const s of this.parts) {
      if (!s.visible) continue;
      const u = s.userData;
      u.life -= dt;
      if (u.life <= 0) { s.visible = false; continue; }
      u.vel.multiplyScalar(1 - dt * 2.5);
      s.position.addScaledVector(u.vel, dt);
      const k = u.life / u.max;
      s.material.opacity = k;
      s.scale.setScalar(u.size * (0.5 + k));
    }
    for (const t of this.tracers) {
      if (!t.visible) continue;
      t.userData.life -= dt;
      if (t.userData.life <= 0) { t.visible = false; continue; }
      t.material.opacity = t.userData.life / 0.09;
    }
  }
}
