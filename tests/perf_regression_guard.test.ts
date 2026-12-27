import { describe, it, expect } from 'vitest';
import {
    PERF_THRESHOLDS,
    evaluatePerfMetric,
    formatPerfAnnotation,
    evaluatePerfSuite,
} from '../src/core/perf_regression_guard.js';

describe('[401-420] 성능 회귀 알림 가드', () => {
    it('임계값 이하 측정값은 ok 상태를 반환한다', () => {
        const r = evaluatePerfMetric('astarMs', 5, PERF_THRESHOLDS.astarMs);
        expect(r.status).toBe('ok');
        expect(r.message).toContain('정상');
    });

    it('경고 임계값 초과 시 warning 상태를 반환한다', () => {
        const r = evaluatePerfMetric('astarMs', 13, PERF_THRESHOLDS.astarMs);
        expect(r.status).toBe('warning');
        expect(r.message).toContain('경고 임계값');
    });

    it('회귀 임계값 이상 시 regression 상태를 반환한다', () => {
        const r = evaluatePerfMetric('astarMs', 40, PERF_THRESHOLDS.astarMs);
        expect(r.status).toBe('regression');
        expect(r.message).toContain('회귀 임계값');
    });

    it('경계값: warning 정확히 일치는 ok (초과가 아님)', () => {
        const r = evaluatePerfMetric('astarMs', 12, PERF_THRESHOLDS.astarMs);
        expect(r.status).toBe('ok');
    });

    it('경계값: regression 정확히 일치는 regression (이상)', () => {
        const r = evaluatePerfMetric('astarMs', 40, PERF_THRESHOLDS.astarMs);
        expect(r.status).toBe('regression');
    });

    it('NaN 측정값은 regression 으로 처리한다', () => {
        const r = evaluatePerfMetric('astarMs', NaN, PERF_THRESHOLDS.astarMs);
        expect(r.status).toBe('regression');
        expect(r.message).toContain('유효하지 않은');
    });

    it('음수 측정값은 regression 으로 처리한다', () => {
        const r = evaluatePerfMetric('astarMs', -1, PERF_THRESHOLDS.astarMs);
        expect(r.status).toBe('regression');
    });

    it('Infinity 측정값은 regression 으로 처리한다', () => {
        const r = evaluatePerfMetric('astarMs', Infinity, PERF_THRESHOLDS.astarMs);
        expect(r.status).toBe('regression');
    });

    it('formatPerfAnnotation: regression 은 ::error', () => {
        const ev = evaluatePerfMetric('astarMs', 40, PERF_THRESHOLDS.astarMs);
        expect(formatPerfAnnotation(ev).startsWith('::error')).toBe(true);
    });

    it('formatPerfAnnotation: warning 은 ::warning', () => {
        const ev = evaluatePerfMetric('astarMs', 13, PERF_THRESHOLDS.astarMs);
        expect(formatPerfAnnotation(ev).startsWith('::warning')).toBe(true);
    });

    it('formatPerfAnnotation: ok 는 [perf] 접두', () => {
        const ev = evaluatePerfMetric('astarMs', 5, PERF_THRESHOLDS.astarMs);
        expect(formatPerfAnnotation(ev).startsWith('[perf]')).toBe(true);
    });

    it('evaluatePerfSuite: 여러 지표 집계', () => {
        const result = evaluatePerfSuite([
            { key: 'astarMs', value: 5, threshold: PERF_THRESHOLDS.astarMs },
            { key: 'graphRenderMs', value: 50, threshold: PERF_THRESHOLDS.graphRenderMs },
            { key: 'graphDrawCalls', value: 8500, threshold: PERF_THRESHOLDS.graphDrawCalls },
        ]);
        expect(result.evaluations).toHaveLength(3);
        expect(result.hasRegression).toBe(true);
        expect(result.warnings).toHaveLength(1); // graphDrawCalls 8500 > 8200
        expect(result.annotations).toHaveLength(3);
    });

    it('evaluatePerfSuite: 회귀 없으면 hasRegression false', () => {
        const result = evaluatePerfSuite([
            { key: 'astarMs', value: 5, threshold: PERF_THRESHOLDS.astarMs },
        ]);
        expect(result.hasRegression).toBe(false);
        expect(result.warnings).toHaveLength(0);
    });

    it('PERF_THRESHOLDS 는 세 지표를 포함한다', () => {
        expect(Object.keys(PERF_THRESHOLDS)).toEqual(['astarMs', 'graphRenderMs', 'graphDrawCalls']);
    });
});