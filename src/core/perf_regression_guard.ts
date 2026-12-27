/**
 * [401-420] 성능 회귀 알림 가드 — A* 경로 탐색 / 관계망 렌더링 벤치마크 임계값
 * 파일: src/core/perf_regression_guard.ts
 *
 * 목적:
 *  - 벤치마크 측정값을 경고(warning)/회귀(regression) 임계값과 비교한다.
 *  - CI(GitHub Actions) 에서는 `::warning` / `::error` 애너테이션 문자열을 출력해
 *    PR 화면에 성능 회귀 알림을 띄운다.
 *  - 단위 테스트와 `scripts/perf_regression.mjs` 가 같은 임계값을 공유한다.
 */

export type PerfStatus = 'ok' | 'warning' | 'regression';

export interface PerfThreshold {
    /** 사람이 읽을 지표 이름 */
    readonly label: string;
    /** 단위 (ms, draws 등) */
    readonly unit: string;
    /** 이 값을 초과하면 경고 */
    readonly warning: number;
    /** 이 값 이상이면 성능 회귀(실패) */
    readonly regression: number;
}

/** 성능 지표 임계값 — CI 머신 노이즈를 고려한 여유값 */
export const PERF_THRESHOLDS = {
    /** A* 헥사 경로 탐색 평균 시간 (ms) — 25×25 그리드 다중 질의 */
    astarMs: {
        label: 'A* 헥사 경로 탐색',
        unit: 'ms',
        warning: 12,
        regression: 40,
    },
    /** 관계망 뷰어 1,000노드·5,000엣지 프레임 렌더 중앙값 (ms) */
    graphRenderMs: {
        label: '관계망 렌더링 (1,000노드/5,000엣지)',
        unit: 'ms',
        warning: 16,
        regression: 40,
    },
    /** 관계망 프레임당 draw call 수 */
    graphDrawCalls: {
        label: '관계망 draw call/프레임',
        unit: 'draws',
        warning: 8200,
        regression: 9000,
    },
} as const satisfies Record<string, PerfThreshold>;

export type PerfThresholdKey = keyof typeof PERF_THRESHOLDS;

export interface PerfEvaluation {
    readonly key: string;
    readonly value: number;
    readonly status: PerfStatus;
    readonly message: string;
}

/**
 * 측정값을 임계값과 비교한다.
 * - 비정상(NaN/음수) 측정은 회귀로 처리한다.
 * - regression 이상 → regression, warning 초과 → warning, 그 외 ok.
 */
export function evaluatePerfMetric(
    key: string,
    value: number,
    threshold: PerfThreshold,
): PerfEvaluation {
    if (!Number.isFinite(value) || value < 0) {
        return {
            key,
            value,
            status: 'regression',
            message: `${threshold.label}: 유효하지 않은 측정값 (${value})`,
        };
    }
    const status: PerfStatus = value >= threshold.regression
        ? 'regression'
        : value > threshold.warning
            ? 'warning'
            : 'ok';
    const rounded = Number(value.toFixed(2));
    if (status === 'regression') {
        return {
            key,
            value,
            status,
            message: `${threshold.label}: ${rounded}${threshold.unit} ≥ 회귀 임계값 ${threshold.regression}${threshold.unit}`,
        };
    }
    if (status === 'warning') {
        return {
            key,
            value,
            status,
            message: `${threshold.label}: ${rounded}${threshold.unit} > 경고 임계값 ${threshold.warning}${threshold.unit}`,
        };
    }
    return {
        key,
        value,
        status,
        message: `${threshold.label}: ${rounded}${threshold.unit} (정상)`,
    };
}

/** GitHub Actions 애너테이션 문자열 — ok 도 사람이 읽을 로그 한 줄은 남긴다 */
export function formatPerfAnnotation(evaluation: PerfEvaluation): string {
    if (evaluation.status === 'regression') {
        return `::error title=성능 회귀 (${evaluation.key})::${evaluation.message}`;
    }
    if (evaluation.status === 'warning') {
        return `::warning title=성능 회귀 경고 (${evaluation.key})::${evaluation.message}`;
    }
    return `[perf] ${evaluation.message}`;
}

export interface PerfSuiteResult {
    readonly evaluations: PerfEvaluation[];
    readonly hasRegression: boolean;
    readonly warnings: PerfEvaluation[];
    readonly annotations: string[];
}

/** 여러 지표를 한 번에 평가하고 CI 출력용 문자열을 만든다 */
export function evaluatePerfSuite(
    metrics: ReadonlyArray<{ key: string; value: number; threshold: PerfThreshold }>,
): PerfSuiteResult {
    const evaluations = metrics.map(m => evaluatePerfMetric(m.key, m.value, m.threshold));
    const warnings = evaluations.filter(e => e.status === 'warning');
    const hasRegression = evaluations.some(e => e.status === 'regression');
    return {
        evaluations,
        hasRegression,
        warnings,
        annotations: evaluations.map(formatPerfAnnotation),
    };
}
