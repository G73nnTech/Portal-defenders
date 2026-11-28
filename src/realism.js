import * as THREE from '../lib/three.module.min.js';

/**
 * Things that make virtual creatures sit in the real room:
 *  - depth occlusion: the phone's depth map hides any part of a creature that is
 *    behind a real object (WebXR depth-sensing, ARCore Depth on Android)
 *  - camera grain: a little noise so rendered pixels match the camera feed
 *  - room lighting: the phone's light estimate drives our lights and ghost exposure
 * The uniforms below are shared by every creature material, so one update per frame
 * reaches all of them.
 */
export const occ = {
  uDepth: { value: null },
  uDepthOn: { value: 0 },
  uDepthFloat: { value: 0 },
  uUvM: { value: new THREE.Matrix4() },
  uScreen: { value: new THREE.Vector2(1, 1) },
  uRawToM: { value: 0.001 },
  uNear: { value: 0.01 },
  uFar: { value: 300 },
  uGrainT: { value: 0 },
  uExposure: { value: 1 },
};

export const OCC_GLSL = /* glsl */`
  uniform sampler2D uDepth;
  uniform float uDepthOn, uDepthFloat, uRawToM, uNear, uFar, uGrainT, uExposure;
  uniform mat4 uUvM;
  uniform vec2 uScreen;
  // 1 = visible, 0 = hidden behind a real surface
  float occlusion(){
    if (uDepthOn < 0.5) return 1.0;
    vec2 uv = vec2(gl_FragCoord.x / uScreen.x, 1.0 - gl_FragCoord.y / uScreen.y);
    vec2 duv = (uUvM * vec4(uv, 0.0, 1.0)).xy;
    vec4 t = texture2D(uDepth, duv);
    float real = uDepthFloat > 0.5 ? t.r * uRawToM : (t.r * 255.0 + t.g * 255.0 * 256.0) * uRawToM;
    if (real <= 0.01) return 1.0;                  // no depth reading here
    float z = gl_FragCoord.z * 2.0 - 1.0;
    float lin = 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
    return 1.0 - smoothstep(real - 0.02, real + 0.15, lin);
  }
  float grain(){ return fract(sin(dot(gl_FragCoord.xy + uGrainT * 61.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; }
`;

/** Adds occlusion and grain to a built-in three.js material (bone, horns, eyes, particles). */
export function patchMaterial(m, grainAmt = 0.06) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, occ);
    sh.fragmentShader = OCC_GLSL + sh.fragmentShader.replace(
      '#include <fog_fragment>',
      `#include <fog_fragment>
       gl_FragColor.rgb += grain() * ${grainAmt.toFixed(3)};
       gl_FragColor.a *= occlusion();`,
    );
  };
  m.customProgramCacheKey = () => 'occ' + grainAmt;
  return m;
}

/* ------------------------------------------------------------ per-frame updates */

let depthTex = null;

/** Upload this frame's depth map. Returns true when depth is active. */
export function updateDepth(frame, view, session) {
  let di = null;
  try { di = frame.getDepthInformation(view); } catch (e) { di = null; }
  if (!di) { occ.uDepthOn.value = 0; return false; }
  const float = session.depthDataFormat === 'float32';
  const w = di.width, h = di.height;
  if (!depthTex || depthTex.image.width !== w || depthTex.image.height !== h || depthTex.userData.float !== float) {
    if (depthTex) depthTex.dispose();
    const data = float ? new Float32Array(w * h) : new Uint8Array(w * h * 2);
    depthTex = new THREE.DataTexture(data, w, h, float ? THREE.RedFormat : THREE.RGFormat, float ? THREE.FloatType : THREE.UnsignedByteType);
    depthTex.magFilter = depthTex.minFilter = THREE.NearestFilter;
    depthTex.userData.float = float;
    occ.uDepth.value = depthTex;
  }
  depthTex.image.data.set(float ? new Float32Array(di.data) : new Uint8Array(di.data));
  depthTex.needsUpdate = true;
  occ.uUvM.value.fromArray(di.normDepthBufferFromNormView.matrix);
  occ.uRawToM.value = di.rawValueToMeters;
  occ.uDepthFloat.value = float ? 1 : 0;
  const layer = session.renderState.baseLayer;
  if (layer) occ.uScreen.value.set(layer.framebufferWidth, layer.framebufferHeight);
  occ.uDepthOn.value = 1;
  return true;
}

/** Real metres to the nearest surface at the centre of the screen, or 0 if unknown. */
export function depthAtCentre(frame, view) {
  try { const di = frame.getDepthInformation(view); return di ? di.getDepthInMeters(0.5, 0.5) : 0; } catch (e) { return 0; }
}

const lightDir = new THREE.Vector3();
/** Match our lights to the room's: direction, colour and brightness of the main light, plus ambient. */
export function applyLightEstimate(est, { probe, sun, hemi }) {
  if (!est) return;
  if (est.sphericalHarmonicsCoefficients) {
    probe.sh.fromArray(est.sphericalHarmonicsCoefficients);
    probe.intensity = 1;
    hemi.intensity = 0.15;
    const c = est.sphericalHarmonicsCoefficients;
    const ambient = (c[0] + c[1] + c[2]) / 3;
    occ.uExposure.value = THREE.MathUtils.clamp(0.7 + ambient * 1.2, 0.7, 1.35);
  }
  if (est.primaryLightDirection && est.primaryLightIntensity) {
    const d = est.primaryLightDirection, i = est.primaryLightIntensity;
    lightDir.set(d.x, d.y, d.z);
    sun.position.copy(lightDir.normalize().multiplyScalar(3));
    const max = Math.max(i.x, i.y, i.z, 1e-4);
    sun.color.setRGB(i.x / max, i.y / max, i.z / max);
    sun.intensity = THREE.MathUtils.clamp(max, 0.2, 3);
  }
}

export function tickGrain(t) { occ.uGrainT.value = t % 100; }
