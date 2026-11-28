/**
 * The blaster. Its artwork is the SVG in index.html (#blaster), pinned to the
 * lower right of the screen like a first-person shooter. This class owns the
 * firing rules (ammo, fire rate, reload) and drives the artwork's animations.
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
    this.el = document.getElementById('blaster');
    this.channel = document.getElementById('gun-channel');
    this.cell = document.getElementById('gun-cell');
    this.tip = document.getElementById('gun-tip');
    this.cellLen = this.cell ? parseFloat(this.cell.dataset.len) : 0;
    this.lastAmmo = -1;
  }

  _restart(cls) {
    if (!this.el) return;
    this.el.classList.remove(cls);
    void this.el.getBoundingClientRect(); // restart the CSS animation
    this.el.classList.add(cls);
  }

  /** true = fired, 'empty' = out of ammo, false = still cooling down or reloading */
  fire() {
    if (this.reloading > 0 || this.cd > 0) return false;
    if (this.ammo <= 0) { this.sfx.empty(); this.cd = 0.25; return 'empty'; }
    this.ammo--;
    this.cd = this.fireDelay;
    this.sfx.shot();
    this._restart('fire');
    if (navigator.vibrate) navigator.vibrate(20);
    return true;
  }

  reload() {
    if (this.reloading > 0 || this.ammo === this.max) return;
    this.reloading = this.reloadTime;
    this.sfx.reload();
    this.el && this.el.classList.remove('fire');
    this._restart('reloading');
  }

  get busy() { return this.reloading > 0; }

  /** Screen position (CSS pixels) of the barrel tip, where tracers start. */
  tipScreen() {
    if (!this.tip) return { x: window.innerWidth * 0.62, y: window.innerHeight * 0.7 };
    const r = this.tip.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  update(dt) {
    this.cd = Math.max(0, this.cd - dt);
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        this.reloading = 0;
        this.ammo = this.max;
        this.el && this.el.classList.remove('reloading');
      }
    }
    const shown = this.reloading > 0 ? 0 : this.ammo;
    if (shown !== this.lastAmmo && this.cell) {
      this.lastAmmo = shown;
      const k = shown / this.max;
      this.cell.style.strokeDashoffset = String(this.cellLen * (1 - k));
      this.channel.style.opacity = String(0.2 + 0.8 * k);
    }
  }
}
