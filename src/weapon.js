import * as THREE from '../lib/three.module.min.js';
import { glowTexture } from './fx.js';

/**
 * The detector blaster: an original design built from simple shapes.
 * It lives in "head space", so it stays in the lower right of the screen
 * wherever you point the phone.
 */
export class Blaster {
  constructor(sfx) {
    this.sfx = sfx;
    this.max = 12;
    this.ammo = this.max;
    this.cd = 0;
    this.fireDelay = 0.17;
    this.reloadTime = 1.4;
    this.reloading = 0;
    this.recoil = 0;
    this.flashT = 0;
    this.phase = 0;
    this.build();
  }

  build() {
    const g = this.group = new THREE.Group();
    const inner = this.inner = new THREE.Group();
    g.add(inner);
    const metal = new THREE.MeshStandardMaterial({ color: 0x3a4152, metalness: 0.7, roughness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15171d, metalness: 0.4, roughness: 0.6 });
    this.coilMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: 0x37f2ff, emissiveIntensity: 1.2 });
    this.cellMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: 0x37f2ff, emissiveIntensity: 2 });
    const sightMat = new THREE.MeshBasicMaterial({ color: 0xff3af2 });
    const box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); inner.add(o); return o; };

    box(0.045, 0.055, 0.17, metal, 0, 0, 0);            // body
    box(0.02, 0.012, 0.14, dark, 0, 0.034, -0.01);      // top rail
    box(0.052, 0.046, 0.06, metal, 0, 0.002, -0.1);     // front shroud
    box(0.012, 0.03, 0.075, this.cellMat, 0.028, 0, 0); // energy cell (glows with ammo)
    box(0.008, 0.008, 0.008, sightMat, 0, 0.044, 0.05); // rear sight dot
    const grip = box(0.032, 0.08, 0.036, dark, 0, -0.06, 0.05);
    grip.rotation.x = 0.32;

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.1, 12), dark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.004, -0.17);
    inner.add(barrel);
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.004, 6, 18), this.coilMat);
      c.position.set(0, 0.004, -0.145 - i * 0.022);
      inner.add(c);
    }

    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0, 0.004, -0.225);
    inner.add(this.muzzle);
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0x9ff8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.flash.scale.setScalar(0.1);
    this.flash.visible = false;
    this.muzzle.add(this.flash);

    // Lower-right of a portrait phone screen, angled in toward the crosshair.
    this.base = new THREE.Vector3(0.07, -0.105, -0.44);
    g.scale.setScalar(0.85);
    g.position.copy(this.base);
    g.rotation.y = 0.07;
  }

  /** true = fired, 'empty' = out of ammo, false = still cooling down or reloading */
  fire() {
    if (this.reloading > 0 || this.cd > 0) return false;
    if (this.ammo <= 0) { this.sfx.empty(); this.cd = 0.25; return 'empty'; }
    this.ammo--;
    this.cd = this.fireDelay;
    this.recoil = 1;
    this.flashT = 0.05;
    this.sfx.shot();
    if (navigator.vibrate) navigator.vibrate(20);
    return true;
  }

  reload() {
    if (this.reloading > 0 || this.ammo === this.max) return;
    this.reloading = this.reloadTime;
    this.sfx.reload();
  }

  get busy() { return this.reloading > 0; }

  muzzleWorld(out) { return this.muzzle.getWorldPosition(out); }

  update(dt) {
    this.phase += dt;
    this.cd = Math.max(0, this.cd - dt);
    this.recoil = Math.max(0, this.recoil - dt * 7);
    let tilt = 0;
    if (this.reloading > 0) {
      this.reloading -= dt;
      const p = 1 - Math.max(0, this.reloading) / this.reloadTime;
      tilt = Math.sin(p * Math.PI);
      this.cellMat.emissiveIntensity = p > 0.5 ? (p - 0.5) * 4 : 0.05;
      if (this.reloading <= 0) { this.reloading = 0; this.ammo = this.max; }
    } else {
      this.cellMat.emissiveIntensity = 0.15 + 2 * (this.ammo / this.max);
    }
    const r = this.recoil;
    this.inner.position.set(
      Math.sin(this.phase * 1.3) * 0.002,
      Math.sin(this.phase * 2.1) * 0.002 - tilt * 0.06,
      r * 0.03,
    );
    this.inner.rotation.set(r * 0.18 - tilt * 0.7, 0, tilt * 0.6);
    this.coilMat.emissiveIntensity = 1.2 + r * 4;
    this.flashT -= dt;
    this.flash.visible = this.flashT > 0;
    if (this.flash.visible) { this.flash.material.rotation = Math.random() * 6; this.flash.scale.setScalar(0.07 + Math.random() * 0.06); }
  }
}
