import { SCENES } from './shaders/scenes';
import { COMPOSITE_FRAG, FINAL_FRAG, FULLSCREEN_VERT } from './shaders/post';

type UniformValue = number | readonly number[];
export type Uniforms = Record<string, UniformValue>;

interface Program {
  prog: WebGLProgram;
  locs: Map<string, WebGLUniformLocation | null>;
}

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

export interface RefOrbitData {
  data: Float32Array;
  len: number;
}

export interface FrameInput {
  sceneA: number;
  sceneB: number;
  mix: number; // 0 = only A, 1 = only B
  uniforms: Uniforms; // shared scene uniforms
  /** Extra uniforms for particular scenes (by index), e.g. deep-zoom parameters. */
  sceneUniforms?: Record<number, Uniforms>;
  feedback: number;
  bloom: number;
  exposure: number;
  flow: number;
  vivid: number;
  /** Hand stir for the trails: position and movement this frame, in screen units. */
  stir: [number, number, number, number];
  stirAmt: number;
  /** Travel into the picture: log-zoom this frame, smoothed speed, and total distance. */
  warp: number;
  speed: number;
  flyPos: number;
}

/**
 * WebGL2 renderer: scenes draw into an offscreen buffer at a reduced resolution
 * (auto-tuned for frame rate), then get composited with trails and upscaled with bloom.
 */
export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private scenes: (Program | null)[] = [];
  private composite: Program;
  private final: Program;
  private vao: WebGLVertexArrayObject;
  private sceneTargets: Target[] = [];
  private feedback: Target[] = [];
  private fbIndex = 0;
  private hdr: boolean;
  private refTex = new Map<number, { tex: WebGLTexture; version: number }>();
  scale = 0.6;
  private w = 0;
  private h = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.hdr = !!gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_float_linear');
    this.vao = gl.createVertexArray()!;
    this.composite = this.build(COMPOSITE_FRAG);
    this.final = this.build(FINAL_FRAG);
    // Compile the first scene now; the rest lazily on first use.
    this.scenes = SCENES.map(() => null);
    this.ensureScene(0);
  }

  /** Compile every scene in the background, one at a time so the picture keeps moving. */
  warmAll(i = 0) {
    if (i >= SCENES.length || this.gl.isContextLost()) return;
    try {
      this.ensureScene(i);
    } catch (e) {
      // Reported when someone opens the scene; the others must still load.
      console.warn(`[fractal] ${SCENES[i].name} does not compile here`, e);
    }
    setTimeout(() => this.warmAll(i + 1), 30);
  }

  /** Make sure a scene can be drawn; throws if this device can't compile it. */
  prepare(i: number) {
    this.ensureScene(i);
  }

  private ensureScene(i: number): Program {
    let p = this.scenes[i];
    if (!p) {
      p = this.build(SCENES[i].frag);
      this.scenes[i] = p;
    }
    return p;
  }

  private build(frag: string): Program {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error('Shader compile failed:\n' + log);
      }
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, FULLSCREEN_VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('Program link failed:\n' + gl.getProgramInfoLog(prog));
    }
    return { prog, locs: new Map() };
  }

  private makeTarget(w: number, h: number, wantMips: boolean): Target {
    const gl = this.gl;
    const mips = wantMips && this.hdr;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (this.hdr) {
      const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, w, h);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { fbo, tex, w, h };
  }

  private freeTarget(t: Target) {
    this.gl.deleteFramebuffer(t.fbo);
    this.gl.deleteTexture(t.tex);
  }

  /** Match the canvas to its CSS size and rebuild offscreen buffers if needed. */
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const ch = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    const sw = Math.max(64, Math.round(cw * this.scale));
    const sh = Math.max(64, Math.round(ch * this.scale));
    if (sw === this.w && sh === this.h) return;
    this.w = sw;
    this.h = sh;
    [...this.sceneTargets, ...this.feedback].forEach((t) => this.freeTarget(t));
    this.sceneTargets = [this.makeTarget(sw, sh, false), this.makeTarget(sw, sh, false)];
    this.feedback = [this.makeTarget(sw, sh, true), this.makeTarget(sw, sh, true)];
  }

  /** The graphics chip's name, for error messages. */
  get gpu(): string {
    const gl = this.gl;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? 'unknown');
  }

  get isHDR() {
    return this.hdr;
  }

  get sceneSize() {
    return { w: this.w, h: this.h };
  }

  private setUniforms(p: Program, u: Uniforms) {
    const gl = this.gl;
    for (const name in u) {
      let loc = p.locs.get(name);
      if (loc === undefined) {
        loc = gl.getUniformLocation(p.prog, name);
        p.locs.set(name, loc);
      }
      if (loc === null) continue;
      const v = u[name];
      if (typeof v === 'number') gl.uniform1f(loc, v);
      else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
      else if (v.length === 3) gl.uniform3f(loc, v[0], v[1], v[2]);
      else if (v.length === 4) gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
      else if (v.length === 9) gl.uniformMatrix3fv(loc, false, v);
    }
  }

  private setSampler(p: Program, name: string, unit: number, tex: WebGLTexture) {
    const gl = this.gl;
    let loc = p.locs.get(name);
    if (loc === undefined) {
      loc = gl.getUniformLocation(p.prog, name);
      p.locs.set(name, loc);
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (loc) gl.uniform1i(loc, unit);
  }

  /** Upload a deep-zoom reference orbit for a scene (only when its version changes). */
  setRef(index: number, orbit: RefOrbitData | null, version: number) {
    if (!orbit) return;
    const gl = this.gl;
    let entry = this.refTex.get(index);
    if (entry && entry.version === version) return;
    if (!entry) {
      entry = { tex: gl.createTexture()!, version: -1 };
      this.refTex.set(index, entry);
    }
    const W = 2048;
    const h = Math.max(1, Math.ceil(orbit.len / W));
    const buf = new Float32Array(W * h * 2);
    buf.set(orbit.data.subarray(0, Math.min(orbit.data.length, buf.length, orbit.len * 2)));
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, W, h, 0, gl.RG, gl.FLOAT, buf);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    entry.version = version;
  }

  private drawScene(index: number, target: Target, u: Uniforms, extra?: Uniforms) {
    const gl = this.gl;
    const p = this.ensureScene(index);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.w, target.h);
    gl.useProgram(p.prog);
    const ref = this.refTex.get(index);
    if (ref) this.setSampler(p, 'uRef', 3, ref.tex);
    this.setUniforms(p, { ...u, ...(extra ?? {}), uRes: [target.w, target.h] });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  render(f: FrameInput) {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    const [ta, tb] = this.sceneTargets;
    const crossfading = f.mix > 0.001 && f.mix < 0.999 && f.sceneA !== f.sceneB;
    const primary = f.mix >= 0.999 ? f.sceneB : f.sceneA;
    this.drawScene(primary, ta, f.uniforms, f.sceneUniforms?.[primary]);
    if (crossfading) this.drawScene(f.sceneB, tb, f.uniforms, f.sceneUniforms?.[f.sceneB]);

    // Composite + feedback into the ping-pong buffer.
    const prev = this.feedback[this.fbIndex];
    const next = this.feedback[1 - this.fbIndex];
    gl.bindFramebuffer(gl.FRAMEBUFFER, next.fbo);
    gl.viewport(0, 0, next.w, next.h);
    gl.useProgram(this.composite.prog);
    this.setSampler(this.composite, 'uA', 0, ta.tex);
    this.setSampler(this.composite, 'uB', 1, crossfading ? tb.tex : ta.tex);
    this.setSampler(this.composite, 'uPrev', 2, prev.tex);
    this.setUniforms(this.composite, {
      uRes: [next.w, next.h],
      uMix: crossfading ? f.mix : 0,
      uFeedback: f.feedback,
      uBeat: f.uniforms.uBeat as number,
      uTime: f.uniforms.uTime as number,
      uFlow: f.flow,
      uStir: f.stir,
      uStirAmt: f.stirAmt,
      uWarp: f.warp,
      uSpeed: f.speed,
      uFlyPos: f.flyPos,
      uPalA: f.uniforms.uPalA,
      uPalB: f.uniforms.uPalB,
      uPalC: f.uniforms.uPalC,
      uPalD: f.uniforms.uPalD,
      uHue: f.uniforms.uHue,
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, next.tex);
    if (this.hdr) gl.generateMipmap(gl.TEXTURE_2D);
    this.fbIndex = 1 - this.fbIndex;

    // Final pass to the screen.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.final.prog);
    this.setSampler(this.final, 'uSrc', 0, next.tex);
    this.setUniforms(this.final, {
      uRes: [this.canvas.width, this.canvas.height],
      uBeat: f.uniforms.uBeat as number,
      uHigh: f.uniforms.uHigh as number,
      uTime: f.uniforms.uTime as number,
      uBloom: this.hdr ? f.bloom : 0,
      uExposure: f.exposure,
      uVivid: f.vivid,
      uSpeed: f.speed,
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
