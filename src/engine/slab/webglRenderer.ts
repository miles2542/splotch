import { computeHomogeneityFromRgba, computePaintMassFromRgba } from './slabMath';
import type {
  ColorHomogeneityStats,
  DabPlacement,
  KnifeStrokeParams,
  PaintMassStats,
  ReadonlyRgbTuple,
  SlabRenderer,
  SlabRendererSnapshot,
  SlabSampleStats,
  TossHalfCutPlan,
  WebGLCapabilitiesInfo,
} from './types';

interface WebGLSnapshot extends SlabRendererSnapshot {
  readonly backend: 'webgl2';
  readonly epoch: number;
  readonly halfFloat: boolean;
  colorTex: WebGLTexture | null;
  heightTex: WebGLTexture | null;
}

const HOMOGENEITY_SAMPLE_SIZE = 32;
const CLEAR_COLOR_ZERO = new Float32Array([0, 0, 0, 0]);
const CLEAR_HEIGHT_NEUTRAL = new Float32Array([0, 0.5, 0, 0]);

const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  float x = float((gl_VertexID & 1) << 2) - 1.0;
  float y = float((gl_VertexID & 2) << 1) - 1.0;
  vUv = vec2(x, y) * 0.5 + 0.5;
  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;

const NOISE_GLSL = `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  v += 0.65 * vnoise(p);
  v += 0.35 * vnoise(p * 2.07 + vec2(17.3, 9.2));
  return v;
}
`;

const DAB_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;
uniform vec2 uCenter;
uniform float uRadius;
uniform vec3 uColor;
uniform float uSeed;
uniform float uAspect;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outHeight;

${NOISE_GLSL}

void main() {
  vec4 prevColor = texture(uColorTex, vUv);
  vec4 prevHeight = texture(uHeightTex, vUv);

  vec2 d = vUv - uCenter;
  d.x *= uAspect;
  float dist = length(d);
  float theta = dist > 1e-5 ? atan(d.y, d.x) : 0.0;

  // Soft, organic heavy-body acrylic mound silhouette (no rigid polygons or spiral stamps)
  vec2 dir = dist > 1e-5 ? d / dist : vec2(1.0, 0.0);
  float edgeNoise = fbm2(dir * 1.45 + vec2(uSeed * 13.7, uSeed * 7.3)) - 0.5;
  float eccentricity = 0.055 * sin(theta * 2.0 + uSeed * 6.28318);
  float wobble = 1.0 + edgeNoise * 0.22 + eccentricity;
  float r = max(0.001, uRadius * wobble);
  float normDist = dist / r;

  if (normDist >= 1.15) {
    outColor = prevColor;
    outHeight = prevHeight;
    return;
  }

  // Crisp heavy-body acrylic mound with plump rolled margin and strict interior opacity
  float mask = 1.0 - smoothstep(0.90, 1.0, normDist);
  float domeBase = max(0.0, 1.0 - normDist * normDist);
  float dome = domeBase > 1e-5 ? pow(domeBase, 0.58) : 0.0;

  vec2 peakDir = vec2(cos(uSeed * 6.28318), sin(uSeed * 6.28318));
  vec2 localP = d / r;
  vec2 peakDelta = localP - peakDir * 0.16;
  float squeezedCrown = 0.25 * exp(-dot(peakDelta, peakDelta) * 5.2);
  float softFold = 0.06 * (fbm2(localP * 2.4 + vec2(uSeed * 9.1, uSeed * 4.3)) - 0.5) * dome;
  float rolledRim = 0.09 * exp(-pow((normDist - 0.78) * 5.2, 2.0));
  float dabHeight = (dome * 0.84 + squeezedCrown + rolledRim + softFold) * mask;
  float crownRelief = 0.5 + (fbm2(localP * 6.0 + vec2(uSeed * 5.3, uSeed * 8.1)) - 0.5) * 0.18 * dome;

  // Fresh acrylic mound sits thickly atop existing paint while preserving strict opaque body
  float blendW = smoothstep(0.08, 0.72, mask);
  vec3 nextRgb = mix(prevColor.rgb, uColor, prevColor.a < 0.05 ? 1.0 : blendW * 0.96);
  float nextAlpha = max(prevColor.a, mask);

  float nextH = max(prevHeight.r, dabHeight) + min(prevHeight.r, dabHeight) * 0.24;
  float nextMicro = mix(prevHeight.g, crownRelief, blendW);
  float nextStir = mix(prevHeight.b, 0.0, blendW * 0.92);
  float nextWet = max(prevHeight.a, mask);

  outColor = vec4(nextRgb, clamp(nextAlpha, 0.0, 1.0));
  outHeight = vec4(clamp(nextH, 0.0, 1.4), clamp(nextMicro, 0.0, 1.0), clamp(nextStir, 0.0, 1.0), clamp(nextWet, 0.0, 1.0));
}
`;

const STROKE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;
uniform vec2 uP0;
uniform vec2 uP1;
uniform float uBladeWidth;
uniform float uSpeed;
uniform vec3 uTargetColor;
uniform float uHasTarget;
uniform float uPullStrength;
uniform float uMixProgress;
uniform float uAspect;
uniform float uPressure;
uniform vec2 uTexelSize;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outHeight;

${NOISE_GLSL}

void main() {
  vec4 currColor = texture(uColorTex, vUv);
  vec4 currHeight = texture(uHeightTex, vUv);

  vec2 seg = uP1 - uP0;
  vec2 segAspect = vec2(seg.x * uAspect, seg.y);
  float segLen = length(segAspect);
  if (segLen < 1e-5) {
    outColor = currColor;
    outHeight = currHeight;
    return;
  }

  vec2 dirAspect = segAspect / segLen;
  vec2 perpAspect = vec2(-dirAspect.y, dirAspect.x);

  vec2 rel = vUv - uP0;
  vec2 relAspect = vec2(rel.x * uAspect, rel.y);

  float along = dot(relAspect, dirAspect);
  float clampedAlong = clamp(along, 0.0, segLen);
  float perp = dot(relAspect, perpAspect);
  float absPerp = abs(perp);

  float halfW = max(0.012, uBladeWidth * 0.5);
  float endDist = abs(along - clampedAlong);
  float radial = length(vec2(endDist, max(0.0, absPerp - halfW * 0.72)));

  if (radial > halfW * 1.48) {
    outColor = currColor;
    outHeight = currHeight;
    return;
  }

  float bladeMask = 1.0 - smoothstep(halfW * 0.18, halfW * 1.12, radial);
  float perpNorm = clamp(perp / halfW, -1.35, 1.35);
  float endFade = 1.0 - smoothstep(0.0, halfW * 0.85, endDist);

  // Smooth Poiseuille shear + gentle swirl curl stretches pigments into lush curved marbled ribbons
  float shearProfile = 1.0 - 0.34 * clamp(perpNorm * perpNorm, 0.0, 1.0);
  float speedFactor = clamp(uSpeed * 1.45, 0.35, 1.65);
  float advectDist = min(segLen * 0.84, halfW * 1.05) * bladeMask * speedFactor * shearProfile;
  float curl = sin(clamp(perpNorm, -1.0, 1.0) * 3.14159265) * 0.20 * bladeMask;
  float safeAspect = max(0.001, uAspect);
  vec2 offsetAspect = -dirAspect * advectDist + perpAspect * (advectDist * curl);
  vec2 sampleUv = clamp(vUv + vec2(offsetAspect.x / safeAspect, offsetAspect.y), 0.001, 0.999);

  vec4 advColor = texture(uColorTex, sampleUv);
  vec4 advHeight = texture(uHeightTex, sampleUv);

  // Gentle 2-tap transverse ribbon diffusion keeps marbled streaks creamy instead of aliased
  vec2 perpUv = vec2(perpAspect.x / safeAspect, perpAspect.y) * max(uTexelSize.x, uTexelSize.y) * 1.25;
  vec4 advSideA = texture(uColorTex, clamp(sampleUv + perpUv, 0.001, 0.999));
  vec4 advSideB = texture(uColorTex, clamp(sampleUv - perpUv, 0.001, 0.999));
  float sideW = (step(0.02, advSideA.a) + step(0.02, advSideB.a)) * 0.14;
  vec3 smoothAdvRgb = advColor.rgb;
  if (sideW > 0.01 && advColor.a > 0.02) {
    vec3 sideAvg = (advSideA.rgb * step(0.02, advSideA.a) + advSideB.rgb * step(0.02, advSideB.a))
      / max(1.0, step(0.02, advSideA.a) + step(0.02, advSideB.a));
    smoothAdvRgb = mix(advColor.rgb, sideAvg, sideW * bladeMask);
  }

  // Mass-conserving semi-Lagrangian advection: pushes paint forward in the stroke direction
  // while cleanly pulling/retracting the trailing edge instead of stretching outward forever.
  float moveFactor = clamp(segLen / max(0.008, halfW * 0.42), 0.18, 1.0);
  float carryColor = bladeMask * clamp(0.76 * uPressure, 0.45, 0.90) * step(0.12, advColor.a);
  float advectAlphaW = bladeMask * clamp(0.56 * uPressure, 0.34, 0.76) * moveFactor;
  float carriedAlpha = mix(currColor.a, advColor.a, advectAlphaW);

  // Strict cohesive paint-boundary snap: prevents interior semi-transparent 0.15-0.85 wash
  // where the slab background could bleed through and shift perceived pigment color,
  // while staying non-erosive across multi-pass swirls (upper area cap handled by surface tension).
  float snappedAlpha = smoothstep(0.24, 0.44, carriedAlpha);
  float nextAlpha = mix(currColor.a, snappedAlpha, bladeMask);

  vec3 smearedRgb = currColor.a < 0.12
    ? smoothAdvRgb
    : mix(currColor.rgb, smoothAdvRgb, carryColor);

  // Organic low-frequency marbling convergence toward analytical Kubelka-Munk target color
  if (uHasTarget > 0.5 && nextAlpha > 0.12) {
    float organicMarble = 0.60 + 0.40 * fbm2(vec2(perpNorm * 1.5, along * 4.5));
    float pull = clamp(bladeMask * uPullStrength * (0.20 + 0.80 * uMixProgress) * organicMarble, 0.0, 0.82);
    smearedRgb = mix(smearedRgb, uTargetColor, pull);
  }

  // Heavy-body impasto heightfield: crisp 8-tap relaxation preserves bold oil ridges
  vec2 hStep = uTexelSize * 1.15;
  float hL  = texture(uHeightTex, clamp(sampleUv + vec2(-hStep.x,  0.0),     0.001, 0.999)).r;
  float hR  = texture(uHeightTex, clamp(sampleUv + vec2( hStep.x,  0.0),     0.001, 0.999)).r;
  float hD  = texture(uHeightTex, clamp(sampleUv + vec2( 0.0,     -hStep.y), 0.001, 0.999)).r;
  float hU  = texture(uHeightTex, clamp(sampleUv + vec2( 0.0,      hStep.y), 0.001, 0.999)).r;
  float hDL = texture(uHeightTex, clamp(sampleUv + vec2(-hStep.x, -hStep.y), 0.001, 0.999)).r;
  float hDR = texture(uHeightTex, clamp(sampleUv + vec2( hStep.x, -hStep.y), 0.001, 0.999)).r;
  float hUL = texture(uHeightTex, clamp(sampleUv + vec2(-hStep.x,  hStep.y), 0.001, 0.999)).r;
  float hUR = texture(uHeightTex, clamp(sampleUv + vec2( hStep.x,  hStep.y), 0.001, 0.999)).r;
  float relaxedAdvH = (advHeight.r * 2.5 + (hL + hR + hD + hU) * 1.0 + (hDL + hDR + hUL + hUR) * 0.625) / 9.0;

  float cL = texture(uHeightTex, clamp(vUv + vec2(-hStep.x, 0.0), 0.001, 0.999)).r;
  float cR = texture(uHeightTex, clamp(vUv + vec2( hStep.x, 0.0), 0.001, 0.999)).r;
  float cD = texture(uHeightTex, clamp(vUv + vec2( 0.0, -hStep.y), 0.001, 0.999)).r;
  float cU = texture(uHeightTex, clamp(vUv + vec2( 0.0,  hStep.y), 0.001, 0.999)).r;
  float localRelaxH = (currHeight.r * 2.5 + cL + cR + cD + cU) / 6.5;

  float baseH = mix(currHeight.r, localRelaxH, bladeMask * 0.30);
  float carvedH = mix(baseH, relaxedAdvH, advectAlphaW * 0.84);
  float paintPresence = smoothstep(0.28, 0.56, nextAlpha);

  // Sculptural heavy-body blade pass: concave sweep + crisp directional steel-edge striations
  float bladeDish = 0.89 + 0.10 * clamp(perpNorm * perpNorm, 0.0, 1.0);
  float broadWave = sin(perpNorm * 2.4 + fbm2(vUv * 4.8) * 1.9) * 0.036;
  float targetKnifeH = clamp(carvedH * (bladeDish + broadWave), 0.24, 1.22);

  // Bold rolled paint berms along the knife edges for authentic heavy-body thickness
  float edgeBerm = exp(-pow((abs(perpNorm) - 0.84) / 0.30, 2.0)) * endFade;
  float bermHeadroom = clamp(1.22 - carvedH, 0.0, 1.0);
  float nextH = mix(carvedH, targetKnifeH, bladeMask * 0.42 * paintPresence);
  nextH += edgeBerm * 0.115 * bermHeadroom * paintPresence;
  nextH *= paintPresence;

  // Directional knife-blade micro-striations carved into fine-height channel (h.g)
  float bladeGroove = sin(perpNorm * 13.5 + fbm2(vec2(perpNorm * 3.2, along * 5.2)) * 2.1) * 0.24;
  float fineGrain = (fbm2(vec2(perpNorm * 11.5, along * 2.4)) - 0.5) * 0.22;
  float targetMicro = clamp(0.5 + (bladeGroove + fineGrain) * (0.55 + 0.45 * clamp(uSpeed, 0.2, 1.4)), 0.08, 0.92);
  float advMicro = mix(currHeight.g, advHeight.g, advectAlphaW * 0.7);
  float nextMicro = mix(0.5, mix(advMicro, targetMicro, bladeMask * 0.58), paintPresence);
  float nextStir = clamp(max(currHeight.b, advHeight.b * 0.92) + bladeMask * 0.16 * paintPresence, 0.0, 1.0) * paintPresence;
  float nextWet = max(currHeight.a * paintPresence, bladeMask * paintPresence);

  outColor = vec4(smearedRgb, clamp(nextAlpha, 0.0, 1.0));
  outHeight = vec4(clamp(nextH, 0.0, 1.38), clamp(nextMicro, 0.0, 1.0), nextStir, clamp(nextWet, 0.0, 1.0));
}
`;

const TOSS_HALF_COMMIT_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;
uniform float uCutAxis;   // 0.0 = vertical cut along X, 1.0 = horizontal cut along Y
uniform float uCutPos;    // cut coordinate in WebGL UV space [0, 1]
uniform float uKeepSign;  // -1.0 = keep coord <= uCutPos, +1.0 = keep coord >= uCutPos
uniform float uCutSeed;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outHeight;

${NOISE_GLSL}

void main() {
  vec4 c = texture(uColorTex, vUv);
  vec4 h = texture(uHeightTex, vUv);

  float coord = uCutAxis < 0.5 ? vUv.x : vUv.y;
  float perpCoord = uCutAxis < 0.5 ? vUv.y : vUv.x;
  float wobble = (
    sin(perpCoord * 19.0 + uCutSeed * 6.28318) * 0.55 +
    (fbm2(vec2(perpCoord * 9.0, uCutSeed * 11.3)) - 0.5) * 0.90
  ) * 0.006;

  // Positive signedKeep = kept side, negative = discarded side
  float signedKeep = (coord - (uCutPos + wobble)) * uKeepSign;
  float keepMask = smoothstep(-0.004, 0.005, signedKeep);
  if (keepMask <= 0.001) {
    outColor = vec4(0.0);
    outHeight = vec4(0.0, 0.5, 0.0, 0.0);
    return;
  }

  // Crisp raised impasto edge bead right along the palette knife lift seam
  float cutBead = exp(-pow((signedKeep - 0.012) / 0.011, 2.0)) * smoothstep(0.12, 0.42, c.a);
  float nextH = clamp(h.r + cutBead * 0.28, 0.0, 1.4);
  float nextMicro = clamp(h.g + cutBead * 0.14, 0.0, 1.0);

  outColor = vec4(c.rgb, c.a * keepMask);
  outHeight = vec4(nextH * keepMask, mix(0.5, nextMicro, keepMask), h.b * keepMask, h.a * keepMask);
}
`;

const SURFACE_TENSION_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;
uniform vec2 uCentroid;
uniform vec2 uTexelSize;
uniform float uStrength;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outHeight;

void main() {
  vec4 c = texture(uColorTex, vUv);
  vec4 h = texture(uHeightTex, vUv);

  if (c.a < 0.02) {
    outColor = vec4(0.0);
    outHeight = vec4(0.0, 0.5, 0.0, 0.0);
    return;
  }

  // Retract only the outermost thin perimeter fringe toward the puddle centroid
  vec2 stepUv = uTexelSize * (1.8 + 4.2 * clamp(uStrength, 0.0, 1.0));
  float aL = texture(uColorTex, clamp(vUv + vec2(-stepUv.x, 0.0), 0.001, 0.999)).a;
  float aR = texture(uColorTex, clamp(vUv + vec2( stepUv.x, 0.0), 0.001, 0.999)).a;
  float aD = texture(uColorTex, clamp(vUv + vec2(0.0, -stepUv.y), 0.001, 0.999)).a;
  float aU = texture(uColorTex, clamp(vUv + vec2(0.0,  stepUv.y), 0.001, 0.999)).a;
  float minNeighA = min(min(aL, aR), min(aD, aU));

  // Interior pixels (fully surrounded by opaque paint) stay 100% untouched and opaque
  if (minNeighA >= 0.72) {
    outColor = vec4(c.rgb, 1.0);
    outHeight = h;
    return;
  }

  // Pull outer fringe slightly inward along the radial vector away from centroid
  vec2 fromCenter = vUv - uCentroid;
  float distC = length(fromCenter);
  vec2 outward = distC > 1e-4 ? fromCenter / distC : vec2(1.0, 0.0);
  vec2 outerUv = clamp(vUv + outward * stepUv, 0.001, 0.999);
  float outerA = texture(uColorTex, outerUv).a;

  // Perimeter pixel facing empty slab retracts cleanly; inner rim thickens slightly
  float keepA = smoothstep(0.35, 0.62, mix(c.a, outerA, clamp(uStrength * 0.92, 0.25, 0.95)));
  if (keepA <= 0.01) {
    outColor = vec4(0.0);
    outHeight = vec4(0.0, 0.5, 0.0, 0.0);
    return;
  }

  float rimThick = (1.0 - minNeighA) * 0.045 * clamp(uStrength, 0.0, 1.0);
  outColor = vec4(c.rgb, keepA);
  outHeight = vec4(clamp(h.r + rimThick, 0.0, 1.38), h.g, h.b, h.a);
}
`;

const FINISH_BLEND_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;
uniform vec3 uTargetColor;
uniform float uBlendStep;
uniform float uHeightSmooth;
uniform vec2 uTexelSize;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outHeight;

void main() {
  vec4 c = texture(uColorTex, vUv);
  vec4 h = texture(uHeightTex, vUv);

  if (c.a < 0.01) {
    outColor = c;
    outHeight = h;
    return;
  }

  float stepClamped = clamp(uBlendStep, 0.0, 1.0);
  // Converge paint color smoothly to exact analytical Kubelka-Munk target color
  vec3 nextRgb = mix(c.rgb, uTargetColor, stepClamped);

  float hs = clamp(uHeightSmooth, 0.0, 1.0);
  if (hs > 0.001) {
    // Gently smooth height spikes into a creamy blended puddle while retaining soft edges
    float hL = texture(uHeightTex, vUv - vec2(uTexelSize.x, 0.0)).r;
    float hR = texture(uHeightTex, vUv + vec2(uTexelSize.x, 0.0)).r;
    float hD = texture(uHeightTex, vUv - vec2(0.0, uTexelSize.y)).r;
    float hU = texture(uHeightTex, vUv + vec2(0.0, uTexelSize.y)).r;
    float avgH = (h.r * 2.0 + hL + hR + hD + hU) / 6.0;

    float nextH = mix(h.r, avgH, hs * 0.45);
    float nextMicro = mix(h.g, 0.5, hs * 0.72);
    outHeight = vec4(nextH, nextMicro, 1.0, max(h.a, 0.88));
  } else {
    // Preserve oil impasto ridge height, micro-texture, and wet specular sheen verbatim
    outHeight = vec4(h.r, h.g, max(h.b, stepClamped), h.a);
  }

  outColor = vec4(nextRgb, c.a);
}
`;

const DOWNSAMPLE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform vec2 uStep;

out vec4 fragColor;

void main() {
  // 4-tap box filter for stable 32x32 color-homogeneity sampling
  vec4 c0 = texture(uColorTex, clamp(vUv + vec2(-uStep.x, -uStep.y), 0.0, 1.0));
  vec4 c1 = texture(uColorTex, clamp(vUv + vec2( uStep.x, -uStep.y), 0.0, 1.0));
  vec4 c2 = texture(uColorTex, clamp(vUv + vec2(-uStep.x,  uStep.y), 0.0, 1.0));
  vec4 c3 = texture(uColorTex, clamp(vUv + vec2( uStep.x,  uStep.y), 0.0, 1.0));

  float aSum = c0.a + c1.a + c2.a + c3.a;
  if (aSum < 0.01) {
    fragColor = vec4(0.0);
    return;
  }
  vec3 weightedRgb = (c0.rgb * c0.a + c1.rgb * c1.a + c2.rgb * c2.a + c3.rgb * c3.a) / aSum;
  fragColor = vec4(weightedRgb, aSum * 0.25);
}
`;

const COPY_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outHeight;

void main() {
  outColor = texture(uColorTex, vUv);
  outHeight = texture(uHeightTex, vUv);
}
`;

const DISPLAY_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;
uniform vec2 uTexelSize;
uniform float uCutProgress; // < 0 when inactive, 0..1 during toss-half sweep
uniform float uCutAxis;     // 0.0 = vertical (X), 1.0 = horizontal (Y)
uniform float uCutPos;      // cut coordinate in WebGL UV space [0, 1]
uniform float uKeepSign;    // -1.0 = keep coord <= uCutPos, +1.0 = keep coord >= uCutPos
uniform float uCutSeed;

out vec4 fragColor;

${NOISE_GLSL}

vec3 srgbToLinear(vec3 c) {
  vec3 safeC = clamp(c, 0.0, 1.0);
  vec3 lo = safeC / 12.92;
  vec3 hi = pow(max((safeC + 0.055) / 1.055, vec3(1e-6)), vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), safeC));
}

vec3 linearToSrgb(vec3 c) {
  vec3 safeC = clamp(c, 0.0, 1.0);
  vec3 lo = safeC * 12.92;
  vec3 hi = 1.055 * pow(max(safeC, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), safeC));
}

float heightAt(vec2 uv) {
  vec4 h = texture(uHeightTex, uv);
  return h.r + (h.g - 0.5) * 0.16;
}

vec4 shadePaintAt(vec2 uv) {
  vec4 c = texture(uColorTex, uv);
  vec4 h = texture(uHeightTex, uv);
  // Crisp cohesive paint boundary: strict 1.0 opacity inside paint (zero background bleed-through)
  float alpha = smoothstep(0.38, 0.62, c.a);
  if (alpha <= 0.001) {
    return vec4(0.0);
  }

  // Tighter 3x3 Sobel normal reconstruction for crisp heavy-body oil/acrylic impasto relief
  vec2 t = uTexelSize * 1.4;
  float tl = heightAt(uv + vec2(-t.x,  t.y));
  float tc = heightAt(uv + vec2( 0.0,  t.y));
  float tr = heightAt(uv + vec2( t.x,  t.y));
  float ml = heightAt(uv + vec2(-t.x,  0.0));
  float mr = heightAt(uv + vec2( t.x,  0.0));
  float bl = heightAt(uv + vec2(-t.x, -t.y));
  float bc = heightAt(uv + vec2( 0.0, -t.y));
  float br = heightAt(uv + vec2( t.x, -t.y));

  float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);

  // Smooth C1 gradient compression preserves tactile heavy-body ridges without glassy spikes
  vec2 rawGrad = vec2(gx, gy) * 1.85;
  float rawGradLen = length(rawGrad);
  vec2 grad = rawGrad / (1.0 + rawGradLen * 0.85);
  vec3 N = normalize(vec3(-grad.x, -grad.y, 1.0));

  // STRICTLY NEUTRAL STUDIO LIGHTING (achromatic white key light, zero hue/chroma shift):
  // Relative slope shading guarantees diffuseFactor == 1.0 and spec == 0.0 on flat puddles.
  const vec3 L = normalize(vec3(-0.38, 0.48, 0.79));
  const vec3 V = vec3(0.0, 0.0, 1.0);
  const vec3 H = normalize(L + V);

  float slopeDelta = dot(N, L) - L.z;
  float diffuseFactor = clamp(1.0 + slopeDelta * 0.50, 0.76, 1.07);

  // Crisp, tight heavy-body specular catchlights gated strictly to sharp ridge crests
  float slopeMag = length(grad);
  float slopeGate = smoothstep(0.06, 0.24, slopeMag);
  float ndh = max(dot(N, H), 1e-5);
  float hz = max(H.z, 1e-5);
  float crispSpec = max(0.0, pow(ndh, 52.0) - pow(hz, 52.0));
  float wet = clamp(h.a, 0.0, 1.0);
  float spec = crispSpec * 0.115 * slopeGate * wet;

  // Subtle perimeter ambient occlusion along thick paint edges (identically 1.0 on flat interior)
  float avgAlpha = (
    texture(uColorTex, uv + vec2(-t.x, 0.0)).a +
    texture(uColorTex, uv + vec2( t.x, 0.0)).a +
    texture(uColorTex, uv + vec2( 0.0,-t.y)).a +
    texture(uColorTex, uv + vec2( 0.0, t.y)).a
  ) * 0.25;
  float rim = clamp(c.a - avgAlpha, 0.0, 1.0);
  float edgeAO = 1.0 - smoothstep(0.08, 0.45, rim) * 0.12;

  vec3 linBase = srgbToLinear(clamp(c.rgb, 0.0, 1.0));
  vec3 litLin = linBase * (diffuseFactor * edgeAO) + vec3(spec);
  vec3 litSrgb = linearToSrgb(clamp(litLin, 0.0, 1.0));

  return vec4(litSrgb, alpha);
}

void main() {
  // Always output premultiplied RGBA with alpha = 0.0 outside the paint puddle and contact shadow
  // so the CSS studio mat (--island-slab) shows cleanly underneath on all browsers including iOS WebKit.
  if (uCutProgress >= 0.0) {
    float p = clamp(uCutProgress, 0.0, 1.0);
    float slide = p * 0.55;

    float coord = uCutAxis < 0.5 ? vUv.x : vUv.y;
    float perpCoord = uCutAxis < 0.5 ? vUv.y : vUv.x;
    float wobble = (
      sin(perpCoord * 19.0 + uCutSeed * 6.28318) * 0.55 +
      (fbm2(vec2(perpCoord * 9.0, uCutSeed * 11.3)) - 0.5) * 0.90
    ) * 0.006;
    float cutLine = uCutPos + wobble;
    float signedKeep = (coord - cutLine) * uKeepSign;

    if (signedKeep >= 0.0) {
      vec4 paint = shadePaintAt(vUv);
      float shadowH = texture(uHeightTex, clamp(vUv + vec2(-0.005, 0.006), 0.0, 1.0)).r;
      float contactShadow = (1.0 - paint.a) * smoothstep(0.06, 0.55, shadowH) * 0.11;
      float outA = clamp(paint.a + (1.0 - paint.a) * contactShadow, 0.0, 1.0);
      if (outA <= 0.001) {
        fragColor = vec4(0.0, 0.0, 0.0, 0.0);
        return;
      }
      fragColor = vec4(paint.rgb * paint.a, outA);
      return;
    }

    // Discarded half slides outward along -uKeepSign on uCutAxis with slight natural lift
    vec2 discardDir = uCutAxis < 0.5 ? vec2(-uKeepSign, 0.08) : vec2(0.08, -uKeepSign);
    vec2 shiftedUv = vUv - discardDir * slide;
    float shiftedCoord = uCutAxis < 0.5 ? shiftedUv.x : shiftedUv.y;
    float shiftedPerp = uCutAxis < 0.5 ? shiftedUv.y : shiftedUv.x;
    float shiftedWobble = (
      sin(shiftedPerp * 19.0 + uCutSeed * 6.28318) * 0.55 +
      (fbm2(vec2(shiftedPerp * 9.0, uCutSeed * 11.3)) - 0.5) * 0.90
    ) * 0.006;
    float shiftedSignedKeep = (shiftedCoord - (uCutPos + shiftedWobble)) * uKeepSign;

    vec3 premulRgb = vec3(0.0);
    float outA = 0.0;
    if (
      shiftedSignedKeep < 0.0 &&
      shiftedUv.x >= 0.0 && shiftedUv.x <= 1.0 &&
      shiftedUv.y >= 0.0 && shiftedUv.y <= 1.0
    ) {
      vec4 paint = shadePaintAt(shiftedUv);
      float fade = max(0.0, 1.0 - p * 1.15);
      outA = paint.a * fade;
      premulRgb = paint.rgb * outA;
    }

    float bladePos = uCutPos - uKeepSign * slide * 0.92;
    float bladeLine = exp(-pow((coord - bladePos) / 0.006, 2.0)) * (1.0 - p);
    float bladeA = bladeLine * 0.45;
    vec3 finalRgb = premulRgb * (1.0 - bladeA) + vec3(0.95) * bladeA;
    float finalA = clamp(outA + bladeA * (1.0 - outA), 0.0, 1.0);
    if (finalA <= 0.001) {
      fragColor = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }
    fragColor = vec4(finalRgb, finalA);
    return;
  }

  vec4 paint = shadePaintAt(vUv);
  float shadowH = texture(uHeightTex, clamp(vUv + vec2(-0.005, 0.006), 0.0, 1.0)).r;
  float contactShadow = (1.0 - paint.a) * smoothstep(0.06, 0.55, shadowH) * 0.11;
  float outA = clamp(paint.a + (1.0 - paint.a) * contactShadow, 0.0, 1.0);
  if (outA <= 0.001) {
    fragColor = vec4(0.0, 0.0, 0.0, 0.0);
    return;
  }
  fragColor = vec4(paint.rgb * paint.a, outA);
}
`;

interface PingPongBuffers {
  colorTex: [WebGLTexture, WebGLTexture];
  heightTex: [WebGLTexture, WebGLTexture];
  fbo: [WebGLFramebuffer, WebGLFramebuffer];
  width: number;
  height: number;
  halfFloat: boolean;
}

interface DabUniforms {
  colorTex: WebGLUniformLocation | null;
  heightTex: WebGLUniformLocation | null;
  center: WebGLUniformLocation | null;
  radius: WebGLUniformLocation | null;
  color: WebGLUniformLocation | null;
  seed: WebGLUniformLocation | null;
  aspect: WebGLUniformLocation | null;
}

interface StrokeUniforms {
  colorTex: WebGLUniformLocation | null;
  heightTex: WebGLUniformLocation | null;
  p0: WebGLUniformLocation | null;
  p1: WebGLUniformLocation | null;
  bladeWidth: WebGLUniformLocation | null;
  speed: WebGLUniformLocation | null;
  targetColor: WebGLUniformLocation | null;
  hasTarget: WebGLUniformLocation | null;
  pullStrength: WebGLUniformLocation | null;
  mixProgress: WebGLUniformLocation | null;
  aspect: WebGLUniformLocation | null;
  pressure: WebGLUniformLocation | null;
  texelSize: WebGLUniformLocation | null;
}

interface TossUniforms {
  colorTex: WebGLUniformLocation | null;
  heightTex: WebGLUniformLocation | null;
  cutAxis: WebGLUniformLocation | null;
  cutPos: WebGLUniformLocation | null;
  keepSign: WebGLUniformLocation | null;
  cutSeed: WebGLUniformLocation | null;
}

interface SurfaceTensionUniforms {
  colorTex: WebGLUniformLocation | null;
  heightTex: WebGLUniformLocation | null;
  centroid: WebGLUniformLocation | null;
  texelSize: WebGLUniformLocation | null;
  strength: WebGLUniformLocation | null;
}

interface FinishUniforms {
  colorTex: WebGLUniformLocation | null;
  heightTex: WebGLUniformLocation | null;
  targetColor: WebGLUniformLocation | null;
  blendStep: WebGLUniformLocation | null;
  heightSmooth: WebGLUniformLocation | null;
  texelSize: WebGLUniformLocation | null;
}

interface DownsampleUniforms {
  colorTex: WebGLUniformLocation | null;
  step: WebGLUniformLocation | null;
}

interface CopyUniforms {
  colorTex: WebGLUniformLocation | null;
  heightTex: WebGLUniformLocation | null;
}

interface DisplayUniforms {
  colorTex: WebGLUniformLocation | null;
  heightTex: WebGLUniformLocation | null;
  texelSize: WebGLUniformLocation | null;
  cutProgress: WebGLUniformLocation | null;
  cutAxis: WebGLUniformLocation | null;
  cutPos: WebGLUniformLocation | null;
  keepSign: WebGLUniformLocation | null;
  cutSeed: WebGLUniformLocation | null;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebGL2 shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile failed: ${log}`);
  }
  return shader;
}

function linkProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error('Failed to create WebGL2 program');
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'Unknown program link error';
    gl.deleteProgram(prog);
    throw new Error(`WebGL2 program link failed: ${log}`);
  }
  return prog;
}

function createSimTexture(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  useHalfFloat: boolean,
  linearFilter: boolean,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to allocate WebGL2 texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const filter = linearFilter ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);

  if (useHalfFloat) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

/**
 * High-craft WebGL2 impasto renderer using decoupled 512px MRT ping-pong FBOs,
 * cached uniform locations (zero per-frame lookup stalls), smooth marbled ribbon
 * advection, strictly neutral studio lighting, and a 32x32 homogeneity probe FBO.
 */
export class WebGLSlabRenderer implements SlabRenderer {
  readonly backend = 'webgl2' as const;

  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly simMaxRes: number;
  private readonly supportsHalfFloatFbo: boolean;
  private readonly supportsHalfFloatLinear: boolean;
  private readonly gpuRendererName: string | null;
  private readonly gpuVendorName: string | null;
  private readonly onContextLostCb?: () => void;
  private readonly onContextRestoredCb?: () => void;

  private vao: WebGLVertexArrayObject | null = null;
  private dabProg: WebGLProgram | null = null;
  private strokeProg: WebGLProgram | null = null;
  private tossCommitProg: WebGLProgram | null = null;
  private surfaceTensionProg: WebGLProgram | null = null;
  private finishProg: WebGLProgram | null = null;
  private downsampleProg: WebGLProgram | null = null;
  private copyProg: WebGLProgram | null = null;
  private displayProg: WebGLProgram | null = null;

  private dabLoc: DabUniforms | null = null;
  private strokeLoc: StrokeUniforms | null = null;
  private tossLoc: TossUniforms | null = null;
  private surfaceTensionLoc: SurfaceTensionUniforms | null = null;
  private finishLoc: FinishUniforms | null = null;
  private downsampleLoc: DownsampleUniforms | null = null;
  private copyLoc: CopyUniforms | null = null;
  private displayLoc: DisplayUniforms | null = null;

  private buffers: PingPongBuffers | null = null;
  private readIdx: 0 | 1 = 0;

  private downsampleFbo: WebGLFramebuffer | null = null;
  private downsampleTex: WebGLTexture | null = null;
  private snapshotFbo: WebGLFramebuffer | null = null;
  private contextEpoch = 0;
  private readonly downsamplePixels = new Uint8Array(
    HOMOGENEITY_SAMPLE_SIZE * HOMOGENEITY_SAMPLE_SIZE * 4,
  );

  private canvasW = 300;
  private canvasH = 300;
  private activeCutProgress = -1;
  private activeCutGlAxis = 0;
  private activeCutGlPos = 0.5;
  private activeCutGlKeepSign = -1;
  private activeCutSeed = 0;
  private isEmptyFlag = true;
  private contextLost = false;
  private destroyed = false;

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.onContextLostCb?.();
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.contextEpoch += 1;
    if (!this.destroyed) {
      try {
        this.initResources();
        this.allocateBuffers(this.canvasW, this.canvasH);
        this.clear();
        this.onContextRestoredCb?.();
        this.render();
      } catch {
        // Leave context cleanly cleared if restore fails
      }
    }
  };

  constructor(
    canvas: HTMLCanvasElement,
    initialSurfaceRgb: ReadonlyRgbTuple,
    simMaxResolution = 512,
    lifecycle?: { onContextLost?: () => void; onContextRestored?: () => void },
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL2 context unavailable');
    }

    // Lock sRGB drawing buffer parity on wide-gamut (Display-P3) displays.
    if ('drawingBufferColorSpace' in gl) {
      try {
        (gl as WebGL2RenderingContext & { drawingBufferColorSpace: string }).drawingBufferColorSpace = 'srgb';
      } catch {
        // Older WebKit builds may throw or ignore; safe to continue.
      }
    }

    this.canvas = canvas;
    this.gl = gl;
    this.simMaxRes = Math.max(128, Math.min(1024, Math.round(simMaxResolution)));
    this.onContextLostCb = lifecycle?.onContextLost;
    this.onContextRestoredCb = lifecycle?.onContextRestored;

    const extHalf = gl.getExtension('EXT_color_buffer_half_float');
    const extFloat = gl.getExtension('EXT_color_buffer_float');
    const extHalfLin = gl.getExtension('OES_texture_half_float_linear');
    this.supportsHalfFloatFbo = Boolean(extHalf || extFloat);
    this.supportsHalfFloatLinear = Boolean(extHalfLin);

    let rendererName: string | null = null;
    let vendorName: string | null = null;
    try {
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
      if (debugInfo) {
        rendererName = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '') || null;
        vendorName = String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) ?? '') || null;
      }
      if (!rendererName) {
        rendererName = String(gl.getParameter(gl.RENDERER) ?? '') || null;
      }
      if (!vendorName) {
        vendorName = String(gl.getParameter(gl.VENDOR) ?? '') || null;
      }
    } catch {
      // Ignore restricted WebGL debug info queries
    }
    this.gpuRendererName = rendererName;
    this.gpuVendorName = vendorName;

    this.setSurfaceColor(initialSurfaceRgb);

    if (typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', this.onContextLost, false);
      canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    }

    try {
      this.initResources();
      this.allocateBuffers(this.canvasW, this.canvasH);
      this.clear();
    } catch (err) {
      this.destroy();
      throw err;
    }
  }

  private initResources(): void {
    const gl = this.gl;
    this.vao = gl.createVertexArray();
    this.dabProg = linkProgram(gl, FULLSCREEN_VERT, DAB_FRAG);
    this.strokeProg = linkProgram(gl, FULLSCREEN_VERT, STROKE_FRAG);
    this.tossCommitProg = linkProgram(gl, FULLSCREEN_VERT, TOSS_HALF_COMMIT_FRAG);
    this.surfaceTensionProg = linkProgram(gl, FULLSCREEN_VERT, SURFACE_TENSION_FRAG);
    this.finishProg = linkProgram(gl, FULLSCREEN_VERT, FINISH_BLEND_FRAG);
    this.downsampleProg = linkProgram(gl, FULLSCREEN_VERT, DOWNSAMPLE_FRAG);
    this.copyProg = linkProgram(gl, FULLSCREEN_VERT, COPY_FRAG);
    this.displayProg = linkProgram(gl, FULLSCREEN_VERT, DISPLAY_FRAG);

    this.dabLoc = {
      colorTex: gl.getUniformLocation(this.dabProg, 'uColorTex'),
      heightTex: gl.getUniformLocation(this.dabProg, 'uHeightTex'),
      center: gl.getUniformLocation(this.dabProg, 'uCenter'),
      radius: gl.getUniformLocation(this.dabProg, 'uRadius'),
      color: gl.getUniformLocation(this.dabProg, 'uColor'),
      seed: gl.getUniformLocation(this.dabProg, 'uSeed'),
      aspect: gl.getUniformLocation(this.dabProg, 'uAspect'),
    };

    this.strokeLoc = {
      colorTex: gl.getUniformLocation(this.strokeProg, 'uColorTex'),
      heightTex: gl.getUniformLocation(this.strokeProg, 'uHeightTex'),
      p0: gl.getUniformLocation(this.strokeProg, 'uP0'),
      p1: gl.getUniformLocation(this.strokeProg, 'uP1'),
      bladeWidth: gl.getUniformLocation(this.strokeProg, 'uBladeWidth'),
      speed: gl.getUniformLocation(this.strokeProg, 'uSpeed'),
      targetColor: gl.getUniformLocation(this.strokeProg, 'uTargetColor'),
      hasTarget: gl.getUniformLocation(this.strokeProg, 'uHasTarget'),
      pullStrength: gl.getUniformLocation(this.strokeProg, 'uPullStrength'),
      mixProgress: gl.getUniformLocation(this.strokeProg, 'uMixProgress'),
      aspect: gl.getUniformLocation(this.strokeProg, 'uAspect'),
      pressure: gl.getUniformLocation(this.strokeProg, 'uPressure'),
      texelSize: gl.getUniformLocation(this.strokeProg, 'uTexelSize'),
    };

    this.tossLoc = {
      colorTex: gl.getUniformLocation(this.tossCommitProg, 'uColorTex'),
      heightTex: gl.getUniformLocation(this.tossCommitProg, 'uHeightTex'),
      cutAxis: gl.getUniformLocation(this.tossCommitProg, 'uCutAxis'),
      cutPos: gl.getUniformLocation(this.tossCommitProg, 'uCutPos'),
      keepSign: gl.getUniformLocation(this.tossCommitProg, 'uKeepSign'),
      cutSeed: gl.getUniformLocation(this.tossCommitProg, 'uCutSeed'),
    };

    this.surfaceTensionLoc = {
      colorTex: gl.getUniformLocation(this.surfaceTensionProg, 'uColorTex'),
      heightTex: gl.getUniformLocation(this.surfaceTensionProg, 'uHeightTex'),
      centroid: gl.getUniformLocation(this.surfaceTensionProg, 'uCentroid'),
      texelSize: gl.getUniformLocation(this.surfaceTensionProg, 'uTexelSize'),
      strength: gl.getUniformLocation(this.surfaceTensionProg, 'uStrength'),
    };

    this.finishLoc = {
      colorTex: gl.getUniformLocation(this.finishProg, 'uColorTex'),
      heightTex: gl.getUniformLocation(this.finishProg, 'uHeightTex'),
      targetColor: gl.getUniformLocation(this.finishProg, 'uTargetColor'),
      blendStep: gl.getUniformLocation(this.finishProg, 'uBlendStep'),
      heightSmooth: gl.getUniformLocation(this.finishProg, 'uHeightSmooth'),
      texelSize: gl.getUniformLocation(this.finishProg, 'uTexelSize'),
    };

    this.downsampleLoc = {
      colorTex: gl.getUniformLocation(this.downsampleProg, 'uColorTex'),
      step: gl.getUniformLocation(this.downsampleProg, 'uStep'),
    };

    this.copyLoc = {
      colorTex: gl.getUniformLocation(this.copyProg, 'uColorTex'),
      heightTex: gl.getUniformLocation(this.copyProg, 'uHeightTex'),
    };

    this.displayLoc = {
      colorTex: gl.getUniformLocation(this.displayProg, 'uColorTex'),
      heightTex: gl.getUniformLocation(this.displayProg, 'uHeightTex'),
      texelSize: gl.getUniformLocation(this.displayProg, 'uTexelSize'),
      cutProgress: gl.getUniformLocation(this.displayProg, 'uCutProgress'),
      cutAxis: gl.getUniformLocation(this.displayProg, 'uCutAxis'),
      cutPos: gl.getUniformLocation(this.displayProg, 'uCutPos'),
      keepSign: gl.getUniformLocation(this.displayProg, 'uKeepSign'),
      cutSeed: gl.getUniformLocation(this.displayProg, 'uCutSeed'),
    };

    // Allocate tiny 32x32 RGBA8 FBO once for throttled homogeneity checks
    this.downsampleTex = createSimTexture(
      gl,
      HOMOGENEITY_SAMPLE_SIZE,
      HOMOGENEITY_SAMPLE_SIZE,
      false,
      true,
    );
    this.downsampleFbo = gl.createFramebuffer();
    if (this.downsampleFbo && this.downsampleTex) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.downsampleFbo);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        this.downsampleTex,
        0,
      );
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(this.downsampleFbo);
        gl.deleteTexture(this.downsampleTex);
        this.downsampleFbo = null;
        this.downsampleTex = null;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    this.snapshotFbo = gl.createFramebuffer();
  }

  private disposeBuffers(): void {
    if (!this.buffers) return;
    const gl = this.gl;
    for (let i = 0; i < 2; i++) {
      gl.deleteFramebuffer(this.buffers.fbo[i]);
      gl.deleteTexture(this.buffers.colorTex[i]);
      gl.deleteTexture(this.buffers.heightTex[i]);
    }
    this.buffers = null;
  }

  private tryCreateBuffers(simW: number, simH: number, useHalfFloat: boolean): PingPongBuffers | null {
    const gl = this.gl;
    const linear = useHalfFloat ? this.supportsHalfFloatLinear : true;

    const colorTex: [WebGLTexture, WebGLTexture] = [
      createSimTexture(gl, simW, simH, useHalfFloat, linear),
      createSimTexture(gl, simW, simH, useHalfFloat, linear),
    ];
    const heightTex: [WebGLTexture, WebGLTexture] = [
      createSimTexture(gl, simW, simH, useHalfFloat, linear),
      createSimTexture(gl, simW, simH, useHalfFloat, linear),
    ];

    const fbo0 = gl.createFramebuffer();
    const fbo1 = gl.createFramebuffer();
    if (!fbo0 || !fbo1) {
      for (let i = 0; i < 2; i++) {
        gl.deleteTexture(colorTex[i]);
        gl.deleteTexture(heightTex[i]);
      }
      if (fbo0) gl.deleteFramebuffer(fbo0);
      if (fbo1) gl.deleteFramebuffer(fbo1);
      return null;
    }

    const fbo: [WebGLFramebuffer, WebGLFramebuffer] = [fbo0, fbo1];
    let complete = true;

    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex[i], 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, heightTex[i], 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        complete = false;
        break;
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (!complete) {
      for (let i = 0; i < 2; i++) {
        gl.deleteFramebuffer(fbo[i]);
        gl.deleteTexture(colorTex[i]);
        gl.deleteTexture(heightTex[i]);
      }
      return null;
    }

    return { colorTex, heightTex, fbo, width: simW, height: simH, halfFloat: useHalfFloat };
  }

  /**
   * WebKit-safe full-screen textured quad copy pass replacing gl.blitFramebuffer.
   * Copies both color and height attachments atomically without triggering iOS Metal
   * RGBA16F / MRT blitFramebuffer failures.
   */
  private copyTexPairToFbo(
    srcColorTex: WebGLTexture,
    srcHeightTex: WebGLTexture,
    dstFbo: WebGLFramebuffer,
    dstW: number,
    dstH: number,
  ): boolean {
    if (!this.copyProg || !this.copyLoc || this.contextLost || this.destroyed) return false;
    const gl = this.gl;

    gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return false;
    }

    gl.viewport(0, 0, dstW, dstH);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);

    gl.useProgram(this.copyProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcColorTex);
    gl.uniform1i(this.copyLoc.colorTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, srcHeightTex);
    gl.uniform1i(this.copyLoc.heightTex, 1);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  private allocateBuffers(pixelW: number, pixelH: number): void {
    const scale = Math.min(1, this.simMaxRes / Math.max(1, pixelW, pixelH));
    const simW = Math.max(64, Math.round(pixelW * scale));
    const simH = Math.max(64, Math.round(pixelH * scale));

    if (this.buffers && this.buffers.width === simW && this.buffers.height === simH) {
      return;
    }

    const prev = this.buffers;
    let next: PingPongBuffers | null = null;
    // Only use RGBA16F when linear filtering is supported; otherwise RGBA8 linear looks far creamier
    if (this.supportsHalfFloatFbo && this.supportsHalfFloatLinear) {
      next = this.tryCreateBuffers(simW, simH, true);
    }
    if (!next) {
      next = this.tryCreateBuffers(simW, simH, false);
    }
    if (!next) {
      throw new Error('Failed to create complete WebGL2 ping-pong FBOs');
    }

    this.buffers = next;
    const prevReadIdx = this.readIdx;
    this.readIdx = 0;
    this.clearSimBuffers();

    if (prev) {
      this.copyTexPairToFbo(
        prev.colorTex[prevReadIdx],
        prev.heightTex[prevReadIdx],
        next.fbo[0],
        simW,
        simH,
      );

      const gl = this.gl;
      for (let i = 0; i < 2; i++) {
        gl.deleteFramebuffer(prev.fbo[i]);
        gl.deleteTexture(prev.colorTex[i]);
        gl.deleteTexture(prev.heightTex[i]);
      }
    }
  }

  private clearSimBuffers(): void {
    if (!this.buffers || this.contextLost) return;
    const gl = this.gl;
    gl.viewport(0, 0, this.buffers.width, this.buffers.height);
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.buffers.fbo[i]);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.clearBufferfv(gl.COLOR, 0, CLEAR_COLOR_ZERO);
      gl.clearBufferfv(gl.COLOR, 1, CLEAR_HEIGHT_NEUTRAL);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private runSimPass(
    prog: WebGLProgram | null,
    colorTexLoc: WebGLUniformLocation | null,
    heightTexLoc: WebGLUniformLocation | null,
    setUniforms: (gl: WebGL2RenderingContext) => void,
  ): void {
    if (!prog || !this.buffers || this.contextLost || this.destroyed) return;
    const gl = this.gl;
    const writeIdx: 0 | 1 = this.readIdx === 0 ? 1 : 0;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.buffers.fbo[writeIdx]);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, this.buffers.width, this.buffers.height);

    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.colorTex[this.readIdx]);
    gl.uniform1i(colorTexLoc, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.heightTex[this.readIdx]);
    gl.uniform1i(heightTexLoc, 1);

    setUniforms(gl);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.readIdx = writeIdx;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    if (this.destroyed || this.contextLost) return;
    const safeDpr = Math.max(1, Math.min(dpr, 2));
    const pixelW = Math.max(1, Math.round(cssWidth * safeDpr));
    const pixelH = Math.max(1, Math.round(cssHeight * safeDpr));

    if (this.canvasW === pixelW && this.canvasH === pixelH && this.buffers) {
      return;
    }

    this.canvasW = pixelW;
    this.canvasH = pixelH;
    this.canvas.width = pixelW;
    this.canvas.height = pixelH;
    this.allocateBuffers(pixelW, pixelH);
  }

  setSurfaceColor(_rgb: ReadonlyRgbTuple): void {
    // Transparent premultiplied WebGL2 canvas reveals the CSS studio mat (--island-slab) natively.
  }

  setEmptyHint(empty: boolean): void {
    this.isEmptyFlag = empty;
  }

  getWebGLInfo(): WebGLCapabilitiesInfo {
    return {
      backend: 'webgl2',
      webgl2Available: true,
      renderer: this.gpuRendererName,
      vendor: this.gpuVendorName,
      halfFloatFbo: this.supportsHalfFloatFbo,
      halfFloatLinear: this.supportsHalfFloatLinear,
      activeHalfFloat: Boolean(this.buffers?.halfFloat),
      contextLost: this.contextLost,
      contextEpoch: this.contextEpoch,
      simWidth: this.buffers?.width ?? 0,
      simHeight: this.buffers?.height ?? 0,
    };
  }

  dropDab(dab: DabPlacement): void {
    const loc = this.dabLoc;
    if (!loc) return;
    this.isEmptyFlag = false;
    const aspect = this.canvasW / Math.max(1, this.canvasH);
    const glY = 1 - dab.y;
    const rNorm = dab.radius * (this.canvasW >= this.canvasH ? 1 : aspect);

    this.runSimPass(this.dabProg, loc.colorTex, loc.heightTex, (gl) => {
      gl.uniform2f(loc.center, dab.x, glY);
      gl.uniform1f(loc.radius, Math.max(0.02, rNorm));
      gl.uniform3f(loc.color, dab.rgb[0] / 255, dab.rgb[1] / 255, dab.rgb[2] / 255);
      gl.uniform1f(loc.seed, dab.seed);
      gl.uniform1f(loc.aspect, aspect);
    });
  }

  strokeKnife(params: KnifeStrokeParams): void {
    const loc = this.strokeLoc;
    if (!loc || !this.buffers) return;
    const aspect = this.canvasW / Math.max(1, this.canvasH);
    const y0Gl = 1 - params.y0;
    const y1Gl = 1 - params.y1;
    const bladeNorm = params.bladeWidth * (this.canvasW >= this.canvasH ? 1 : aspect);
    const pressure = params.pressure ?? 1.0;
    const texelX = 1 / this.buffers.width;
    const texelY = 1 / this.buffers.height;

    this.runSimPass(this.strokeProg, loc.colorTex, loc.heightTex, (gl) => {
      gl.uniform2f(loc.p0, params.x0, y0Gl);
      gl.uniform2f(loc.p1, params.x1, y1Gl);
      gl.uniform1f(loc.bladeWidth, Math.max(0.02, bladeNorm));
      gl.uniform1f(loc.speed, params.speed);
      if (params.targetRgb) {
        gl.uniform3f(
          loc.targetColor,
          params.targetRgb[0] / 255,
          params.targetRgb[1] / 255,
          params.targetRgb[2] / 255,
        );
        gl.uniform1f(loc.hasTarget, 1.0);
      } else {
        gl.uniform3f(loc.targetColor, 0, 0, 0);
        gl.uniform1f(loc.hasTarget, 0.0);
      }
      gl.uniform1f(loc.pullStrength, params.pullStrength);
      gl.uniform1f(loc.mixProgress, params.mixProgress);
      gl.uniform1f(loc.aspect, aspect);
      gl.uniform1f(loc.pressure, pressure);
      gl.uniform2f(loc.texelSize, texelX, texelY);
    });
  }

  applyTossHalf(cutProgress: number, commit: boolean, cutPlan?: TossHalfCutPlan): void {
    const clamped = Math.max(0, Math.min(1, cutProgress));
    const axis = cutPlan?.axis ?? 0;
    const topDownPos = Math.max(0.06, Math.min(0.94, cutPlan?.pos ?? 0.5));
    const topDownKeepSign = cutPlan?.keepSign ?? -1;
    // Map top-down slab coordinates into WebGL bottom-up UV space
    const glAxis = axis === 1 ? 1.0 : 0.0;
    const glPos = axis === 1 ? 1.0 - topDownPos : topDownPos;
    const glKeepSign = axis === 1 ? -topDownKeepSign : topDownKeepSign;
    const seed = cutPlan?.seed ?? 0;

    this.activeCutGlAxis = glAxis;
    this.activeCutGlPos = glPos;
    this.activeCutGlKeepSign = glKeepSign;
    this.activeCutSeed = seed;
    this.activeCutProgress = commit ? -1 : clamped;

    if (commit && this.tossLoc) {
      const loc = this.tossLoc;
      this.runSimPass(
        this.tossCommitProg,
        loc.colorTex,
        loc.heightTex,
        (gl) => {
          gl.uniform1f(loc.cutAxis, glAxis);
          gl.uniform1f(loc.cutPos, glPos);
          gl.uniform1f(loc.keepSign, glKeepSign);
          gl.uniform1f(loc.cutSeed, seed);
        },
      );
    }
  }

  applySurfaceTension(strength: number, centroidX: number, centroidY: number): void {
    const loc = this.surfaceTensionLoc;
    if (!loc || !this.buffers) return;
    const safeStrength = Math.max(0, Math.min(1, strength));
    if (safeStrength <= 0.001) return;
    const texelX = 1 / this.buffers.width;
    const texelY = 1 / this.buffers.height;
    const glCy = 1 - Math.max(0, Math.min(1, centroidY));
    const glCx = Math.max(0, Math.min(1, centroidX));

    this.runSimPass(this.surfaceTensionProg, loc.colorTex, loc.heightTex, (gl) => {
      gl.uniform2f(loc.centroid, glCx, glCy);
      gl.uniform2f(loc.texelSize, texelX, texelY);
      gl.uniform1f(loc.strength, safeStrength);
    });
  }

  applyFinishBlend(
    targetRgb: ReadonlyRgbTuple,
    blendStep: number,
    heightSmooth = blendStep,
  ): void {
    const loc = this.finishLoc;
    if (!loc || !this.buffers) return;
    const safeBlend = Math.max(0, Math.min(1, blendStep));
    const safeHeight = Math.max(0, Math.min(1, heightSmooth));
    if (safeBlend <= 0 && safeHeight <= 0) return;
    const texelX = 1 / this.buffers.width;
    const texelY = 1 / this.buffers.height;

    this.runSimPass(this.finishProg, loc.colorTex, loc.heightTex, (gl) => {
      gl.uniform3f(loc.targetColor, targetRgb[0] / 255, targetRgb[1] / 255, targetRgb[2] / 255);
      gl.uniform1f(loc.blendStep, safeBlend);
      gl.uniform1f(loc.heightSmooth, safeHeight);
      gl.uniform2f(loc.texelSize, texelX, texelY);
    });
  }

  private readDownsamplePixels(): Uint8Array | null {
    if (
      !this.downsampleFbo ||
      !this.downsampleProg ||
      !this.downsampleLoc ||
      !this.buffers ||
      this.contextLost ||
      this.destroyed
    ) {
      return null;
    }

    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.downsampleFbo);
    gl.viewport(0, 0, HOMOGENEITY_SAMPLE_SIZE, HOMOGENEITY_SAMPLE_SIZE);
    gl.useProgram(this.downsampleProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.colorTex[this.readIdx]);
    gl.uniform1i(this.downsampleLoc.colorTex, 0);
    gl.uniform2f(
      this.downsampleLoc.step,
      0.25 / HOMOGENEITY_SAMPLE_SIZE,
      0.25 / HOMOGENEITY_SAMPLE_SIZE,
    );

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    gl.readPixels(
      0,
      0,
      HOMOGENEITY_SAMPLE_SIZE,
      HOMOGENEITY_SAMPLE_SIZE,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.downsamplePixels,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return this.downsamplePixels;
  }

  sampleColorHomogeneity(): ColorHomogeneityStats | null {
    const pixels = this.readDownsamplePixels();
    if (!pixels) return null;
    return computeHomogeneityFromRgba(pixels, 160);
  }

  samplePaintMass(): PaintMassStats | null {
    const pixels = this.readDownsamplePixels();
    if (!pixels) return null;
    return computePaintMassFromRgba(
      pixels,
      HOMOGENEITY_SAMPLE_SIZE,
      HOMOGENEITY_SAMPLE_SIZE,
      { minAlpha: 112, flipY: true },
    );
  }

  sampleSlabStats(): SlabSampleStats {
    const pixels = this.readDownsamplePixels();
    if (!pixels) return { homogeneity: null, mass: null };
    return {
      homogeneity: computeHomogeneityFromRgba(pixels, 160),
      mass: computePaintMassFromRgba(
        pixels,
        HOMOGENEITY_SAMPLE_SIZE,
        HOMOGENEITY_SAMPLE_SIZE,
        { minAlpha: 112, flipY: true },
      ),
    };
  }

  captureSnapshot(): SlabRendererSnapshot | null {
    if (!this.buffers || !this.snapshotFbo || !this.copyProg || this.contextLost || this.destroyed) {
      return null;
    }

    const gl = this.gl;
    const { width, height } = this.buffers;
    const attempts: boolean[] = this.buffers.halfFloat ? [true, false] : [false];

    let colorTex: WebGLTexture | null = null;
    let heightTex: WebGLTexture | null = null;
    let chosenHalfFloat = false;
    let copied = false;

    for (const useHalfFloat of attempts) {
      const linear = useHalfFloat ? this.supportsHalfFloatLinear : true;
      try {
        colorTex = createSimTexture(gl, width, height, useHalfFloat, linear);
        heightTex = createSimTexture(gl, width, height, useHalfFloat, linear);
      } catch {
        if (colorTex) gl.deleteTexture(colorTex);
        if (heightTex) gl.deleteTexture(heightTex);
        colorTex = null;
        heightTex = null;
        continue;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.snapshotFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, heightTex, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);

      copied = this.copyTexPairToFbo(
        this.buffers.colorTex[this.readIdx],
        this.buffers.heightTex[this.readIdx],
        this.snapshotFbo,
        width,
        height,
      );

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.snapshotFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      if (copied) {
        chosenHalfFloat = useHalfFloat;
        break;
      }

      gl.deleteTexture(colorTex);
      gl.deleteTexture(heightTex);
      colorTex = null;
      heightTex = null;
    }

    if (!copied || !colorTex || !heightTex) {
      return null;
    }

    const epoch = this.contextEpoch;
    const snap: WebGLSnapshot = {
      backend: 'webgl2',
      width,
      height,
      epoch,
      halfFloat: chosenHalfFloat,
      colorTex,
      heightTex,
      dispose: () => {
        if (!this.destroyed && !this.contextLost && this.contextEpoch === epoch) {
          if (snap.colorTex) gl.deleteTexture(snap.colorTex);
          if (snap.heightTex) gl.deleteTexture(snap.heightTex);
        }
        snap.colorTex = null;
        snap.heightTex = null;
      },
    };
    return snap;
  }

  restoreSnapshot(snapshot: SlabRendererSnapshot): boolean {
    if (
      snapshot.backend !== 'webgl2' ||
      !this.buffers ||
      !this.copyProg ||
      this.contextLost ||
      this.destroyed
    ) {
      return false;
    }

    const snap = snapshot as WebGLSnapshot;
    if (snap.epoch !== this.contextEpoch || !snap.colorTex || !snap.heightTex) {
      return false;
    }

    const dstW = this.buffers.width;
    const dstH = this.buffers.height;
    const writeIdx: 0 | 1 = this.readIdx === 0 ? 1 : 0;

    const ok = this.copyTexPairToFbo(
      snap.colorTex,
      snap.heightTex,
      this.buffers.fbo[writeIdx],
      dstW,
      dstH,
    );
    if (!ok) {
      return false;
    }

    this.readIdx = writeIdx;
    this.activeCutProgress = -1;
    return true;
  }

  clear(): void {
    this.activeCutProgress = -1;
    this.isEmptyFlag = true;
    this.clearSimBuffers();
  }

  render(): void {
    const loc = this.displayLoc;
    if (!this.displayProg || !loc || !this.buffers || this.contextLost || this.destroyed) return;
    const gl = this.gl;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasW, this.canvasH);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.isEmptyFlag) {
      return;
    }

    gl.useProgram(this.displayProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.colorTex[this.readIdx]);
    gl.uniform1i(loc.colorTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.heightTex[this.readIdx]);
    gl.uniform1i(loc.heightTex, 1);

    gl.uniform2f(loc.texelSize, 1 / this.buffers.width, 1 / this.buffers.height);
    gl.uniform1f(loc.cutProgress, this.activeCutProgress);
    gl.uniform1f(loc.cutAxis, this.activeCutGlAxis);
    gl.uniform1f(loc.cutPos, this.activeCutGlPos);
    gl.uniform1f(loc.keepSign, this.activeCutGlKeepSign);
    gl.uniform1f(loc.cutSeed, this.activeCutSeed);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    if (typeof this.canvas.removeEventListener === 'function') {
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    }

    const gl = this.gl;
    this.disposeBuffers();
    if (this.downsampleFbo) gl.deleteFramebuffer(this.downsampleFbo);
    if (this.downsampleTex) gl.deleteTexture(this.downsampleTex);
    if (this.snapshotFbo) gl.deleteFramebuffer(this.snapshotFbo);
    if (this.dabProg) gl.deleteProgram(this.dabProg);
    if (this.strokeProg) gl.deleteProgram(this.strokeProg);
    if (this.tossCommitProg) gl.deleteProgram(this.tossCommitProg);
    if (this.surfaceTensionProg) gl.deleteProgram(this.surfaceTensionProg);
    if (this.finishProg) gl.deleteProgram(this.finishProg);
    if (this.downsampleProg) gl.deleteProgram(this.downsampleProg);
    if (this.copyProg) gl.deleteProgram(this.copyProg);
    if (this.displayProg) gl.deleteProgram(this.displayProg);
    if (this.vao) gl.deleteVertexArray(this.vao);

    this.downsampleFbo = null;
    this.downsampleTex = null;
    this.snapshotFbo = null;
    this.dabProg = null;
    this.strokeProg = null;
    this.tossCommitProg = null;
    this.surfaceTensionProg = null;
    this.finishProg = null;
    this.downsampleProg = null;
    this.copyProg = null;
    this.displayProg = null;
    this.dabLoc = null;
    this.strokeLoc = null;
    this.tossLoc = null;
    this.surfaceTensionLoc = null;
    this.finishLoc = null;
    this.downsampleLoc = null;
    this.copyLoc = null;
    this.displayLoc = null;
    this.vao = null;

    if (!gl.isContextLost()) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
}
