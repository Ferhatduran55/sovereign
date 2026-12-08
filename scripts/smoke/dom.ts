/**
 * Minimal DOM + WebGL stand-ins so the *shell* (App → Game → SceneManager → HUD) can be booted in
 * Node. Real WebGL cannot run headless here, so the point is not to render: it is to reproduce the
 * "constructor throws → blank screen" failure class and prove the app now fails *gracefully*.
 */
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { pretendToBeVisual: true });

export interface WebGLMode {
  /** 'ok' = a fake context is returned, 'null' = getContext returns null (no WebGL at all),
   *  'throw' = getContext throws (blocked/disabled WebGL, some GPU driver states) */
  mode: 'ok' | 'null' | 'throw';
  /** With mode 'ok': start throwing from GL calls after this many, to imitate a GPU failure that
   *  happens *after* a successful start (driver reset, lost device, GPU process crash). */
  failAfter?: number;
}

const g = globalThis as unknown as Record<string, unknown>;

export function installDom(webgl: WebGLMode = { mode: 'ok' }): void {
  g.window = dom.window;
  g.document = dom.window.document;
  // Node 22 exposes `navigator` as a getter-only global
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLCanvasElement = dom.window.HTMLCanvasElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.PointerEvent = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.requestAnimationFrame = (cb: FrameRequestCallback): number => setTimeout(() => cb(performance.now()), 16) as unknown as number;
  g.cancelAnimationFrame = (id: number): void => clearTimeout(id);
  g.matchMedia = () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined });
  g.ResizeObserver = class {
    observe(): void {}
    disconnect(): void {}
  };
  g.IntersectionObserver = class {
    observe(): void {}
    disconnect(): void {}
  };
  g.Worker = class {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: ErrorEvent) => void) | null = null;
    postMessage(): void {}
    terminate(): void {}
  };
  const store = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  // canvas: 2D for minimap/sprites, WebGL per the requested mode
  const proto = dom.window.HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  proto.getContext = function getContext(this: HTMLCanvasElement, kind: string): unknown {
    if (kind === 'webgl2' || kind === 'webgl' || kind === 'experimental-webgl') {
      if (webgl.mode === 'throw') throw new Error('WebGL is disabled');
      return webgl.mode === 'null' ? null : fakeGL(webgl.failAfter);
    }
    return fake2D();
  };
  proto.toDataURL = () => 'data:image/png;base64,';
}

// the GL constants three.js actually reads; everything else gets a stable synthetic value
const GL_CONST: Record<string, number> = {
  VERSION: 0x1f02,
  SHADING_LANGUAGE_VERSION: 0x8b8c,
  VENDOR: 0x1f00,
  RENDERER: 0x1f01,
  MAX_TEXTURE_SIZE: 0x0d33,
  MAX_CUBE_MAP_TEXTURE_SIZE: 0x851c,
  MAX_TEXTURE_IMAGE_UNITS: 0x8872,
  MAX_VERTEX_TEXTURE_IMAGE_UNITS: 0x8b4c,
  MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8b4d,
  MAX_VERTEX_ATTRIBS: 0x8869,
  MAX_VERTEX_UNIFORM_VECTORS: 0x8dfb,
  MAX_VARYING_VECTORS: 0x8dfc,
  MAX_FRAGMENT_UNIFORM_VECTORS: 0x8dfd,
  MAX_SAMPLES: 0x8d57,
  MAX_3D_TEXTURE_SIZE: 0x8073,
  MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
  MAX_RENDERBUFFER_SIZE: 0x84e8,
  FRAMEBUFFER_COMPLETE: 0x8cd5,
  ACTIVE_UNIFORMS: 0x8b86,
  ACTIVE_ATTRIBUTES: 0x8b89,
  LINK_STATUS: 0x8b82,
  VALIDATE_STATUS: 0x8b83,
  COMPILE_STATUS: 0x8b81,
};

/** How many GL calls the stub has served — lets tests prove that drawing actually happened. */
export const glStats = { calls: 0 };

const synthetic = new Map<string, number>();
function constantFor(name: string): number {
  const known = GL_CONST[name];
  if (known !== undefined) return known;
  const cached = synthetic.get(name);
  if (cached !== undefined) return cached;
  const value = 0x9000 + synthetic.size;
  synthetic.set(name, value);
  return value;
}

/** A permissive GL stub: every method is a no-op, every constant is a number. */
function fakeGL(failAfter?: number): Record<string, unknown> {
  let calls = 0;
  void calls;
  const target: Record<string, unknown> = {
    canvas: null,
    drawingBufferWidth: 1024,
    drawingBufferHeight: 768,
    getExtension: () => null,
    getParameter: (p: number) =>
      p === GL_CONST.VERSION
        ? 'WebGL 2.0 (smoke)'
        : p === GL_CONST.SHADING_LANGUAGE_VERSION
          ? 'WebGL GLSL ES 3.00 (smoke)'
          : p === GL_CONST.VENDOR || p === GL_CONST.RENDERER
            ? 'sovereign-smoke'
            : 4096,
    getShaderParameter: () => true,
    // three.js iterates ACTIVE_UNIFORMS / ACTIVE_ATTRIBUTES and dereferences each entry, so an
    // int-returning `true` would produce "undefined.name" once per frame. Report none.
    // three.js walks these lists and reads `.name` off every entry, so hand back one benign item
    // (count 1) rather than an empty list with a non-zero count.
    getProgramParameter: (p: number) => (p === GL_CONST.ACTIVE_UNIFORMS || p === GL_CONST.ACTIVE_ATTRIBUTES ? 1 : true),
    getActiveUniform: () => ({ name: 'smokeUniform', size: 1, type: 5126 }),
    getActiveAttrib: () => ({ name: 'position', size: 3, type: 5126 }),
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    // three.js probes these during capability detection
    getContextAttributes: () => ({ alpha: true, antialias: true, depth: true, stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false }),
    isContextLost: () => false,
    getSupportedExtensions: () => [],
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    createShader: () => ({}),
    createProgram: () => ({}),
    createBuffer: () => ({}),
    createTexture: () => ({}),
    createFramebuffer: () => ({}),
    createRenderbuffer: () => ({}),
    createVertexArray: () => ({}),
    checkFramebufferStatus: () => 36053,
  };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop as string];
      // GL constants must be unique numbers: three.js feeds gl.VERSION into getParameter()
      if (typeof prop === 'string' && /^[A-Z0-9_]+$/.test(prop)) return constantFor(prop);
      return () => {
        glStats.calls++;
        if (failAfter !== undefined && ++calls > failAfter) throw new Error('simulated GPU failure during draw');
      };
    },
  });
}

function fake2D(): Record<string, unknown> {
  const noop = (): void => undefined;
  return {
    canvas: null,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: noop,
    drawImage: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    fillText: noop,
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    setTransform: noop,
  };
}

export const rootEl = (): HTMLElement => dom.window.document.getElementById('root') as HTMLElement;
