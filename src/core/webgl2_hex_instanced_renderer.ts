/**
 * [481-500] WebGL2 헥사 인스턴싱 렌더러 실험 — WebGL2HexInstancedRenderer
 * 파일: src/core/webgl2_hex_instanced_renderer.ts
 *
 * 목적:
 *  - 10,000개 이상의 헥사곤 타일을 단일 drawArraysInstanced 호출로 렌더링한다.
 *  - 타일 위치/높이/색상은 인스턴스 속성 버퍼(offset vec3 + color vec4)로만 전달한다.
 *  - 헥사곤 정점은 gl_VertexID(WebGL2)로 셰이더 안에서 생성해 정점 버퍼를 아낀다.
 *
 * 벤치마크:
 *  - `benchmarkHexInstanceBuild` — 10,000 타일 인스턴스 버퍼 준비의 CPU 프레임 비용
 *  - `runHexWebGL2Benchmark` — 실제 WebGL2 컨텍스트에서 10,000 인스턴스 프레임 시간 측정
 */

export const HEX_INSTANCE_VERTEX_COUNT = 18; // 6 삼각형(부채꼴) = 6 × 3 정점
export const DEFAULT_HEX_BENCHMARK_TILES = 10_000;
export const FRAME_BUDGET_MS_60FPS = 1000 / 60;

/** 인스턴스로 그릴 타일 최소 데이터 */
export interface HexInstanceTile {
    readonly q: number;
    readonly r: number;
    readonly height: number;
    readonly color: string;
}

export interface HexInstanceData {
    /** 인스턴스당 vec3 (x, y, z) — 3 floats × N */
    readonly offsets: Float32Array;
    /** 인스턴스당 vec4 (r, g, b, a) — 4 floats × N */
    readonly colors: Float32Array;
    readonly instanceCount: number;
}

export interface HexInstanceBenchmark {
    readonly tileCount: number;
    readonly frames: number;
    readonly avgFrameMs: number;
    readonly budgetMs: number;
    readonly withinBudget: boolean;
    readonly estimatedFps: number;
}

export interface HexWebGL2Stats {
    readonly supported: boolean;
    readonly contextVersion: 0 | 2;
    readonly tileCount: number;
    readonly instanceCount: number;
    readonly frames: number;
    readonly drawCalls: number;
    readonly drawCallsPerFrame: number;
    readonly avgFrameMs: number;
    readonly estimatedFps: number;
    readonly budgetMs: number;
    readonly within60FpsBudget: boolean;
    readonly glError: number;
}

const colorCache = new Map<string, readonly [number, number, number, number]>();

/** axial(q, r) → 월드 x/z — `hex_map_3d_renderer.ts` 의 hexToWorld 와 같은 식 (three 의존 없이 유지) */
function hexAxialToWorld(q: number, r: number, hexSize: number): { x: number; z: number } {
    const x = hexSize * (Math.sqrt(3) * q + Math.sqrt(3) / 2 * r);
    const z = hexSize * (1.5 * r);
    return { x, z };
}

/** '#rgb' / '#rrggbb' 색상을 0~1 RGBA 로 파싱한다 (미지 값은 흰색). */
export function parseHexColor(hex: string): readonly [number, number, number, number] {
    const cached = colorCache.get(hex);
    if (cached) return cached;
    let out: readonly [number, number, number, number] = [1, 1, 1, 1];
    if (typeof hex === 'string' && hex.startsWith('#')) {
        const body = hex.slice(1);
        if (body.length === 3) {
            const r = parseInt(body[0] + body[0], 16);
            const g = parseInt(body[1] + body[1], 16);
            const b = parseInt(body[2] + body[2], 16);
            if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
                out = [r / 255, g / 255, b / 255, 1];
            }
        } else if (body.length === 6 || body.length === 8) {
            const r = parseInt(body.slice(0, 2), 16);
            const g = parseInt(body.slice(2, 4), 16);
            const b = parseInt(body.slice(4, 6), 16);
            const a = body.length === 8 ? parseInt(body.slice(6, 8), 16) : 255;
            if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b) && !Number.isNaN(a)) {
                out = [r / 255, g / 255, b / 255, a / 255];
            }
        }
    }
    colorCache.set(hex, out);
    return out;
}

/** 타일 배열을 WebGL2 인스턴스 속성 배열(offset vec3 + color vec4)로 변환한다. */
export function buildHexInstanceData(
    tiles: readonly HexInstanceTile[],
    hexSize: number = 16,
): HexInstanceData {
    const n = tiles.length;
    const offsets = new Float32Array(n * 3);
    const colors = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
        const tile = tiles[i];
        const world = hexAxialToWorld(tile.q, tile.r, hexSize);
        const o = i * 3;
        offsets[o] = world.x;
        offsets[o + 1] = Number.isFinite(tile.height) ? tile.height : 0;
        offsets[o + 2] = world.z;
        const c = parseHexColor(tile.color);
        const k = i * 4;
        colors[k] = c[0];
        colors[k + 1] = c[1];
        colors[k + 2] = c[2];
        colors[k + 3] = c[3];
    }
    return { offsets, colors, instanceCount: n };
}

const BENCHMARK_PALETTE: readonly string[] = [
    '#68d391', '#48bb78', '#276749', '#8b4513',
    '#2b6cb0', '#6b4423', '#d69e2e', '#a0aec0',
];

/** 결정적 10,000 타일 그리드 — 벤치마크/테스트용 */
export function generateHexBenchmarkTiles(
    count: number = DEFAULT_HEX_BENCHMARK_TILES,
    columns: number = 100,
): HexInstanceTile[] {
    const safeCount = Math.max(0, Math.floor(count));
    const cols = Math.max(1, Math.floor(columns));
    const tiles: HexInstanceTile[] = new Array(safeCount);
    for (let i = 0; i < safeCount; i++) {
        const q = i % cols;
        const r = Math.floor(i / cols);
        // 홀수 행을 반칸 밀어 육각형 벌집 배치를 만든다
        const shiftedQ = q + (r % 2 === 0 ? 0 : 0.5);
        tiles[i] = {
            q: shiftedQ,
            r,
            height: (i % 37) * 0.8,
            color: BENCHMARK_PALETTE[i % BENCHMARK_PALETTE.length],
        };
    }
    return tiles;
}

const now = (): number =>
    (typeof performance !== 'undefined' && typeof performance.now === 'function')
        ? performance.now()
        : Date.now();

/**
 * CPU 프레임 비용 벤치마크 — 인스턴스 버퍼 준비(build)에 걸리는 평균 시간(ms).
 * 10,000 타일에서 60fps 프레임 예산(16.67ms) 안에 드는지 판정한다.
 */
export function benchmarkHexInstanceBuild(
    tiles: readonly HexInstanceTile[] = generateHexBenchmarkTiles(),
    frames: number = 60,
    hexSize: number = 16,
): HexInstanceBenchmark {
    const safeFrames = Math.max(1, Math.floor(frames));
    // JIT 워밍업 1회
    buildHexInstanceData(tiles, hexSize);
    const start = now();
    for (let i = 0; i < safeFrames; i++) {
        buildHexInstanceData(tiles, hexSize);
    }
    const elapsed = now() - start;
    const avgFrameMs = elapsed / safeFrames;
    return {
        tileCount: tiles.length,
        frames: safeFrames,
        avgFrameMs,
        budgetMs: FRAME_BUDGET_MS_60FPS,
        withinBudget: avgFrameMs <= FRAME_BUDGET_MS_60FPS,
        estimatedFps: avgFrameMs > 0 ? 1000 / avgFrameMs : Infinity,
    };
}

// ============================================================
// WebGL2 인스턴싱 렌더러
// ============================================================

const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_offset;
layout(location = 1) in vec4 a_color;

uniform mat4 u_viewProj;
uniform float u_hexSize;

out vec4 v_color;

const vec2 HEX_CORNERS[6] = vec2[6](
    vec2(0.5, 0.8660254),
    vec2(-0.5, 0.8660254),
    vec2(-1.0, 0.0),
    vec2(-0.5, -0.8660254),
    vec2(0.5, -0.8660254),
    vec2(1.0, 0.0)
);

void main() {
    int tri = gl_VertexID / 3;
    int cornerIndex = gl_VertexID % 3;
    // cornerIndex 0 -> 중심, 1 -> 현재 꼭짓점, 2 -> 다음 꼭짓점
    int c0 = tri;
    int c1 = (tri + 1) % 6;
    vec2 local = cornerIndex == 0
        ? vec2(0.0)
        : (cornerIndex == 1 ? HEX_CORNERS[c0] : HEX_CORNERS[c1]);
    vec3 world = a_offset + vec3(local.x * u_hexSize, 0.0, local.y * u_hexSize);
    // 탑다운 실험 뷰 — x/z 평면을 화면에, 타일 높이는 깊이로 사용한다.
    gl_Position = u_viewProj * vec4(world.x, world.z, -a_offset.y, 1.0);
    v_color = a_color;
}
`;

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec4 v_color;
out vec4 outColor;

void main() {
    outColor = v_color;
}
`;

/** 단순 직교 투영 행렬 (컬럼 메이저, WebGL NDC z ∈ [-1,1]) */
export function buildOrthoMatrix(
    left: number, right: number, bottom: number, top: number,
    near: number, far: number,
): Float32Array {
    const lr = right - left;
    const bt = top - bottom;
    const fn = far - near;
    const m = new Float32Array(16);
    m[0] = 2 / lr;
    m[5] = 2 / bt;
    m[10] = -2 / fn;
    m[12] = -(right + left) / lr;
    m[13] = -(top + bottom) / bt;
    m[14] = -(far + near) / fn;
    m[15] = 1;
    return m;
}

/** 인스턴스 데이터에서 화면에 맞는 직교 행렬을 계산한다 (약간의 여백 포함) */
export function fitOrthoMatrix(data: HexInstanceData, hexSize: number = 16): Float32Array {
    if (data.instanceCount === 0) return buildOrthoMatrix(-1, 1, -1, 1, -1, 1);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < data.instanceCount; i++) {
        const x = data.offsets[i * 3];
        const z = data.offsets[i * 3 + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
    }
    const pad = hexSize * 2;
    return buildOrthoMatrix(minX - pad, maxX + pad, minZ - pad, maxZ + pad, -1000, 1000);
}

export class WebGL2HexInstancedRenderer {
    private readonly gl: WebGL2RenderingContext;
    private readonly program: WebGLProgram;
    private readonly vao: WebGLVertexArrayObject;
    private readonly offsetBuffer: WebGLBuffer;
    private readonly colorBuffer: WebGLBuffer;
    private readonly viewProjLoc: WebGLUniformLocation | null;
    private readonly hexSizeLoc: WebGLUniformLocation | null;
    private viewProj: Float32Array = buildOrthoMatrix(-1, 1, -1, 1, -1, 1);
    private hexSize = 16;
    private instanceCount = 0;
    private tileCount = 0;
    private drawCalls = 0;
    private disposed = false;

    private constructor(gl: WebGL2RenderingContext) {
        this.gl = gl;
        this.program = WebGL2HexInstancedRenderer.linkProgram(gl);
        this.vao = this.requireResource(gl.createVertexArray(), 'VAO');
        this.offsetBuffer = this.requireResource(gl.createBuffer(), 'offset buffer');
        this.colorBuffer = this.requireResource(gl.createBuffer(), 'color buffer');
        this.viewProjLoc = gl.getUniformLocation(this.program, 'u_viewProj');
        this.hexSizeLoc = gl.getUniformLocation(this.program, 'u_hexSize');

        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.offsetBuffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(0, 1);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(1, 1);
        gl.bindVertexArray(null);
    }

    private requireResource<T>(value: T | null, name: string): T {
        if (value === null || value === undefined) {
            throw new Error(`[WebGL2HexInstancedRenderer] failed to create ${name}`);
        }
        return value;
    }

    private static compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
        const shader = gl.createShader(type);
        if (!shader) throw new Error('[WebGL2HexInstancedRenderer] failed to create shader');
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const log = gl.getShaderInfoLog(shader) ?? 'unknown';
            gl.deleteShader(shader);
            throw new Error(`[WebGL2HexInstancedRenderer] shader compile failed: ${log}`);
        }
        return shader;
    }

    private static linkProgram(gl: WebGL2RenderingContext): WebGLProgram {
        const vs = WebGL2HexInstancedRenderer.compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
        const fs = WebGL2HexInstancedRenderer.compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
        const program = gl.createProgram();
        if (!program) throw new Error('[WebGL2HexInstancedRenderer] failed to create program');
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const log = gl.getProgramInfoLog(program) ?? 'unknown';
            gl.deleteProgram(program);
            throw new Error(`[WebGL2HexInstancedRenderer] program link failed: ${log}`);
        }
        return program;
    }

    /** WebGL2 컨텍스트 생성 — 미지원 환경이면 null */
    static create(canvas: HTMLCanvasElement, options?: WebGLContextAttributes): WebGL2HexInstancedRenderer | null {
        let gl: WebGL2RenderingContext | null = null;
        try {
            gl = canvas.getContext('webgl2', options) as WebGL2RenderingContext | null;
        } catch {
            gl = null;
        }
        if (!gl) return null;
        try {
            return new WebGL2HexInstancedRenderer(gl);
        } catch {
            return null;
        }
    }

    setHexSize(size: number): void {
        if (Number.isFinite(size) && size > 0) this.hexSize = size;
    }

    setViewProjection(matrix: Float32Array): void {
        if (matrix.length === 16) this.viewProj = matrix;
    }

    /** 타일 데이터를 업로드하고 인스턴스 수를 갱신한다 */
    setTiles(tiles: readonly HexInstanceTile[], hexSize: number = this.hexSize): HexInstanceData {
        this.hexSize = hexSize;
        const data = buildHexInstanceData(tiles, hexSize);
        const gl = this.gl;
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.offsetBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, data.offsets, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, data.colors, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        this.instanceCount = data.instanceCount;
        this.tileCount = tiles.length;
        this.drawCalls = 0;
        return data;
    }

    /** 한 프레임 렌더 — 단일 drawArraysInstanced 호출 */
    render(): void {
        if (this.disposed || this.instanceCount === 0) return;
        const gl = this.gl;
        gl.useProgram(this.program);
        gl.uniformMatrix4fv(this.viewProjLoc, false, this.viewProj);
        gl.uniform1f(this.hexSizeLoc, this.hexSize);
        gl.bindVertexArray(this.vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, HEX_INSTANCE_VERTEX_COUNT, this.instanceCount);
        gl.bindVertexArray(null);
        this.drawCalls += 1;
    }

    get instanceCountValue(): number { return this.instanceCount; }
    get tileCountValue(): number { return this.tileCount; }
    get drawCallCount(): number { return this.drawCalls; }
    /** GL 오류 플래그 조회 — 렌더 후 호출하면 드라이버 오류를 확인할 수 있다 */
    getGlError(): number { return this.gl.getError(); }
    /** GPU 명령 큐 플러시 — 실측 벤치마크에서 프레임 완료 시점을 맞춘다 */
    finish(): void { this.gl.finish(); }

    dispose(): void {
        if (this.disposed) return;
        const gl = this.gl;
        gl.deleteBuffer(this.offsetBuffer);
        gl.deleteBuffer(this.colorBuffer);
        gl.deleteVertexArray(this.vao);
        gl.deleteProgram(this.program);
        this.instanceCount = 0;
        this.disposed = true;
    }
}

/**
 * 브라우저 WebGL2 실측 벤치마크 — 10,000 인스턴스 타일을 그려 프레임 시간을 잰다.
 * 컨텍스트를 만들 수 없으면 supported:false 를 돌려준다.
 */
export function runHexWebGL2Benchmark(options: {
    tileCount?: number;
    frames?: number;
    hexSize?: number;
    canvas?: HTMLCanvasElement;
} = {}): HexWebGL2Stats {
    const tileCount = options.tileCount ?? DEFAULT_HEX_BENCHMARK_TILES;
    const frames = Math.max(1, Math.floor(options.frames ?? 10));
    const hexSize = options.hexSize ?? 4;
    const budgetMs = FRAME_BUDGET_MS_60FPS;

    const unsupported: HexWebGL2Stats = {
        supported: false,
        contextVersion: 0,
        tileCount,
        instanceCount: 0,
        frames: 0,
        drawCalls: 0,
        drawCallsPerFrame: 0,
        avgFrameMs: 0,
        estimatedFps: 0,
        budgetMs,
        within60FpsBudget: false,
        glError: 0,
    };
    if (typeof document === 'undefined') return unsupported;

    let canvas = options.canvas;
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 200;
    }
    const renderer = WebGL2HexInstancedRenderer.create(canvas, {
        antialias: false, alpha: false, preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
    });
    if (!renderer) return unsupported;

    const tiles = generateHexBenchmarkTiles(tileCount);
    const data = renderer.setTiles(tiles, hexSize);
    renderer.setViewProjection(fitOrthoMatrix(data, hexSize));

    // 워밍업 2프레임(셰이더/버퍼 업로드) 후 본 측정
    renderer.render();
    renderer.render();
    const start = now();
    for (let i = 0; i < frames; i++) renderer.render();
    renderer.finish();
    const elapsed = now() - start;
    const avgFrameMs = elapsed / frames;
    const glError = renderer.getGlError();
    const drawCalls = renderer.drawCallCount;
    const stats: HexWebGL2Stats = {
        supported: true,
        contextVersion: 2,
        tileCount: renderer.tileCountValue,
        instanceCount: renderer.instanceCountValue,
        frames,
        drawCalls,
        drawCallsPerFrame: drawCalls / (frames + 2),
        avgFrameMs,
        estimatedFps: avgFrameMs > 0 ? 1000 / avgFrameMs : 0,
        budgetMs,
        within60FpsBudget: avgFrameMs <= budgetMs,
        glError,
    };
    renderer.dispose();
    return stats;
}
