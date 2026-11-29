import * as THREE from '../lib/three.module.min.js';
import { GLTFLoader } from '../lib/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from '../lib/jsm/utils/SkeletonUtils.js';
import { occ, OCC_GLSL } from './realism.js';

/**
 * Realistic creature models (CC BY 4.0, see assets/licenses). Each is normalised
 * to 1 unit tall, centred on the origin and turned to face +Z, so game code can
 * scale it to metres and point it at the player.
 */
const SOURCES = {
  hag:    { url: 'assets/models/hooded-horror.glb', turn: 0 },
  skull:  { url: 'assets/models/skull.glb',         turn: Math.PI },
  reaper: { url: 'assets/models/winged-reaper.glb', turn: -Math.PI / 2 },
  wendigo: { url: 'assets/models/wendigo.glb',     turn: 0 },
  insect:  { url: 'assets/models/insectoid.glb',   turn: 0, meshBounds: true, hold: /^Pelvis/ },
  bat:     { url: 'assets/models/bat.glb',         turn: 0, meshBounds: true, hold: /^Null/, holdTurn: true, basis: [[0, 0, -1], [1, 0, 0], [0, -1, 0]] }, // pin the flight path and roll the rig so it flies level, head first along +Z
};

const templates = {};
let loading = null;

export function loadModels(onProgress) {
  if (loading) return loading;
  const loader = new GLTFLoader();
  const names = Object.keys(SOURCES);
  let done = 0;
  loading = Promise.all(names.map((name) => new Promise((resolve) => {
    loader.load(SOURCES[name].url, (gltf) => {
      templates[name] = prepare(gltf, SOURCES[name]);
      onProgress && onProgress(++done / names.length);
      resolve();
    }, undefined, (err) => {
      console.warn('model failed', name, err);
      onProgress && onProgress(++done / names.length);
      resolve(); // the procedural creature is used instead
    });
  })));
  return loading;
}

export const hasModel = (name) => !!templates[name];

function prepare(gltf, src) {
  const root = gltf.scene;
  // some clips carry the whole body along a path; pin those nodes so it animates in place
  if (src.hold) gltf.animations.forEach((clip) => clip.tracks.forEach((t) => {
    if (!src.hold.test(t.name)) return;
    const n = t.name.endsWith('.position') ? 3 : t.name.endsWith('.quaternion') && src.holdTurn ? 4 : 0;
    for (let i = n; n && i < t.values.length; i++) t.values[i] = t.values[i % n];
  }));
  if (src.basis) {
    const [x, y, z] = src.basis.map((v) => new THREE.Vector3(...v));
    root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  } else root.rotation.y = src.turn;
  root.updateMatrixWorld(true);
  // measure using bones when skinned (skinned bounds are unreliable), otherwise the meshes
  const box = new THREE.Box3();
  let bones = 0;
  if (gltf.animations.length) {
    const mixer = new THREE.AnimationMixer(root);
    mixer.clipAction(gltf.animations[0]).play();
    mixer.update(0.01);
    root.updateMatrixWorld(true);
  }
  root.traverse((n) => { if (n.isBone) { box.expandByPoint(n.getWorldPosition(new THREE.Vector3())); bones++; } });
  if (src.meshBounds) box.setFromObject(root, true); // skinned vertices, for rigs whose bones sit away from the mesh
  else if (bones) {
    const s = box.getSize(new THREE.Vector3());
    box.expandByVector(new THREE.Vector3(s.y * 0.08, s.y * 0.08, s.y * 0.08)); // bones stop short of the skin
  } else box.setFromObject(root, true);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const wrap = new THREE.Group();
  const k = 1 / size.y;
  root.position.sub(centre).multiplyScalar(1); // centre in model units
  const inner = new THREE.Group();
  inner.scale.setScalar(k);
  inner.add(root);
  wrap.add(inner);
  return { scene: wrap, animations: gltf.animations, skinned: bones > 0, unit: size.y };
}

/* ------------------------------------------------------------ ghost look for real models */

/**
 * Keeps the model's own textures and lighting, then adds: a cold glowing rim, partial
 * see-through, flicker, camera grain, depth occlusion and a burn-away dissolve.
 */
function ghostify(m, rimHex, opts) {
  const u = {
    uRim: { value: new THREE.Color(rimHex) }, uOpacity: { value: 1 }, uDissolve: { value: 0 }, uFlash: { value: 0 },
    uTime: { value: 0 }, uSee: { value: opts.see }, uDarken: { value: opts.darken },
  };
  m.transparent = true;
  m.depthWrite = true;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, occ, u);
    sh.vertexShader = 'varying vec3 vGhostP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vGhostP = position;');
    sh.fragmentShader = `
      varying vec3 vGhostP;
      uniform vec3 uRim; uniform float uOpacity, uDissolve, uFlash, uTime, uSee, uDarken;
      ${OCC_GLSL}
      float gHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float gNoise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(gHash(i), gHash(i + vec3(1,0,0)), f.x), mix(gHash(i + vec3(0,1,0)), gHash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(gHash(i + vec3(0,0,1)), gHash(i + vec3(1,0,1)), f.x), mix(gHash(i + vec3(0,1,1)), gHash(i + vec3(1,1,1)), f.x), f.y), f.z); }
    ` + sh.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
      {
        vec3 gp = vGhostP * ${opts.noiseScale.toFixed(4)};
        float n = gNoise(gp * 6.0 + vec3(0.0, uTime * 0.6, 0.0));
        if (n < uDissolve) discard;
        float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.0);
        gl_FragColor.rgb *= uDarken;
        gl_FragColor.rgb += uRim * fres * ${opts.rim.toFixed(3)} + vec3(uFlash);
        float burn = uDissolve > 0.0 ? 1.0 - smoothstep(uDissolve, uDissolve + 0.12, n) : 0.0;
        gl_FragColor.rgb += uRim * burn * 2.5;
        gl_FragColor.rgb += grain() * 0.05;
        float flicker = 0.85 + 0.15 * gNoise(vec3(uTime * 7.0, 0.0, 0.0));
        float smoke = gNoise(gp * 2.5 - vec3(0.0, uTime * 0.4, 0.0));
        float a = mix(1.0, uSee * (0.6 + smoke * 0.6), 1.0 - fres * 0.7);
        gl_FragColor.a *= clamp(a, 0.0, 1.0) * uOpacity * flicker * occlusion();
      }`);
  };
  m.customProgramCacheKey = () => 'ghostmodel' + opts.noiseScale + '_' + opts.rim;
  m.userData.ghost = u;
  return m;
}

/**
 * A fresh, independently animated copy of a model.
 * Returns { group, ghosts: [uniform sets], mats, mixer, actions, head }.
 */
export function instance(name, rimHex, opts = {}) {
  const t = templates[name];
  if (!t) return null;
  const o = Object.assign({ see: 0.75, darken: 0.85, rim: 0.9, noiseScale: 1.5 / t.unit }, opts);
  const group = t.skinned ? SkeletonUtils.clone(t.scene) : t.scene.clone(true);
  const ghosts = [], mats = [];
  let head = null;
  group.traverse((n) => {
    if (n.isBone && !head && /head/i.test(n.name)) head = n;
    if (!n.isMesh) return;
    n.frustumCulled = false; // skinned bounds do not follow the animation
    const list = Array.isArray(n.material) ? n.material : [n.material];
    const cloned = list.map((m) => {
      const c = ghostify(m.clone(), rimHex, o);
      ghosts.push(c.userData.ghost);
      mats.push(c);
      return c;
    });
    n.material = Array.isArray(n.material) ? cloned : cloned[0];
  });
  let mixer = null; const actions = {};
  if (t.animations.length) {
    mixer = new THREE.AnimationMixer(group);
    t.animations.forEach((clip) => { actions[clip.name] = mixer.clipAction(clip); });
  }
  return { group, ghosts, mats, mixer, actions, head };
}
