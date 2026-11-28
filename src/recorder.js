import * as THREE from '../lib/three.module.min.js';
import { occ } from './realism.js';

/**
 * Game clip recorder (max 60 s), with game sound and optionally your voice.
 *
 * In AR the phone composites the camera feed outside the page, so the game canvas
 * alone would record creatures on black. When Chrome grants WebXR "camera-access",
 * each recorded frame is rebuilt here: camera image + creatures, rendered off screen,
 * copied to a 2D canvas, with the blaster and score drawn on top. MediaRecorder turns
 * that canvas plus the mixed audio into a video file.
 */
export const MAX_SECONDS = 60;
const W = 576, H = 1024, FPS = 30;

export class Recorder {
  constructor({ renderer, scene, sfx, blaster, getHud }) {
    this.renderer = renderer;
    this.scene = scene;
    this.sfx = sfx;
    this.blaster = blaster;
    this.getHud = getHud;
    this.active = false;
    this.mic = null;
    this.clip = null;
    this.out = document.createElement('canvas');
    this.out.width = W; this.out.height = H;
    this.ctx2d = this.out.getContext('2d');
    this.flip = document.createElement('canvas');
    this.flipCtx = this.flip.getContext('2d');
    this.rt = null;
    this.recCam = new THREE.PerspectiveCamera();
    this.recCam.matrixAutoUpdate = false;
    this.recCam.matrixWorldAutoUpdate = false;
    this.camTex = new THREE.Texture();
    this.bgScene = new THREE.Scene();
    this.bgCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.bgMat = new THREE.ShaderMaterial({
      uniforms: { uCam: { value: this.camTex } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      // the camera image is already sRGB; undo it because the render target re-encodes on write
      fragmentShader: 'uniform sampler2D uCam; varying vec2 vUv; void main(){ vec3 c = texture2D(uCam, vUv).rgb; gl_FragColor = vec4(pow(c, vec3(2.2)), 1.0); }',
      depthTest: false, depthWrite: false,
    });
    this.bgScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bgMat));
    this.lastFrame = 0;
    this.gunImg = null;
    this.prepareGun();
  }

  /** The blaster artwork as an image, so it can be drawn into the clip. */
  prepareGun() {
    const svg = document.getElementById('blaster');
    if (!svg) return;
    const copy = svg.cloneNode(true);
    copy.removeAttribute('id');
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', '340'); copy.setAttribute('height', '400');
    const flash = copy.querySelector('#gun-flash');
    if (flash) flash.remove();
    const img = new Image();
    img.onload = () => { this.gunImg = img; };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(copy.outerHTML);
  }

  /** Ask for the microphone ahead of time (prompts can't appear once AR is running). */
  async enableMic() {
    if (this.mic) return true;
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      return true;
    } catch (e) {
      this.mic = null;
      return false;
    }
  }

  disableMic() {
    if (this.mic) this.mic.getTracks().forEach((t) => t.stop());
    this.mic = null;
  }

  static pickType() {
    const types = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }

  get supported() { return !!(window.MediaRecorder && this.out.captureStream); }

  start() {
    if (this.active || !this.supported) return false;
    const stream = this.out.captureStream(FPS);
    const actx = this.sfx.ctx;
    if (actx) {
      this.dest = actx.createMediaStreamDestination();
      this.sfx.master.connect(this.dest);
      if (this.mic) {
        this.micNode = actx.createMediaStreamSource(this.mic);
        this.micGain = actx.createGain();
        this.micGain.gain.value = 1.4;
        this.micNode.connect(this.micGain).connect(this.dest); // into the clip only, not the speaker
      }
      this.dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    }
    this.type = Recorder.pickType();
    this.chunks = [];
    this.mr = new MediaRecorder(stream, this.type ? { mimeType: this.type, videoBitsPerSecond: 4_000_000 } : undefined);
    this.mr.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.done = new Promise((resolve) => {
      this.mr.onstop = () => {
        const type = this.mr.mimeType || this.type || 'video/webm';
        const blob = new Blob(this.chunks, { type });
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
        this.clip = { blob, url: URL.createObjectURL(blob), name: `portal-defenders-${stamp}.${ext}`, type };
        resolve(this.clip);
      };
    });
    this.mr.start(1000);
    this.active = true;
    this.startedAt = performance.now();
    return true;
  }

  stop() {
    if (!this.active) return this.done;
    this.active = false;
    try { this.mr.stop(); } catch (e) { /* already stopped */ }
    try { this.sfx.master.disconnect(this.dest); } catch (e) { /* not connected */ }
    if (this.micNode) { this.micNode.disconnect(); this.micGain.disconnect(); this.micNode = null; }
    return this.done;
  }

  get seconds() { return this.active ? (performance.now() - this.startedAt) / 1000 : 0; }

  /**
   * Call once per frame, right after the normal render.
   * xr: { frame, view, binding, session } in AR, or null in preview mode.
   */
  capture(xr, previewCanvas) {
    if (!this.active) return;
    const now = performance.now();
    if (now - this.lastFrame < 1000 / FPS - 2) return;
    this.lastFrame = now;
    const c = this.ctx2d;

    if (xr && xr.view) {
      this.renderComposite(xr);
    } else if (previewCanvas) {
      // preview: crop the game canvas to a 9:16 frame
      const sw = previewCanvas.width, sh = previewCanvas.height;
      const scale = Math.max(W / sw, H / sh);
      c.drawImage(previewCanvas, (W - sw * scale) / 2, (H - sh * scale) / 2, sw * scale, sh * scale);
    }
    this.drawOverlay(c);
  }

  renderComposite({ frame, view, binding, session }) {
    const r = this.renderer;
    // render at the phone screen's shape (so nothing is stretched), then crop to 9:16
    const layer = session.renderState.baseLayer;
    const aspect = layer ? layer.framebufferWidth / layer.framebufferHeight : W / H;
    const rw = Math.max(2, Math.round(H * aspect / 2) * 2), rh = H;
    if (!this.rt || this.rt.width !== rw) {
      if (this.rt) this.rt.dispose();
      this.rt = new THREE.WebGLRenderTarget(rw, rh, { colorSpace: THREE.SRGBColorSpace });
      this.pixels = new Uint8Array(rw * rh * 4);
      this.image = new ImageData(new Uint8ClampedArray(this.pixels.buffer), rw, rh);
      this.flip.width = rw; this.flip.height = rh;
    }
    let haveCam = false;
    if (binding && view.camera) {
      try {
        const glTex = binding.getCameraImage(view.camera);
        if (glTex) {
          const props = r.properties.get(this.camTex);
          props.__webglTexture = glTex;
          props.__webglInit = true;
          haveCam = true;
        }
      } catch (e) { haveCam = false; }
    }
    // a plain camera with this frame's pose and lens, since the XR camera targets the phone screen
    const xrCam = r.xr.getCamera();
    const src = xrCam.cameras && xrCam.cameras.length ? xrCam.cameras[0] : xrCam;
    this.recCam.matrixWorld.copy(src.matrixWorld);
    this.recCam.matrixWorldInverse.copy(src.matrixWorldInverse);
    this.recCam.projectionMatrix.copy(src.projectionMatrix);
    this.recCam.projectionMatrixInverse.copy(src.projectionMatrixInverse);

    const prevTarget = r.getRenderTarget();
    const prevScreen = occ.uScreen.value.clone();
    const prevAuto = r.autoClear;
    r.xr.enabled = false;
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 1);
    r.clear();
    if (haveCam) { r.autoClear = false; r.render(this.bgScene, this.bgCam); }
    occ.uScreen.value.set(rw, rh);
    r.autoClear = false;
    const bg = this.scene.background;
    r.render(this.scene, this.recCam);
    this.scene.background = bg;
    r.readRenderTargetPixels(this.rt, 0, 0, rw, rh, this.pixels);
    r.setRenderTarget(prevTarget);
    r.setClearColor(0x000000, 0);
    r.autoClear = prevAuto;
    r.xr.enabled = true;
    occ.uScreen.value.copy(prevScreen);

    // render targets are stored bottom-up; flip into the clip frame
    this.flipCtx.putImageData(this.image, 0, 0);
    const c = this.ctx2d;
    const scale = Math.max(W / rw, H / rh), dw = rw * scale, dh = rh * scale;
    c.save();
    c.setTransform(1, 0, 0, -1, 0, H);
    c.drawImage(this.flip, (W - dw) / 2, (H - dh) / 2, dw, dh);
    c.restore();
    if (!haveCam) {
      c.fillStyle = 'rgba(255,255,255,0.8)';
      c.font = '600 20px system-ui, sans-serif';
      c.fillText('Camera image not available on this device', 24, 140);
    }
  }

  drawOverlay(c) {
    const hud = this.getHud();
    // blaster, kicking back when it fires
    if (this.gunImg) {
      const b = this.blaster;
      const kick = b.cd > b.fireDelay - 0.08 ? 1 : 0;
      const reload = b.busy ? Math.sin((1 - b.reloading / b.reloadTime) * Math.PI) : 0;
      const gw = W * 0.7, gh = gw * 400 / 340;
      c.save();
      c.translate(W - gw * 0.88 + kick * 8 + reload * 30, H - gh * 0.97 + kick * 12 + reload * 110);
      c.rotate(reload * -0.3 + kick * 0.03);
      c.drawImage(this.gunImg, 0, 0, gw, gh);
      c.restore();
    }
    // score strip and watermark
    c.save();
    c.fillStyle = 'rgba(0,0,0,0.35)';
    c.fillRect(0, 0, W, 64);
    c.fillStyle = '#e9f7ff';
    c.font = '800 26px system-ui, sans-serif';
    c.textBaseline = 'middle';
    c.fillText(`WAVE ${hud.wave}`, 20, 32);
    c.textAlign = 'right';
    c.fillText(`${Math.round(hud.score).toLocaleString()}`, W - 20, 32);
    c.textAlign = 'center';
    c.font = '700 15px system-ui, sans-serif';
    c.fillStyle = 'rgba(233,247,255,0.75)';
    c.fillText('PORTAL DEFENDERS', W / 2, 32);
    // crosshair
    c.strokeStyle = '#37f2ff';
    c.lineWidth = 2;
    const cx = W / 2, cy = H / 2;
    c.beginPath();
    c.moveTo(cx, cy - 20); c.lineTo(cx, cy - 8); c.moveTo(cx, cy + 8); c.lineTo(cx, cy + 20);
    c.moveTo(cx - 20, cy); c.lineTo(cx - 8, cy); c.moveTo(cx + 8, cy); c.lineTo(cx + 20, cy);
    c.stroke();
    // damage flash
    if (hud.hurt > 0.02) {
      const g = c.createRadialGradient(cx, cy, H * 0.2, cx, cy, H * 0.7);
      g.addColorStop(0, 'rgba(255,20,60,0)');
      g.addColorStop(1, `rgba(255,20,60,${(hud.hurt * 0.8).toFixed(2)})`);
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }
    c.restore();
  }
}
