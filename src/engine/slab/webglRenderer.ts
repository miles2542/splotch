import type {
  DabPlacement,
  KnifeStrokeParams,
  ReadonlyRgbTuple,
  SlabRenderer,
} from './types';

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

void main() {
  vec4 prevColor = texture(uColorTex, vUv);
  vec4 prevHeight = texture(uHeightTex, vUv);

  vec2 d = vUv - uCenter;
  d.x *= uAspect;
  float dist = length(d);
  float theta = atan(d.y, d.x);

  // Organic multi-harmonic dollop silhouette so every squeezed dab feels sculptural
  float wobble = 1.0
    + 0.08 * sin(theta * 3.0 + uSeed * 6.2831)
    + 0.045 * cos(theta * 5.0 - uSeed * 11.7)
    + 0.025 * sin(theta * 7.0 + uSeed * 19.1);
  float r = max(0.001, uRadius * wobble);
  float normDist = dist / r;

  if (normDist >= 1.15) {
    outColor = prevColor;
    outHeight = prevHeight;
    return;
  }

  // Crisp paint rim with plump dome profile and swirled tube-tip peak
  float mask = 1.0 - smoothstep(0.84, 1.02, normDist);
  float dome = pow(max(0.0, 1.0 - normDist * normDist), 0.58);
  float swirlPeak = 0.18 * exp(-normDist * normDist * 7.5)
    * (0.5 + 0.5 * sin(theta * 2.0 + normDist * 9.0 + uSeed * 12.0));
  float rimBead = 0.09 * exp(-pow((normDist - 0.78) * 7.0, 2.0));
  float dabHeight = (dome * 0.78 + swirlPeak + rimBead) * mask;

  // Fine concentric ridge micro-detail centered around 0.5
  float micro = 0.5 + 0.38 * sin(normDist * 22.0 + theta * 2.0 + uSeed * 8.0) * mask * (1.0 - normDist * 0.5);

  // Fresh dab sits thickly atop existing paint while preserving rim blending
  float blendW = smoothstep(0.05, 0.75, mask);
  vec3 nextRgb = mix(prevColor.rgb, uColor, prevColor.a < 0.02 ? 1.0 : blendW * 0.94);
  float nextAlpha = max(prevColor.a, mask);

  float nextH = max(prevHeight.r, dabHeight) + min(prevHeight.r, dabHeight) * 0.28;
  float nextMicro = mix(prevHeight.g, micro, blendW);
  float nextStir = mix(prevHeight.b, 0.0, blendW * 0.85);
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

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outHeight;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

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

  // Distance to capsule segment in aspect-corrected space
  float endDist = abs(along - clampedAlong);
  float radial = length(vec2(endDist, max(0.0, absPerp - uBladeWidth * 0.55)));
  float halfW = max(0.008, uBladeWidth * 0.5);

  if (radial > halfW * 1.45) {
    outColor = currColor;
    outHeight = currHeight;
    return;
  }

  float bladeMask = 1.0 - smoothstep(halfW * 0.25, halfW * 1.05, radial);
  float edgeZone = exp(-pow((absPerp - halfW * 0.88) / (halfW * 0.26), 2.0))
    * (1.0 - smoothstep(0.0, halfW * 0.8, endDist));

  // Advection upstream along the knife blade with subtle edge curl for realistic paint marbling
  float speedFactor = clamp(uSpeed * 1.6, 0.25, 1.8);
  float advectDist = min(segLen * 0.72, halfW * 0.95) * bladeMask * speedFactor;
  float curl = sin((perp / halfW) * 3.14159) * 0.18 * bladeMask;
  vec2 offsetAspect = -dirAspect * advectDist + perpAspect * (advectDist * curl);
  vec2 sampleUv = clamp(vUv + vec2(offsetAspect.x / uAspect, offsetAspect.y), 0.001, 0.999);

  vec4 advColor = texture(uColorTex, sampleUv);
  vec4 advHeight = texture(uHeightTex, sampleUv);

  // Blend advected paint with local paint (carries color forward cleanly)
  float carry = bladeMask * 0.78 * step(0.02, advColor.a);
  float nextAlpha = max(currColor.a, advColor.a * bladeMask * 0.92);
  vec3 smearedRgb = currColor.a < 0.02
    ? advColor.rgb
    : mix(currColor.rgb, advColor.rgb, carry);

  // Smoothly pull stirred paint toward analytical Kubelka-Munk target color
  if (uHasTarget > 0.5 && nextAlpha > 0.02) {
    float marbleWave = 0.65 + 0.35 * sin((perp / halfW) * 14.0 + along * 18.0);
    float pull = clamp(bladeMask * uPullStrength * (0.28 + 0.72 * uMixProgress) * marbleWave, 0.0, 0.85);
    smearedRgb = mix(smearedRgb, uTargetColor, pull);
  }

  // Sculpt impasto heightfield: carve parallel striations under blade + push up edge beads
  float striation = sin((perp / halfW) * 26.0 + hash21(floor(vec2(perp * 90.0, 1.0))) * 1.4);
  float carvedH = mix(currHeight.r, advHeight.r, carry * 0.85);
  float paintPresence = smoothstep(0.02, 0.25, nextAlpha);

  // Flatten center slightly while leaving crisp parallel knife grooves and raised outer bead
  float targetKnifeH = clamp(carvedH * (0.86 + 0.16 * striation), 0.12, 1.25);
  float nextH = mix(carvedH, targetKnifeH, bladeMask * 0.55 * paintPresence);
  nextH += edgeZone * 0.16 * paintPresence;

  float nextMicro = mix(currHeight.g, 0.5 + 0.42 * striation, bladeMask * 0.75 * paintPresence);
  float nextStir = clamp(max(currHeight.b, advHeight.b * 0.9) + bladeMask * 0.14 * paintPresence, 0.0, 1.0);
  float nextWet = max(currHeight.a, bladeMask * paintPresence);

  outColor = vec4(smearedRgb, clamp(nextAlpha, 0.0, 1.0));
  outHeight = vec4(clamp(nextH, 0.0, 1.4), clamp(nextMicro, 0.0, 1.0), nextStir, clamp(nextWet, 0.0, 1.0));
}
`;

const TOSS_HALF_COMMIT_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outHeight;

void main() {
  vec4 c = texture(uColorTex, vUv);
  vec4 h = texture(uHeightTex, vUv);

  // Clean vertical blade cut at x = 0.5 removing the right half of the slab
  float keepMask = 1.0 - smoothstep(0.494, 0.503, vUv.x);
  if (keepMask <= 0.001) {
    outColor = vec4(0.0);
    outHeight = vec4(0.0, 0.5, 0.0, 0.0);
    return;
  }

  // Crisp raised impasto edge bead right along the knife cut seam
  float cutBead = exp(-pow((vUv.x - 0.486) / 0.011, 2.0)) * smoothstep(0.05, 0.3, c.a);
  float nextH = clamp(h.r + cutBead * 0.24, 0.0, 1.4);

  outColor = vec4(c.rgb, c.a * keepMask);
  outHeight = vec4(nextH * keepMask, mix(0.5, h.g, keepMask), h.b * keepMask, h.a * keepMask);
}
`;

const FINISH_BLEND_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;
uniform vec3 uTargetColor;
uniform float uBlendStep;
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

  // Converge paint color smoothly to exact analytical Kubelka-Munk target color
  vec3 nextRgb = mix(c.rgb, uTargetColor, clamp(uBlendStep, 0.0, 1.0));

  // Gently smooth sharp height spikes into a creamy blended puddle while retaining soft edges
  float hL = texture(uHeightTex, vUv - vec2(uTexelSize.x, 0.0)).r;
  float hR = texture(uHeightTex, vUv + vec2(uTexelSize.x, 0.0)).r;
  float hD = texture(uHeightTex, vUv - vec2(0.0, uTexelSize.y)).r;
  float hU = texture(uHeightTex, vUv + vec2(0.0, uTexelSize.y)).r;
  float avgH = (h.r * 2.0 + hL + hR + hD + hU) / 6.0;

  float nextH = mix(h.r, avgH, uBlendStep * 0.45);
  float nextMicro = mix(h.g, 0.5, uBlendStep * 0.65);

  outColor = vec4(nextRgb, c.a);
  outHeight = vec4(nextH, nextMicro, 1.0, max(h.a, 0.85));
}
`;

const DISPLAY_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uHeightTex;
uniform vec3 uSurfaceColor;
uniform vec2 uTexelSize;
uniform float uCutProgress; // < 0 when inactive, 0..1 during toss-half sweep

out vec4 fragColor;

vec3 srgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}

vec3 linearToSrgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

float heightAt(vec2 uv) {
  vec4 h = texture(uHeightTex, uv);
  return h.r + (h.g - 0.5) * 0.22;
}

float neutralGrain(vec2 p) {
  float n = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  return (n - 0.5) * 0.010; // Strictly achromatic luminance-only ceramic micro-grain
}

vec4 shadePaintAt(vec2 uv) {
  vec4 c = texture(uColorTex, uv);
  vec4 h = texture(uHeightTex, uv);
  float alpha = smoothstep(0.02, 0.16, c.a);
  if (alpha <= 0.001) {
    return vec4(0.0);
  }

  // 3x3 Sobel normal reconstruction from impasto heightfield
  vec2 t = uTexelSize * 1.15;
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

  vec2 grad = vec2(gx, gy) * 2.4;
  vec3 N = normalize(vec3(-grad.x, -grad.y, 1.0));

  // STRICTLY NEUTRAL STUDIO LIGHTING (achromatic white key light, zero hue/chroma shift):
  // Relative slope shading guarantees diffuseFactor == 1.0 and spec == 0.0 on flat puddles!
  const vec3 L = normalize(vec3(-0.38, 0.48, 0.79));
  const vec3 V = vec3(0.0, 0.0, 1.0);
  const vec3 H = normalize(L + V);

  float slopeDelta = dot(N, L) - L.z;
  float diffuseFactor = clamp(1.0 + slopeDelta * 0.62, 0.72, 1.24);

  float slopeMag = length(grad);
  float slopeGate = smoothstep(0.02, 0.16, slopeMag);
  float rawSpec = pow(max(dot(N, H), 0.0), 56.0);
  float flatSpec = pow(H.z, 56.0);
  float wet = clamp(h.a, 0.0, 1.0);
  float spec = max(0.0, rawSpec - flatSpec) * slopeGate * (0.34 * wet);

  // Subtle perimeter ambient occlusion along thick paint edges (identically 1.0 on flat interior)
  float avgAlpha = (
    texture(uColorTex, uv + vec2(-t.x, 0.0)).a +
    texture(uColorTex, uv + vec2( t.x, 0.0)).a +
    texture(uColorTex, uv + vec2( 0.0,-t.y)).a +
    texture(uColorTex, uv + vec2( 0.0, t.y)).a
  ) * 0.25;
  float rim = clamp(c.a - avgAlpha, 0.0, 1.0);
  float edgeAO = 1.0 - smoothstep(0.08, 0.45, rim) * 0.14;

  vec3 linBase = srgbToLinear(clamp(c.rgb, 0.0, 1.0));
  vec3 litLin = linBase * (diffuseFactor * edgeAO) + vec3(spec);
  vec3 litSrgb = linearToSrgb(clamp(litLin, 0.0, 1.0));

  return vec4(litSrgb, alpha);
}

void main() {
  // Subtle achromatic ceramic/matte surface micro-texture
  float grain = neutralGrain(gl_FragCoord.xy);
  vec3 bg = clamp(uSurfaceColor + vec3(grain), 0.0, 1.0);

  if (uCutProgress >= 0.0) {
    float p = clamp(uCutProgress, 0.0, 1.0);
    float slide = p * 0.55;

    // Stationary left half
    if (vUv.x < 0.5) {
      vec4 paint = shadePaintAt(vUv);
      float shadowH = texture(uHeightTex, clamp(vUv + vec2(-0.005, 0.006), 0.0, 1.0)).r;
      float contactShadow = (1.0 - paint.a) * smoothstep(0.06, 0.55, shadowH) * 0.11;
      vec3 slabBg = bg * (1.0 - contactShadow);
      vec3 col = mix(slabBg, paint.rgb, paint.a);
      fragColor = vec4(col, 1.0);
      return;
    }

    // Swept-away right half
    vec2 shiftedUv = vec2(vUv.x - slide, vUv.y - slide * 0.08);
    vec3 col = bg;
    if (shiftedUv.x >= 0.5 && shiftedUv.x <= 1.0 && shiftedUv.y >= 0.0 && shiftedUv.y <= 1.0) {
      vec4 paint = shadePaintAt(shiftedUv);
      float fade = max(0.0, 1.0 - p * 1.15);
      col = mix(bg, paint.rgb, paint.a * fade);
    }

    // Crisp neutral metallic blade glint along the sweeping cut edge
    float bladeX = 0.5 + slide * 0.92;
    float bladeLine = exp(-pow((vUv.x - bladeX) / 0.006, 2.0)) * (1.0 - p);
    col = mix(col, vec3(0.95), bladeLine * 0.45);
    fragColor = vec4(col, 1.0);
    return;
  }

  vec4 paint = shadePaintAt(vUv);
  float shadowH = texture(uHeightTex, clamp(vUv + vec2(-0.005, 0.006), 0.0, 1.0)).r;
  float contactShadow = (1.0 - paint.a) * smoothstep(0.06, 0.55, shadowH) * 0.11;
  vec3 slabBg = bg * (1.0 - contactShadow);
  vec3 finalColor = mix(slabBg, paint.rgb, paint.a);

  fragColor = vec4(finalColor, 1.0);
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
 * High-craft WebGL2 impasto renderer using dual-field MRT ping-pong FBOs
 * (RGBA16F with automatic RGBA8 fallback) and strictly neutral studio lighting.
 */
export class WebGLSlabRenderer implements SlabRenderer {
  readonly backend = 'webgl2' as const;

  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly simMaxRes: number;
  private readonly supportsHalfFloatFbo: boolean;
  private readonly supportsHalfFloatLinear: boolean;

  private vao: WebGLVertexArrayObject | null = null;
  private dabProg: WebGLProgram | null = null;
  private strokeProg: WebGLProgram | null = null;
  private tossCommitProg: WebGLProgram | null = null;
  private finishProg: WebGLProgram | null = null;
  private displayProg: WebGLProgram | null = null;

  private buffers: PingPongBuffers | null = null;
  private readIdx: 0 | 1 = 0;

  private canvasW = 300;
  private canvasH = 300;
  private surfaceNorm: [number, number, number] = [239 / 255, 236 / 255, 230 / 255];
  private activeCutProgress = -1;
  private contextLost = false;
  private destroyed = false;

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    if (!this.destroyed) {
      this.initResources();
      this.allocateBuffers(this.canvasW, this.canvasH);
      this.clear();
      this.render();
    }
  };

  constructor(
    canvas: HTMLCanvasElement,
    initialSurfaceRgb: ReadonlyRgbTuple,
    simMaxResolution = 512,
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: false,
    });
    if (!gl) {
      throw new Error('WebGL2 context unavailable');
    }

    // Lock sRGB drawing buffer parity on wide-gamut (Display-P3) iPhone displays.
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

    const extHalf = gl.getExtension('EXT_color_buffer_half_float');
    const extFloat = gl.getExtension('EXT_color_buffer_float');
    const extHalfLin = gl.getExtension('OES_texture_half_float_linear');
    this.supportsHalfFloatFbo = Boolean(extHalf || extFloat);
    this.supportsHalfFloatLinear = Boolean(extHalfLin);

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
    this.finishProg = linkProgram(gl, FULLSCREEN_VERT, FINISH_BLEND_FRAG);
    this.displayProg = linkProgram(gl, FULLSCREEN_VERT, DISPLAY_FRAG);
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

  private allocateBuffers(pixelW: number, pixelH: number): void {
    const scale = Math.min(1, this.simMaxRes / Math.max(1, pixelW, pixelH));
    const simW = Math.max(64, Math.round(pixelW * scale));
    const simH = Math.max(64, Math.round(pixelH * scale));

    if (this.buffers && this.buffers.width === simW && this.buffers.height === simH) {
      return;
    }

    const prev = this.buffers;
    let next: PingPongBuffers | null = null;
    if (this.supportsHalfFloatFbo) {
      next = this.tryCreateBuffers(simW, simH, true);
    }
    if (!next) {
      next = this.tryCreateBuffers(simW, simH, false);
    }
    if (!next) {
      throw new Error('Failed to create complete WebGL2 ping-pong FBOs');
    }

    // Initialize new buffers cleanly to empty slab (height.g = 0.5 neutral micro-ridge)
    this.buffers = next;
    const prevReadIdx = this.readIdx;
    this.readIdx = 0;
    this.clearSimBuffers();

    // Preserve active paint & impasto heightfield across viewport resizes (e.g. iOS Safari URL bar)
    if (prev) {
      const gl = this.gl;
      const filter =
        prev.halfFloat && !this.supportsHalfFloatLinear ? gl.NEAREST : gl.LINEAR;

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prev.fbo[prevReadIdx]);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, next.fbo[0]);

      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      gl.blitFramebuffer(0, 0, prev.width, prev.height, 0, 0, simW, simH, gl.COLOR_BUFFER_BIT, filter);

      gl.readBuffer(gl.COLOR_ATTACHMENT1);
      gl.drawBuffers([gl.NONE, gl.COLOR_ATTACHMENT1]);
      gl.blitFramebuffer(0, 0, prev.width, prev.height, 0, 0, simW, simH, gl.COLOR_BUFFER_BIT, filter);

      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);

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
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
      gl.clearBufferfv(gl.COLOR, 1, [0, 0.5, 0, 0]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private runSimPass(prog: WebGLProgram | null, setUniforms: (gl: WebGL2RenderingContext, p: WebGLProgram) => void): void {
    if (!prog || !this.buffers || this.contextLost || this.destroyed) return;
    const gl = this.gl;
    const writeIdx: 0 | 1 = this.readIdx === 0 ? 1 : 0;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.buffers.fbo[writeIdx]);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, this.buffers.width, this.buffers.height);

    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.colorTex[this.readIdx]);
    gl.uniform1i(gl.getUniformLocation(prog, 'uColorTex'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.heightTex[this.readIdx]);
    gl.uniform1i(gl.getUniformLocation(prog, 'uHeightTex'), 1);

    setUniforms(gl, prog);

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

  setSurfaceColor(rgb: ReadonlyRgbTuple): void {
    this.surfaceNorm = [
      Math.max(0, Math.min(1, rgb[0] / 255)),
      Math.max(0, Math.min(1, rgb[1] / 255)),
      Math.max(0, Math.min(1, rgb[2] / 255)),
    ];
  }

  dropDab(dab: DabPlacement): void {
    const aspect = this.canvasW / Math.max(1, this.canvasH);
    const glY = 1 - dab.y;
    const rNorm = dab.radius * (this.canvasW >= this.canvasH ? 1 : aspect);

    this.runSimPass(this.dabProg, (gl, p) => {
      gl.uniform2f(gl.getUniformLocation(p, 'uCenter'), dab.x, glY);
      gl.uniform1f(gl.getUniformLocation(p, 'uRadius'), Math.max(0.02, rNorm));
      gl.uniform3f(
        gl.getUniformLocation(p, 'uColor'),
        dab.rgb[0] / 255,
        dab.rgb[1] / 255,
        dab.rgb[2] / 255,
      );
      gl.uniform1f(gl.getUniformLocation(p, 'uSeed'), dab.seed);
      gl.uniform1f(gl.getUniformLocation(p, 'uAspect'), aspect);
    });
  }

  strokeKnife(params: KnifeStrokeParams): void {
    const aspect = this.canvasW / Math.max(1, this.canvasH);
    const y0Gl = 1 - params.y0;
    const y1Gl = 1 - params.y1;
    const bladeNorm = params.bladeWidth * (this.canvasW >= this.canvasH ? 1 : aspect);

    this.runSimPass(this.strokeProg, (gl, p) => {
      gl.uniform2f(gl.getUniformLocation(p, 'uP0'), params.x0, y0Gl);
      gl.uniform2f(gl.getUniformLocation(p, 'uP1'), params.x1, y1Gl);
      gl.uniform1f(gl.getUniformLocation(p, 'uBladeWidth'), Math.max(0.02, bladeNorm));
      gl.uniform1f(gl.getUniformLocation(p, 'uSpeed'), params.speed);
      if (params.targetRgb) {
        gl.uniform3f(
          gl.getUniformLocation(p, 'uTargetColor'),
          params.targetRgb[0] / 255,
          params.targetRgb[1] / 255,
          params.targetRgb[2] / 255,
        );
        gl.uniform1f(gl.getUniformLocation(p, 'uHasTarget'), 1.0);
      } else {
        gl.uniform3f(gl.getUniformLocation(p, 'uTargetColor'), 0, 0, 0);
        gl.uniform1f(gl.getUniformLocation(p, 'uHasTarget'), 0.0);
      }
      gl.uniform1f(gl.getUniformLocation(p, 'uPullStrength'), params.pullStrength);
      gl.uniform1f(gl.getUniformLocation(p, 'uMixProgress'), params.mixProgress);
      gl.uniform1f(gl.getUniformLocation(p, 'uAspect'), aspect);
    });
  }

  applyTossHalf(cutProgress: number, commit: boolean): void {
    const clamped = Math.max(0, Math.min(1, cutProgress));
    this.activeCutProgress = commit ? -1 : clamped;

    if (commit) {
      this.runSimPass(this.tossCommitProg, () => {
        // Uniforms uColorTex and uHeightTex are bound by runSimPass.
      });
    }
  }

  applyFinishBlend(targetRgb: ReadonlyRgbTuple, blendStep: number): void {
    if (!this.buffers) return;
    const texelX = 1 / this.buffers.width;
    const texelY = 1 / this.buffers.height;

    this.runSimPass(this.finishProg, (gl, p) => {
      gl.uniform3f(
        gl.getUniformLocation(p, 'uTargetColor'),
        targetRgb[0] / 255,
        targetRgb[1] / 255,
        targetRgb[2] / 255,
      );
      gl.uniform1f(gl.getUniformLocation(p, 'uBlendStep'), blendStep);
      gl.uniform2f(gl.getUniformLocation(p, 'uTexelSize'), texelX, texelY);
    });
  }

  clear(): void {
    this.activeCutProgress = -1;
    this.clearSimBuffers();
  }

  render(): void {
    if (!this.displayProg || !this.buffers || this.contextLost || this.destroyed) return;
    const gl = this.gl;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasW, this.canvasH);
    gl.useProgram(this.displayProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.colorTex[this.readIdx]);
    gl.uniform1i(gl.getUniformLocation(this.displayProg, 'uColorTex'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.buffers.heightTex[this.readIdx]);
    gl.uniform1i(gl.getUniformLocation(this.displayProg, 'uHeightTex'), 1);

    gl.uniform3f(
      gl.getUniformLocation(this.displayProg, 'uSurfaceColor'),
      this.surfaceNorm[0],
      this.surfaceNorm[1],
      this.surfaceNorm[2],
    );
    gl.uniform2f(
      gl.getUniformLocation(this.displayProg, 'uTexelSize'),
      1 / this.buffers.width,
      1 / this.buffers.height,
    );
    gl.uniform1f(
      gl.getUniformLocation(this.displayProg, 'uCutProgress'),
      this.activeCutProgress,
    );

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
    if (this.dabProg) gl.deleteProgram(this.dabProg);
    if (this.strokeProg) gl.deleteProgram(this.strokeProg);
    if (this.tossCommitProg) gl.deleteProgram(this.tossCommitProg);
    if (this.finishProg) gl.deleteProgram(this.finishProg);
    if (this.displayProg) gl.deleteProgram(this.displayProg);
    if (this.vao) gl.deleteVertexArray(this.vao);

    this.dabProg = null;
    this.strokeProg = null;
    this.tossCommitProg = null;
    this.finishProg = null;
    this.displayProg = null;
    this.vao = null;

    // Explicitly release WebGL context memory on iOS Safari.
    if (!gl.isContextLost()) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
}
