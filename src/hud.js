const $ = (id) => document.getElementById(id);

/** Thin wrapper over the HTML overlay so game code never touches the DOM directly. */
export class Hud {
  constructor() {
    this.el = {
      menu: $('menu'), hud: $('hud'), over: $('over'),
      wave: $('wave'), score: $('score'), meter: $('meter-fill'), health: $('health-fill'),
      ammo: $('ammo'), reload: $('btn-reload'), damage: $('damage'), cracks: $('cracks'),
      msg: $('message'), msgTitle: $('msg-title'), msgSub: $('msg-sub'), msgBar: $('msg-bar'), msgFill: $('msg-bar-fill'),
      crosshair: $('crosshair'), hitmark: $('hitmark'), overStats: $('over-stats'),
      tl: $('threat-left'), tr: $('threat-right'), hl: $('hint-left'), hr: $('hint-right'),
    };
    this.msgTimer = 0;
    this.dmg = 0;
    this.last = {};
  }

  screen(name) {
    this.el.menu.hidden = name !== 'menu';
    this.el.hud.hidden = name !== 'hud' && name !== 'over';
    this.el.over.hidden = name !== 'over';
  }

  set(key, value, fn) {
    if (this.last[key] === value) return;
    this.last[key] = value;
    fn(value);
  }

  stats(g, blaster) {
    this.set('wave', g.wave, (v) => { this.el.wave.textContent = v; });
    this.set('score', Math.round(g.score), (v) => { this.el.score.textContent = v.toLocaleString(); });
    this.set('health', Math.round(g.health), (v) => {
      this.el.health.style.width = v + '%';
      this.el.health.style.backgroundPosition = `${v}% 0`;
      this.el.cracks.style.opacity = v < 70 ? String(Math.min(1, (70 - v) / 50)) : '0';
    });
    this.set('ammo', blaster.busy ? -1 : blaster.ammo, (v) => {
      this.el.ammo.textContent = v < 0 ? '--' : v;
      this.el.ammo.classList.toggle('low', v >= 0 && v <= 3);
      this.el.reload.classList.toggle('busy', v < 0);
      this.el.reload.textContent = v < 0 ? 'RELOADING' : 'RELOAD';
    });
  }

  meter(v) { this.set('meter', Math.round(v * 50), (x) => { this.el.meter.style.width = (x * 2) + '%'; }); }

  /** Shows a centred message. dur 0 keeps it up until replaced. progress < 0 hides the bar. */
  message(title, sub = '', dur = 0, progress = -1) {
    this.el.msgTitle.textContent = title;
    this.el.msgSub.textContent = sub;
    this.el.msgBar.hidden = progress < 0;
    if (progress >= 0) this.el.msgFill.style.width = Math.round(progress * 100) + '%';
    this.el.msg.classList.remove('fade');
    this.msgTimer = dur;
  }

  clearMessage() { this.el.msg.classList.add('fade'); this.msgTimer = 0; }

  damage(amount) {
    this.dmg = Math.min(1, this.dmg + amount / 25);
  }

  hit(kill) {
    const h = this.el.hitmark;
    h.classList.toggle('kill', kill);
    h.classList.add('show');
    clearTimeout(this._hm);
    this._hm = setTimeout(() => h.classList.remove('show'), 90);
  }

  onTarget(v) { this.set('ont', v, (x) => this.el.crosshair.classList.toggle('on-target', x)); }

  /** side: -1 left, 1 right, 0 none. */
  threat(side) {
    this.set('threat', side, (s) => { this.el.tl.classList.toggle('on', s < 0); this.el.tr.classList.toggle('on', s > 0); });
  }
  hint(side) {
    this.set('hint', side, (s) => { this.el.hl.classList.toggle('on', s < 0); this.el.hr.classList.toggle('on', s > 0); });
  }

  gameOver(score, wave) {
    this.el.overStats.textContent = `You held out ${wave} wave${wave === 1 ? '' : 's'} and scored ${Math.round(score).toLocaleString()}.`;
    this.screen('over');
  }

  update(dt) {
    if (this.msgTimer > 0) {
      this.msgTimer -= dt;
      if (this.msgTimer <= 0) this.clearMessage();
    }
    if (this.dmg > 0) this.dmg = Math.max(0, this.dmg - dt * 1.5);
    this.set('dmg', Math.round(this.dmg * 20), (v) => { this.el.damage.style.opacity = String(v / 20); });
  }
}
