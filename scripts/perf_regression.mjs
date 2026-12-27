#!/usr/bin/env node
// 성능 회귀 알림 — A* 경로 탐색 / 관계망 렌더링 벤치마크 CI 임계값 경고 [401-420]
// 사용: node scripts/perf_regression.mjs (프로젝트 루트, dist 빌드 필요)
// 종료 코드: 회귀 감지 시 1, 그 외 0.

import { performance } from 'node:perf_hooks';
import { AStarHexPathfinder } from '../dist/src/core/astar_hex_pathfinder.js';
import { RelationshipGraphViewer } from '../dist/src/core/relationship_graph_viewer.js';
import { PERF_THRESHOLDS, evaluatePerfSuite } from '../dist/src/core/perf_regression_guard.js';

// ---- A* 벤치마크: 25×25 그리드 다중 질의 ----
function benchmarkAstar() {
    const pathfinder = new AStarHexPathfinder();
    const passable = () => true;
    const cost = () => 1;
    const start = { q: 0, r: 0 };
    const end = { q: 24, r: 24 };

    // 워밍업
    for (let i = 0; i < 5; i++) pathfinder.findPath(start, end, passable, cost);

    const iters = 50;
    const times = [];
    for (let i = 0; i < iters; i++) {
        const t0 = performance.now();
        pathfinder.findPath(start, end, passable, cost);
        times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return times[Math.floor(times.length / 2)];
}

// ---- 관계망 렌더 벤치마크: 1,000노드 · 5,000엣지 ----
function buildGalaxyGraph() {
    const officers = 1000;
    const links = 5000;
    const nodes = Array.from({ length: officers }, (_, i) => ({
        id: `off_${i}`, label: `무장${i}`, group: `fac_${i % 10}`,
        radius: 8, color: '#e74c3c', x: (i % 40) * 40, y: Math.floor(i / 40) * 30,
        vx: 0, vy: 0,
    }));
    const unique = new Set();
    for (let i = 1; i < officers; i++) unique.add(`${i - 1}-${i}`);
    let seed = 0x2f6e2b1;
    const nextRand = () => (seed = (seed * 1664525 + 1013904223) >>> 0);
    let attempts = 0;
    while (unique.size < links && attempts < links * 20) {
        const a = nextRand() % officers;
        const b = nextRand() % officers;
        if (a !== b) unique.add(`${a}-${b}`);
        attempts++;
    }
    const edgeList = Array.from(unique, (key) => {
        const [s, t] = key.split('-').map(Number);
        return { source: nodes[s].id, target: nodes[t].id };
    });
    return {
        nodes,
        links: edgeList.map((e) => ({
            source: e.source, target: e.target, type: 'FRIEND',
            affinity: 50, color: '#27ae60', width: 1.5,
        })),
    };
}

function createCountingCanvas() {
    const callCounts = {};
    const count = (name) => { callCounts[name] = (callCounts[name] ?? 0) + 1; };
    const ctx = {
        clearRect: () => count('clearRect'),
        save: () => count('save'),
        restore: () => count('restore'),
        translate: () => {}, scale: () => {},
        beginPath: () => count('beginPath'),
        moveTo: () => {}, lineTo: () => {},
        stroke: () => count('stroke'),
        arc: () => {}, fill: () => count('fill'),
        fillText: () => count('fillText'),
        set fillStyle(_) {}, set strokeStyle(_) {}, set lineWidth(_) {},
        set font(_) {}, set textAlign(_) {},
    };
    const canvas = { width: 1600, height: 900, getContext: () => ctx };
    return { canvas, callCounts };
}

function benchmarkGraph() {
    const viewer = new RelationshipGraphViewer();
    const graph = buildGalaxyGraph();
    const { canvas, callCounts } = createCountingCanvas();
    viewer.attachCanvas(canvas);

    // 워밍업
    viewer.render(graph);

    callCounts.stroke = 0;
    callCounts.fill = 0;
    callCounts.fillText = 0;

    const times = [];
    const iters = 5;
    for (let i = 0; i < iters; i++) {
        const t0 = performance.now();
        viewer.render(graph);
        times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const medianMs = times[Math.floor(times.length / 2)];
    const frames = iters;
    const drawsPerFrame = Math.round(((callCounts.stroke ?? 0) + (callCounts.fill ?? 0) + (callCounts.fillText ?? 0)) / frames);
    return { medianMs, drawsPerFrame };
}

const astarMs = benchmarkAstar();
const { medianMs: graphRenderMs, drawsPerFrame: graphDrawCalls } = benchmarkGraph();

const result = evaluatePerfSuite([
    { key: 'astarMs', value: astarMs, threshold: PERF_THRESHOLDS.astarMs },
    { key: 'graphRenderMs', value: graphRenderMs, threshold: PERF_THRESHOLDS.graphRenderMs },
    { key: 'graphDrawCalls', value: graphDrawCalls, threshold: PERF_THRESHOLDS.graphDrawCalls },
]);

for (const ann of result.annotations) console.log(ann);
console.log(`\nA* 중앙값: ${astarMs.toFixed(3)}ms | 그래프 렌더 중앙값: ${graphRenderMs.toFixed(3)}ms | draw calls/프레임: ${graphDrawCalls}`);

if (result.hasRegression) {
    console.error('성능 회귀 감지 — CI 실패');
    process.exit(1);
}
process.exit(0);
