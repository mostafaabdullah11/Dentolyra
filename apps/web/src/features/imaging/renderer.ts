import { sampleGrey, windowed, type Alignment, type WindowSetting } from './compare';
import type { DecodedImage } from './dicom';

/**
 * Draws a decoded image with the dentist's adjustments (Phase 4b): window (contrast and brightness), sharpening
 * (unsharp mask), gamma and negative. WebGL2 does it on the graphics card in one pass, at the image's own resolution;
 * Canvas 2D does the same arithmetic on the processor when WebGL2 is missing or the image is larger than the card's
 * texture limit. Zoom, pan and rotation are not done here: they are a CSS transform of the canvas.
 *
 * The arithmetic, per value v (a greyscale modality value, or each colour channel 0–255):
 *   sharpened  s = v + amount · (v − blur(v)), blur = 3 × 3 Gaussian [1 2 1; 2 4 2; 1 2 1] / 16, edges clamped
 *   windowed   t = clamp((s − lo) · k, 0, 255), lo and k as in the DICOM linear window
 *   gamma      t = 255 · (t / 255)^(1 / gamma)
 *   level      floor(t), then 255 − level when negative
 * With no sharpening and gamma 1 this is exactly `renderWindow` from 4a.
 */

export interface Adjustments {
  center: number;
  width: number;
  invert: boolean;
  /** 0 (off) to 1 (strongest). */
  sharpen: number;
  /** 0.4 to 2.5; above 1 lightens the mid-tones, below 1 darkens them. */
  gamma: number;
}

export type RendererKind = 'webgl2' | 'canvas2d';

export interface Renderer {
  kind: RendererKind;
  /** Draws and returns the time taken in milliseconds (GPU work is flushed first so the time is real). */
  draw(a: Adjustments): number;
  dispose(): void;
}

/** Sharpen strength at the top of the slider. */
export const MAX_SHARPEN_AMOUNT = 1.5;
export const GAMMA_MIN = 0.4;
export const GAMMA_MAX = 2.5;

function windowParams(center: number, width: number) {
  const w = Math.max(1, width);
  return { lo: center - 0.5 - (w - 1) / 2, k: 255 / (w - 1 || 1) };
}

/** The CPU path: the same arithmetic as the shader, into RGBA bytes. */
export function renderAdjusted(img: DecodedImage, a: Adjustments, out: Uint8ClampedArray = new Uint8ClampedArray(img.width * img.height * 4)) {
  const { lo, k } = windowParams(a.center, a.width);
  const amount = Math.max(0, Math.min(1, a.sharpen)) * MAX_SHARPEN_AMOUNT;
  const gamma = Math.max(GAMMA_MIN, Math.min(GAMMA_MAX, a.gamma || 1));
  const inv = 1 / gamma;
  const { width: W, height: H } = img;
  const level = (s: number) => {
    let t = (s - lo) * k;
    t = t < 0 ? 0 : t > 255 ? 255 : t;
    if (gamma !== 1) t = 255 * Math.pow(t / 255, inv);
    const l = t | 0;
    return a.invert ? 255 - l : l;
  };
  const blurAt = (src: ArrayLike<number>, x: number, y: number, stride: number, c: number) => {
    const x0 = x > 0 ? x - 1 : 0;
    const x2 = x < W - 1 ? x + 1 : W - 1;
    const y0 = y > 0 ? y - 1 : 0;
    const y2 = y < H - 1 ? y + 1 : H - 1;
    const at = (xx: number, yy: number) => src[(yy * W + xx) * stride + c]!;
    return (at(x0, y0) + 2 * at(x, y0) + at(x2, y0) + 2 * at(x0, y) + 4 * at(x, y) + 2 * at(x2, y) + at(x0, y2) + 2 * at(x, y2) + at(x2, y2)) / 16;
  };
  if (img.grey) {
    const g = img.grey;
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        const v = g[i]!;
        const l = level(amount > 0 ? v + amount * (v - blurAt(g, x, y, 1, 0)) : v);
        const o = i * 4;
        out[o] = out[o + 1] = out[o + 2] = l;
        out[o + 3] = 255;
      }
  } else if (img.rgba) {
    const s = img.rgba;
    if (amount === 0) {
      const lut = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) lut[v] = level(v);
      for (let i = 0; i < W * H * 4; i += 4) {
        out[i] = lut[s[i]!]!;
        out[i + 1] = lut[s[i + 1]!]!;
        out[i + 2] = lut[s[i + 2]!]!;
        out[i + 3] = 255;
      }
    } else
      for (let y = 0, i = 0; y < H; y++)
        for (let x = 0; x < W; x++, i++) {
          const o = i * 4;
          for (let c = 0; c < 3; c++) {
            const v = s[o + c]!;
            out[o + c] = level(v + amount * (v - blurAt(s, x, y, 4, c)));
          }
          out[o + 3] = 255;
        }
  }
  return out;
}

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_tex;
uniform bool u_grey;
uniform bool u_invert;
uniform float u_lo;
uniform float u_k;
uniform float u_gamma;
uniform float u_amount;
uniform ivec2 u_size;
out vec4 outColor;

vec3 fetchAt(ivec2 p) {
  p = clamp(p, ivec2(0), u_size - 1);
  vec4 t = texelFetch(u_tex, p, 0);
  return u_grey ? vec3(t.r) : t.rgb * 255.0;
}

void main() {
  // Canvas row 0 is the bottom; image row 0 is the top.
  ivec2 p = ivec2(int(gl_FragCoord.x), u_size.y - 1 - int(gl_FragCoord.y));
  vec3 v = fetchAt(p);
  if (u_amount > 0.0) {
    vec3 b = fetchAt(p + ivec2(-1, -1)) + 2.0 * fetchAt(p + ivec2(0, -1)) + fetchAt(p + ivec2(1, -1))
           + 2.0 * fetchAt(p + ivec2(-1, 0)) + 4.0 * v + 2.0 * fetchAt(p + ivec2(1, 0))
           + fetchAt(p + ivec2(-1, 1)) + 2.0 * fetchAt(p + ivec2(0, 1)) + fetchAt(p + ivec2(1, 1));
    v = v + u_amount * (v - b / 16.0);
  }
  vec3 t = clamp((v - u_lo) * u_k, 0.0, 255.0);
  if (u_gamma != 1.0) t = 255.0 * pow(t / 255.0, vec3(1.0 / u_gamma));
  t = floor(t);
  if (u_invert) t = 255.0 - t;
  outColor = vec4(t / 255.0, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
  return s;
}

function webglRenderer(canvas: HTMLCanvasElement, img: DecodedImage): Renderer | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false, premultipliedAlpha: false, depth: false, stencil: false }) as WebGL2RenderingContext | null;
  } catch {
    return null;
  }
  // Test doubles and old browsers can hand back something that is not a WebGL2 context.
  if (!gl || typeof gl.texImage2D !== 'function' || typeof gl.createProgram !== 'function') return null;
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  if (img.width > max || img.height > max) return null;
  try {
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
    gl.useProgram(program);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // Greyscale goes up once as 32-bit floats: the full 16-bit range stays exact for window/level.
    if (img.grey) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, img.width, img.height, 0, gl.RED, gl.FLOAT, img.grey);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, img.rgba);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('texture upload');
    canvas.width = img.width;
    canvas.height = img.height;
    gl.viewport(0, 0, img.width, img.height);
    const u = (name: string) => gl.getUniformLocation(program, name);
    const loc = { grey: u('u_grey'), invert: u('u_invert'), lo: u('u_lo'), k: u('u_k'), gamma: u('u_gamma'), amount: u('u_amount'), size: u('u_size'), tex: u('u_tex') };
    gl.uniform1i(loc.tex, 0);
    gl.uniform1i(loc.grey, img.grey ? 1 : 0);
    gl.uniform2i(loc.size, img.width, img.height);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const context = gl;
    return {
      kind: 'webgl2',
      draw(a) {
        const t0 = performance.now();
        const { lo, k } = windowParams(a.center, a.width);
        context.uniform1f(loc.lo, lo);
        context.uniform1f(loc.k, k);
        context.uniform1f(loc.gamma, Math.max(GAMMA_MIN, Math.min(GAMMA_MAX, a.gamma || 1)));
        context.uniform1f(loc.amount, Math.max(0, Math.min(1, a.sharpen)) * MAX_SHARPEN_AMOUNT);
        context.uniform1i(loc.invert, a.invert ? 1 : 0);
        context.drawArrays(context.TRIANGLES, 0, 3);
        // Wait for the GPU so the reported time is the real cost, not just the command submission.
        const px = new Uint8Array(4);
        context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, px);
        return performance.now() - t0;
      },
      dispose() {
        context.deleteTexture(texture);
        context.deleteVertexArray(vao);
        context.deleteProgram(program);
      },
    };
  } catch {
    return null;
  }
}

function canvasRenderer(canvas: HTMLCanvasElement, img: DecodedImage): Renderer | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  canvas.width = img.width;
  canvas.height = img.height;
  let data: ImageData | null = null;
  return {
    kind: 'canvas2d',
    draw(a) {
      const t0 = performance.now();
      data ??= ctx.createImageData(img.width, img.height);
      renderAdjusted(img, a, data.data);
      ctx.putImageData(data, 0, 0);
      return performance.now() - t0;
    },
    dispose() {
      data = null;
    },
  };
}

/**
 * The best renderer this browser offers for the image. A canvas keeps the kind of context it first gets, so a caller
 * that needs to switch from WebGL2 to Canvas 2D (context lost) must give a fresh canvas.
 */
export function createRenderer(canvas: HTMLCanvasElement, img: DecodedImage, prefer: RendererKind = 'webgl2'): Renderer | null {
  if (prefer === 'webgl2') {
    const gl = webglRenderer(canvas, img);
    if (gl) return gl;
  }
  return canvasRenderer(canvas, img);
}

/* ---------------- Difference of two films (Phase 4c) ---------------- */

/**
 * Subtraction of two aligned radiographs, drawn in the earlier film's pixels. For each pixel c of the earlier film:
 *   a = mean over the 3 × 3 neighbourhood of the earlier film, windowed to 0–1
 *   b = mean over the same neighbourhood carried into the later film (bilinear), windowed, then gain · b + offset
 *   d = b − a (positive: lighter in the later film)
 * The earlier film is shown in grey; where |d| exceeds the threshold, orange (lighter later) or blue (darker later)
 * is mixed in, more strongly as |d| grows. Where the later film does not reach, the earlier film is dimmed.
 * The 3 × 3 mean keeps sensor noise from colouring every pixel.
 */
export interface DifferenceParams {
  before: WindowSetting;
  after: WindowSetting;
  alignment: Alignment;
  gain: number;
  offset: number;
  /** 0–1: the smallest change that is coloured. */
  threshold: number;
}

export interface DifferenceRenderer {
  kind: RendererKind;
  draw(p: DifferenceParams): number;
  dispose(): void;
}

/** Orange for "lighter in the later film", blue for "darker"; a pair that stays distinct in colour-blindness. */
export const DIFF_LIGHTER: [number, number, number] = [0.95, 0.55, 0.16];
export const DIFF_DARKER: [number, number, number] = [0.18, 0.49, 0.88];
/** How far past the threshold a change reaches full colour. */
const DIFF_RAMP = 0.12;
const DIFF_MAX_ALPHA = 0.85;
const DIM_OUTSIDE = 0.45;

export function renderDifference(before: DecodedImage, after: DecodedImage, p: DifferenceParams, out: Uint8ClampedArray = new Uint8ClampedArray(before.width * before.height * 4)) {
  const A = before.grey;
  if (!A || !after.grey) throw new Error('The difference view needs two greyscale radiographs.');
  const W = before.width;
  const H = before.height;
  const c = Math.cos(p.alignment.angle);
  const s = Math.sin(p.alignment.angle);
  const k = 1 / p.alignment.s;
  // Earlier-film point → later-film point, as a 2 × 2 matrix and an offset.
  const m00 = c * k;
  const m01 = s * k;
  const m10 = -s * k;
  const m11 = c * k;
  const o0 = -(m00 * p.alignment.tx + m01 * p.alignment.ty);
  const o1 = -(m10 * p.alignment.tx + m11 * p.alignment.ty);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let a = 0;
      let b = 0;
      let outside = false;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(W - 1, Math.max(0, x + dx));
          const yy = Math.min(H - 1, Math.max(0, y + dy));
          a += windowed(A[yy * W + xx]!, p.before);
          const px = x + dx + 0.5;
          const py = y + dy + 0.5;
          const v = sampleGrey(after, m00 * px + m01 * py + o0, m10 * px + m11 * py + o1);
          if (v === null) outside = true;
          else b += windowed(v, p.after);
        }
      a /= 9;
      const i = (y * W + x) * 4;
      let r = a;
      let g = a;
      let bl = a;
      if (outside) r = g = bl = a * DIM_OUTSIDE;
      else {
        const d = p.gain * (b / 9) + p.offset - a;
        const mag = Math.abs(d);
        if (mag > p.threshold) {
          const alpha = Math.min(1, (mag - p.threshold) / DIFF_RAMP) * DIFF_MAX_ALPHA;
          const col = d > 0 ? DIFF_LIGHTER : DIFF_DARKER;
          r = a * (1 - alpha) + col[0] * alpha;
          g = a * (1 - alpha) + col[1] * alpha;
          bl = a * (1 - alpha) + col[2] * alpha;
        }
      }
      out[i] = Math.floor(r * 255);
      out[i + 1] = Math.floor(g * 255);
      out[i + 2] = Math.floor(bl * 255);
      out[i + 3] = 255;
    }
  return out;
}

const DIFF_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_a;
uniform highp sampler2D u_b;
uniform ivec2 u_sizeA;
uniform ivec2 u_sizeB;
uniform vec2 u_winA; // lo, 1 / (width − 1)
uniform vec2 u_winB;
uniform mat2 u_m;    // earlier-film point → later-film point
uniform vec2 u_o;
uniform float u_gain;
uniform float u_offset;
uniform float u_threshold;
uniform vec3 u_lighter;
uniform vec3 u_darker;
out vec4 outColor;

float win(float v, vec2 w) { return clamp((v - w.x) * w.y, 0.0, 1.0); }

// Bilinear on pixel centres with clamped edges; false outside the later film (the CPU path's sampleGrey).
bool sampleB(vec2 q, out float v) {
  vec2 size = vec2(u_sizeB);
  if (q.x < 0.0 || q.y < 0.0 || q.x > size.x || q.y > size.y) return false;
  vec2 f = clamp(q - 0.5, vec2(0.0), size - 1.0);
  ivec2 i0 = ivec2(floor(f));
  ivec2 i1 = min(i0 + 1, u_sizeB - 1);
  vec2 u = f - vec2(i0);
  float v00 = texelFetch(u_b, i0, 0).r;
  float v10 = texelFetch(u_b, ivec2(i1.x, i0.y), 0).r;
  float v01 = texelFetch(u_b, ivec2(i0.x, i1.y), 0).r;
  float v11 = texelFetch(u_b, i1, 0).r;
  v = (v00 * (1.0 - u.x) + v10 * u.x) * (1.0 - u.y) + (v01 * (1.0 - u.x) + v11 * u.x) * u.y;
  return true;
}

void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), u_sizeA.y - 1 - int(gl_FragCoord.y));
  float a = 0.0;
  float b = 0.0;
  bool outside = false;
  for (int dy = -1; dy <= 1; dy++)
    for (int dx = -1; dx <= 1; dx++) {
      ivec2 n = clamp(p + ivec2(dx, dy), ivec2(0), u_sizeA - 1);
      a += win(texelFetch(u_a, n, 0).r, u_winA);
      vec2 c = vec2(p + ivec2(dx, dy)) + 0.5;
      float v;
      if (sampleB(u_m * c + u_o, v)) b += win(v, u_winB);
      else outside = true;
    }
  a /= 9.0;
  vec3 col = vec3(a);
  if (outside) col = vec3(a * ${DIM_OUTSIDE.toFixed(2)});
  else {
    float d = u_gain * (b / 9.0) + u_offset - a;
    float mag = abs(d);
    if (mag > u_threshold) {
      float alpha = min(1.0, (mag - u_threshold) / ${DIFF_RAMP.toFixed(2)}) * ${DIFF_MAX_ALPHA.toFixed(2)};
      col = mix(vec3(a), d > 0.0 ? u_lighter : u_darker, alpha);
    }
  }
  outColor = vec4(floor(col * 255.0) / 255.0, 1.0);
}`;

function winUniform(w: WindowSetting): [number, number] {
  const width = Math.max(1, w.width);
  return [w.center - 0.5 - (width - 1) / 2, 1 / (width - 1 || 1)];
}

function inverseMatrix(a: Alignment) {
  const c = Math.cos(a.angle);
  const s = Math.sin(a.angle);
  const k = 1 / a.s;
  const m = [c * k, -s * k, s * k, c * k]; // column-major: [m00, m10, m01, m11]
  const o = [-(c * k * a.tx + s * k * a.ty), -(-s * k * a.tx + c * k * a.ty)];
  return { m, o };
}

function webglDifference(canvas: HTMLCanvasElement, before: DecodedImage, after: DecodedImage): DifferenceRenderer | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false, premultipliedAlpha: false, depth: false, stencil: false }) as WebGL2RenderingContext | null;
  } catch {
    return null;
  }
  if (!gl || typeof gl.texImage2D !== 'function' || typeof gl.createProgram !== 'function' || !before.grey || !after.grey) return null;
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  if (Math.max(before.width, before.height, after.width, after.height) > max) return null;
  try {
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, DIFF_FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
    gl.useProgram(program);
    const upload = (unit: number, img: DecodedImage) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, img.width, img.height, 0, gl.RED, gl.FLOAT, img.grey);
      return t;
    };
    const ta = upload(0, before);
    const tb = upload(1, after);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('texture upload');
    canvas.width = before.width;
    canvas.height = before.height;
    gl.viewport(0, 0, before.width, before.height);
    const u = (name: string) => gl.getUniformLocation(program, name);
    gl.uniform1i(u('u_a'), 0);
    gl.uniform1i(u('u_b'), 1);
    gl.uniform2i(u('u_sizeA'), before.width, before.height);
    gl.uniform2i(u('u_sizeB'), after.width, after.height);
    gl.uniform3fv(u('u_lighter'), DIFF_LIGHTER);
    gl.uniform3fv(u('u_darker'), DIFF_DARKER);
    const loc = { winA: u('u_winA'), winB: u('u_winB'), m: u('u_m'), o: u('u_o'), gain: u('u_gain'), offset: u('u_offset'), threshold: u('u_threshold') };
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const context = gl;
    return {
      kind: 'webgl2',
      draw(p) {
        const t0 = performance.now();
        const { m, o } = inverseMatrix(p.alignment);
        context.uniform2fv(loc.winA, winUniform(p.before));
        context.uniform2fv(loc.winB, winUniform(p.after));
        context.uniformMatrix2fv(loc.m, false, m);
        context.uniform2fv(loc.o, o);
        context.uniform1f(loc.gain, p.gain);
        context.uniform1f(loc.offset, p.offset);
        context.uniform1f(loc.threshold, p.threshold);
        context.drawArrays(context.TRIANGLES, 0, 3);
        const px = new Uint8Array(4);
        context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, px);
        return performance.now() - t0;
      },
      dispose() {
        context.deleteTexture(ta);
        context.deleteTexture(tb);
        context.deleteVertexArray(vao);
        context.deleteProgram(program);
      },
    };
  } catch {
    return null;
  }
}

/** The difference of two greyscale radiographs, on the graphics card when possible. */
export function createDifferenceRenderer(canvas: HTMLCanvasElement, before: DecodedImage, after: DecodedImage, prefer: RendererKind = 'webgl2'): DifferenceRenderer | null {
  if (!before.grey || !after.grey) return null;
  if (prefer === 'webgl2') {
    const gl = webglDifference(canvas, before, after);
    if (gl) return gl;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  canvas.width = before.width;
  canvas.height = before.height;
  let data: ImageData | null = null;
  return {
    kind: 'canvas2d',
    draw(p) {
      const t0 = performance.now();
      data ??= ctx.createImageData(before.width, before.height);
      renderDifference(before, after, p, data.data);
      ctx.putImageData(data, 0, 0);
      return performance.now() - t0;
    },
    dispose() {
      data = null;
    },
  };
}
