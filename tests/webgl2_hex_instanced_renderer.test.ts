/**
 * [481-500] WebGL2 헥사 인스턴싱 렌더러 실험 — 단위 테스트
 * - 10,000 타일 인스턴스 버퍼 구성/벤치마크
 * - 단일 drawArraysInstanced 호출·divisor 설정·리소스 정리
 * - WebGL2 미지원/컴파일 실패 안전 폴백
 */

import { describe, it, expect, vi } from 'vitest';
import {
    HEX_INSTANCE_VERTEX_COUNT,
    DEFAULT_HEX_BENCHMARK_TILES,
    FRAME_BUDGET_MS_60FPS,
    parseHexColor,
    buildHexInstanceData,
    generateHexBenchmarkTiles,
    benchmarkHexInstanceBuild,
    buildOrthoMatrix,
    fitOrthoMatrix,
    WebGL2HexInstancedRenderer,
    runHexWebGL2Benchmark,
} from '../src/core/webgl2_hex_instanced_renderer.js';

function createMockGl(options: { compileOk?: boolean; linkOk?: boolean } = {}) {
    const gl = {
        VERTEX_SHADER: 0x8B31,
        FRAGMENT_SHADER: 0x8B30,
        COMPILE_STATUS: 0x8B81,
        LINK_STATUS: 0x8B82,
        ARRAY_BUFFER: 0x8892,
        STATIC_DRAW: 0x88E4,
        FLOAT: 0x1406,
        TRIANGLES: 0x0004,
        createShader: vi.fn(() => ({ id: Math.random() })),
        shaderSource: vi.fn(),
        compileShader: vi.fn(),
        getShaderParameter: vi.fn(() => options.compileOk ?? true),
        getShaderInfoLog: vi.fn(() => 'compile error'),
        deleteShader: vi.fn(),
        createProgram: vi.fn(() => ({ id: 'prog' })),
        attachShader: vi.fn(),
        linkProgram: vi.fn(),
        getProgramParameter: vi.fn(() => options.linkOk ?? true),
        getProgramInfoLog: vi.fn(() => 'link error'),
        deleteProgram: vi.fn(),
        getUniformLocation: vi.fn(() => ({ id: 'uniform' })),
        useProgram: vi.fn(),
        uniformMatrix4fv: vi.fn(),
        uniform1f: vi.fn(),
        createVertexArray: vi.fn(() => ({ id: 'vao' })),
        bindVertexArray: vi.fn(),
        deleteVertexArray: vi.fn(),
        createBuffer: vi.fn(() => ({ id: 'buf' })),
        bindBuffer: vi.fn(),
        bufferData: vi.fn(),
        deleteBuffer: vi.fn(),
        enableVertexAttribArray: vi.fn(),
        vertexAttribPointer: vi.fn(),
        vertexAttribDivisor: vi.fn(),
        drawArraysInstanced: vi.fn(),
        getError: vi.fn(() => 0),
    };
    return gl;
}

function mockCanvas(gl: ReturnType<typeof createMockGl> | null): HTMLCanvasElement {
    return {
        getContext: vi.fn(() => gl),
        width: 320,
        height: 200,
    } as unknown as HTMLCanvasElement;
}

describe('[481-500] WebGL2 헥사 인스턴스 데이터', () => {
    it('10,000 타일을 offset vec3 + color vec4 배열로 결정적으로 생성한다', () => {
        const tiles = generateHexBenchmarkTiles();
        expect(tiles).toHaveLength(DEFAULT_HEX_BENCHMARK_TILES);
        expect(tiles).toHaveLength(10_000);
        expect(generateHexBenchmarkTiles(12)).toEqual(generateHexBenchmarkTiles(12));
        const data = buildHexInstanceData(tiles, 16);
        expect(data.instanceCount).toBe(10_000);
        expect(data.offsets).toHaveLength(10_000 * 3);
        expect(data.colors).toHaveLength(10_000 * 4);
        // 첫 타일 (0,0) → 월드 (0,0)
        expect(data.offsets[0]).toBe(0);
        expect(data.offsets[2]).toBe(0);
        expect(data.colors[3]).toBe(1);
        // 모든 값이 유한하다
        expect(Array.from(data.offsets).every(Number.isFinite)).toBe(true);
        expect(Array.from(data.colors).every(v => v >= 0 && v <= 1)).toBe(true);
    });

    it('hex 색상 파서는 #rgb/#rrggbb/#rrggbbaa 와 미지 값을 안전하게 다룬다', () => {
        expect(parseHexColor('#ffffff')).toEqual([1, 1, 1, 1]);
        expect(parseHexColor('#000000')).toEqual([0, 0, 0, 1]);
        expect(parseHexColor('#f00')).toEqual([1, 0, 0, 1]);
        const half = parseHexColor('#ff000080');
        expect(half[0]).toBe(1);
        expect(half[3]).toBeCloseTo(128 / 255, 5);
        expect(parseHexColor('not-a-color')).toEqual([1, 1, 1, 1]);
    });

    it('타일 수가 0이어도 빈 인스턴스 데이터를 만든다', () => {
        const data = buildHexInstanceData([], 16);
        expect(data.instanceCount).toBe(0);
        expect(data.offsets).toHaveLength(0);
        expect(data.colors).toHaveLength(0);
    });

    it('CPU 인스턴스 준비 벤치마크 — 10,000 타일이 60fps 프레임 예산 안에 든다', () => {
        const result = benchmarkHexInstanceBuild(generateHexBenchmarkTiles(), 20);
        expect(result.tileCount).toBe(10_000);
        expect(result.frames).toBe(20);
        expect(result.budgetMs).toBeCloseTo(FRAME_BUDGET_MS_60FPS, 5);
        expect(result.avgFrameMs).toBeGreaterThanOrEqual(0);
        expect(result.withinBudget).toBe(true);
        expect(result.estimatedFps).toBeGreaterThan(60);
    });

    it('직교 투영 행렬은 16개 원소와 유한 값을 가지며 타일 범위를 포함한다', () => {
        const identity = buildOrthoMatrix(-1, 1, -1, 1, -1, 1);
        expect(identity).toHaveLength(16);
        expect(identity[15]).toBe(1);
        const data = buildHexInstanceData(generateHexBenchmarkTiles(100, 10), 16);
        const fit = fitOrthoMatrix(data, 16);
        expect(fit).toHaveLength(16);
        expect(Array.from(fit).every(Number.isFinite)).toBe(true);
        // x/z 스케일은 양수(원점 기준 2/(right-left))여야 한다
        expect(fit[0]).toBeGreaterThan(0);
        expect(fit[5]).toBeGreaterThan(0);
    });
});

describe('[481-500] WebGL2HexInstancedRenderer', () => {
    it('10,000 타일을 단일 drawArraysInstanced 호출로 렌더링한다', () => {
        const gl = createMockGl();
        const renderer = WebGL2HexInstancedRenderer.create(mockCanvas(gl));
        expect(renderer).not.toBeNull();
        const tiles = generateHexBenchmarkTiles(10_000);

        const data = renderer!.setTiles(tiles, 16);
        expect(data.instanceCount).toBe(10_000);
        expect(renderer!.instanceCountValue).toBe(10_000);
        expect(renderer!.tileCountValue).toBe(10_000);

        // 정점 버퍼 업로드 크기 = offset 10000×3 floats + color 10000×4 floats
        const uploaded = gl.bufferData.mock.calls.map((c: unknown[]) => (c[1] as Float32Array).length);
        expect(uploaded).toEqual([30_000, 40_000]);

        // 인스턴스 속성 divisor 설정 — 위치(0)와 색상(1) 모두 per-instance
        expect(gl.vertexAttribDivisor).toHaveBeenCalledWith(0, 1);
        expect(gl.vertexAttribDivisor).toHaveBeenCalledWith(1, 1);

        renderer!.setViewProjection(fitOrthoMatrix(data, 16));
        renderer!.render();
        renderer!.render();
        renderer!.render();

        expect(gl.drawArraysInstanced).toHaveBeenCalledTimes(3);
        expect(gl.drawArraysInstanced).toHaveBeenCalledWith(
            gl.TRIANGLES, 0, HEX_INSTANCE_VERTEX_COUNT, 10_000,
        );
        expect(renderer!.drawCallCount).toBe(3);
        expect(gl.uniformMatrix4fv).toHaveBeenCalled();
        expect(gl.uniform1f).toHaveBeenCalledWith(expect.anything(), 16);
    });

    it('빈 타일 목록은 draw 호출을 하지 않고 dispose 후에도 렌더하지 않는다', () => {
        const gl = createMockGl();
        const renderer = WebGL2HexInstancedRenderer.create(mockCanvas(gl))!;
        renderer.setTiles([]);
        renderer.render();
        expect(gl.drawArraysInstanced).not.toHaveBeenCalled();

        renderer.setTiles(generateHexBenchmarkTiles(10));
        renderer.render();
        expect(gl.drawArraysInstanced).toHaveBeenCalledTimes(1);

        renderer.dispose();
        renderer.render();
        expect(gl.drawArraysInstanced).toHaveBeenCalledTimes(1);
        expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
        expect(gl.deleteVertexArray).toHaveBeenCalledTimes(1);
        expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
    });

    it('WebGL2 컨텍스트가 없거나 셰이더 컴파일이 실패하면 null 로 폴백한다', () => {
        expect(WebGL2HexInstancedRenderer.create(mockCanvas(null))).toBeNull();

        const failingGl = createMockGl({ compileOk: false });
        expect(WebGL2HexInstancedRenderer.create(mockCanvas(failingGl))).toBeNull();
        expect(failingGl.deleteShader).toHaveBeenCalled();

        const linkFailGl = createMockGl({ linkOk: false });
        expect(WebGL2HexInstancedRenderer.create(mockCanvas(linkFailGl))).toBeNull();
        expect(linkFailGl.deleteProgram).toHaveBeenCalled();
    });

    it('Node(문서 없음) 환경에서는 runHexWebGL2Benchmark 가 미지원 결과를 돌려준다', () => {
        const stats = runHexWebGL2Benchmark();
        expect(stats.supported).toBe(false);
        expect(stats.contextVersion).toBe(0);
        expect(stats.tileCount).toBe(10_000);
        expect(stats.instanceCount).toBe(0);
        expect(stats.drawCalls).toBe(0);
        expect(stats.glError).toBe(0);
    });
});
