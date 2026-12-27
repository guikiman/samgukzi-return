/**
 * [312] 전투 리플레이 재생 뷰어 — ReplayViewer
 *
 * 공유된 리플레이 URL 파라미터(?replay=...)의 압축 로그를 복원해
 * 헥스 맵 위에서 유닛 이동/공격을 애니메이션으로 재생한다.
 *
 * 본 게임 흐름과 완전히 격리된 독립 모듈 (AGENTS.md 행동 강령 2):
 *   - main.ts는 checkReplayParam()에서 import해 사용
 *   - Canvas에 직접 접근하지 않고 requestAnimationFrame 콜백으로 그리기 함수만 제공
 *
 * 재생 모델:
 *   로그 (t, o, a, g, v, x, y) → 유닛 디렉터리 구축 → 턴 단위 스냅샷 재생
 *   - MOVE  : 유닛 위치를 (x, y)로 갱신
 *   - ATTACK: 공격자 위치에서 피격자 방향으로 발사체 이펙트 + 피해 숫자 표시
 *   - TURN  : 턴 구분선 (로그만 표시)
 */

import { hexToPixel } from './hex_map_canvas_renderer.js';
import type { ReplayActionLog } from './replay_share_manager.js';

// ============================================================
// 재생 상태
// ============================================================

export interface ReplayUnitState {
    readonly officerId: string;
    /** 아군(friendly) 여부 — unitId 접두사로 판정 */
    readonly isFriendly: boolean;
    q: number;
    r: number;
    /** 공격/피격 시 플래시 타이머 (ms, 0 이상이면 이펙트 표시) */
    flashMs: number;
}

export interface ReplayEffect {
    /** 이펙트 종류 */
    kind: 'SHOT' | 'HIT_TEXT';
    /** 진행률 0~1 */
    progress: number;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    /** HIT_TEXT일 때 표시할 피해 수치 */
    value: number;
    color: string;
}

export interface ReplayViewerCallbacks {
    /** 로그 한 줄을 UI 로그에 출력 */
    addLog: (msg: string) => void;
    /** 재생 완료 콜백 */
    onComplete?: () => void;
}

/** [312][491-500] 리플레이 자동 카메라 — HexMapCanvasRenderer 뷰와 동일한 좌표계 */
export interface ReplayCameraView {
    /** 화면 중심이 바라보는 월드 좌표 (기본 헥스 크기 30 기준 px) */
    focusX: number;
    focusY: number;
    /** 화면 배율 (0.2x~1.6x) */
    zoom: number;
    /** HexMapCanvasRenderer.setView 에 그대로 넘기는 오프셋 */
    offsetX: number;
    offsetY: number;
}

/** 리플레이 카메라가 기준으로 삼는 기본 헥스 크기 — hexRenderer 기본값과 같아야 한다. */
export const REPLAY_HEX_SIZE = 30;
export const REPLAY_CAMERA_MIN_ZOOM = 0.2;
export const REPLAY_CAMERA_MAX_ZOOM = 1.6;
/** 액션 발생 지점으로 카메라가 따라가는 시간 상수 (ms) */
export const REPLAY_CAMERA_SMOOTHING_MS = 220;
/** 화면 가장자리 여백 (px) — 유닛이 HUD/경계에 잘리지 않게 한다. */
export const REPLAY_CAMERA_MARGIN = 72;
const REPLAY_DEFAULT_VIEWPORT = { width: 1280, height: 720 } as const;

// ============================================================
// ReplayViewer
// ============================================================

export class ReplayViewer {
    private logs: ReplayActionLog[] = [];
    private units = new Map<string, ReplayUnitState>();
    private effects: ReplayEffect[] = [];
    private cursor = 0;
    private stepTimer = 0;
    private playing = false;
    private finished = false;

    /** 재생 속도 — 액션 간 기본 간격 (ms) */
    private stepIntervalMs = 450;
    /** 재생 속도 배율 [461-480] — 1x 기본, 0.5x~4x */
    private speedMultiplier = 1;
    private readonly flashDurationMs = 500;

    // [312][491-500] 자동 카메라 — 최근 액션 지점을 부드럽게 추적하고 유닛 전체가 보이게 줌을 맞춘다.
    private camX = 0;
    private camY = 0;
    private camZoom = 1;
    private targetCamX = 0;
    private targetCamY = 0;
    private targetCamZoom = 1;
    private viewportW: number = REPLAY_DEFAULT_VIEWPORT.width;
    private viewportH: number = REPLAY_DEFAULT_VIEWPORT.height;

    private readonly cb: ReplayViewerCallbacks;

    constructor(cb: ReplayViewerCallbacks) {
        this.cb = cb;
    }

    // ============================================================
    // 로그 주입 및 유닛 디렉터리 구축
    // ============================================================

    /**
     * 리플레이 로그를 주입하고 재생 준비
     * @returns 유닛 수 (0이면 재생 불가)
     */
    load(logs: readonly ReplayActionLog[]): number {
        this.logs = [...logs];
        this.units.clear();
        this.effects = [];
        this.cursor = 0;
        this.stepTimer = 0;
        this.playing = false;
        this.finished = this.logs.length === 0;

        // 유닛 디렉터리 구축 — 첫 등장 위치 기준 (아군/적군 판정: unitId/officerId 접두사)
        for (const l of this.logs) {
            if (!this.units.has(l.officerId)) {
                const isFriendly = !l.officerId.startsWith('enemy');
                this.units.set(l.officerId, {
                    officerId: l.officerId,
                    isFriendly,
                    q: l.x,
                    r: l.y,
                    flashMs: 0,
                });
            }
        }

        // 자동 카메라 초기화 — 첫 액션 지점에서 시작하고, 아직 재생 전이므로 즉시 맞춘다.
        const first = this.logs[0];
        const startFocus = first
            ? hexToPixel(first.x, first.y, REPLAY_HEX_SIZE)
            : { x: 0, y: 0 };
        this.targetCamX = startFocus.x;
        this.targetCamY = startFocus.y;
        this.targetCamZoom = this.computeFitZoom(startFocus.x, startFocus.y);
        this.camX = this.targetCamX;
        this.camY = this.targetCamY;
        this.camZoom = this.targetCamZoom;

        return this.units.size;
    }

    // ============================================================
    // [312][491-500] 자동 카메라 API
    // ============================================================

    /**
     * 현재 캔버스 크기를 알려준다. 줌은 유닛 전체가 화면 안에 들어오도록 계산된다.
     * 재생 시작 전(로드 직후)에 크기가 바뀌면 카메라를 즉시 맞춘다.
     */
    setViewport(width: number, height: number): void {
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
        this.viewportW = width;
        this.viewportH = height;
        this.targetCamZoom = this.computeFitZoom(this.targetCamX, this.targetCamY);
        if (this.cursor === 0 && !this.playing) {
            this.camZoom = this.targetCamZoom;
        }
    }

    /** 현재 카메라 상태 (HexMapCanvasRenderer.setView / draw 좌표 계산에 사용) */
    get camera(): ReplayCameraView {
        return {
            focusX: this.camX,
            focusY: this.camY,
            zoom: this.camZoom,
            offsetX: -this.camX * this.camZoom,
            offsetY: -this.camY * this.camZoom,
        };
    }

    /** 카메라가 향하는 목표 — 테스트 및 디버그용 */
    get cameraTarget(): { focusX: number; focusY: number; zoom: number } {
        return { focusX: this.targetCamX, focusY: this.targetCamY, zoom: this.targetCamZoom };
    }

    /** 현재 액션 지점으로 카메라 목표를 옮긴다 (부드러운 이동은 update 가 수행). */
    private focusCameraOn(log: ReplayActionLog): void {
        const focus = hexToPixel(log.x, log.y, REPLAY_HEX_SIZE);
        this.targetCamX = focus.x;
        this.targetCamY = focus.y;
        this.targetCamZoom = this.computeFitZoom(focus.x, focus.y);
    }

    /**
     * 초점 지점과 모든 유닛이 화면 안에 들어오도록 줌을 계산한다.
     * 초점이 화면 중앙에 온다고 가정하고, 가장 먼 유닛의 거리 + 헥스 반지름이
     * (화면 절반 - 여백) 안에 들어오는 최대 배율을 구한다.
     */
    private computeFitZoom(focusX: number, focusY: number): number {
        if (this.units.size === 0) return 1;
        let maxDx = 0;
        let maxDy = 0;
        for (const u of this.units.values()) {
            const pos = hexToPixel(u.q, u.r, REPLAY_HEX_SIZE);
            maxDx = Math.max(maxDx, Math.abs(pos.x - focusX));
            maxDy = Math.max(maxDy, Math.abs(pos.y - focusY));
        }
        const usableHalfW = Math.max(60, this.viewportW / 2 - REPLAY_CAMERA_MARGIN);
        const usableHalfH = Math.max(60, this.viewportH / 2 - REPLAY_CAMERA_MARGIN);
        const zoomX = usableHalfW / (maxDx + REPLAY_HEX_SIZE);
        const zoomY = usableHalfH / (maxDy + REPLAY_HEX_SIZE);
        return Math.max(
            REPLAY_CAMERA_MIN_ZOOM,
            Math.min(REPLAY_CAMERA_MAX_ZOOM, Math.min(zoomX, zoomY)),
        );
    }

    /** 카메라를 목표로 지수 감쇠 보간한다 — 프레임률과 무관하게 같은 시간 상수. */
    private updateCamera(dt: number): void {
        if (!Number.isFinite(dt) || dt <= 0) return;
        const alpha = 1 - Math.exp(-dt / REPLAY_CAMERA_SMOOTHING_MS);
        this.camX += (this.targetCamX - this.camX) * alpha;
        this.camY += (this.targetCamY - this.camY) * alpha;
        this.camZoom += (this.targetCamZoom - this.camZoom) * alpha;
        // 수렴 후 미세한 떨림 방지
        if (Math.abs(this.targetCamX - this.camX) < 0.05) this.camX = this.targetCamX;
        if (Math.abs(this.targetCamY - this.camY) < 0.05) this.camY = this.targetCamY;
        if (Math.abs(this.targetCamZoom - this.camZoom) < 0.001) this.camZoom = this.targetCamZoom;
    }

    /** 재생 시작 */
    play(): void {
        if (this.logs.length === 0 || this.finished) return;
        this.playing = true;
        this.cb.addLog(`▶ 리플레이 재생 시작 — 액션 ${this.logs.length}건, 유닛 ${this.units.size}`)  ;
    }

    /** 일시정지/재개 */
    togglePause(): void {
        if (this.finished) return;
        this.playing = !this.playing;
    }

    /** 재생 속도 배율 설정 (0.5x ~ 4x) — 액션 간격을 역수로 조절 */
    setSpeed(multiplier: number): void {
        const clamped = Math.max(0.5, Math.min(4, multiplier));
        this.speedMultiplier = clamped;
    }

    get speed(): number { return this.speedMultiplier; }

    /** 커서 위치 (진행률 표시용) */
    get progress(): number {
        return this.logs.length === 0 ? 0 : this.cursor / this.logs.length;
    }

    get isPlaying(): boolean { return this.playing; }
    get isFinished(): boolean { return this.finished; }
    get unitCount(): number { return this.units.size; }
    get actionCount(): number { return this.logs.length; }

    // ============================================================
    // 프레임 업데이트 — dt(ms)
    // ============================================================

    update(dt: number): void {
        // 카메라는 일시정지/완료 중에도 목표로 수렴한다 — 멈춘 순간의 화면이 흔들리지 않게.
        this.updateCamera(dt);
        if (!this.playing || this.finished) return;

        // 이펙트 진행
        for (const e of this.effects) e.progress += dt / this.flashDurationMs;
        this.effects = this.effects.filter(e => e.progress < 1);

        // 유닛 플래시 감쇠
        for (const u of this.units.values()) {
            if (u.flashMs > 0) u.flashMs = Math.max(0, u.flashMs - dt);
        }

        // 속도 배율 반영 — dt를 배율만큼 가속
        this.stepTimer += dt * this.speedMultiplier;
        while (this.stepTimer >= this.stepIntervalMs) {
            this.stepTimer -= this.stepIntervalMs;
            this.stepForward();
        }
    }

    /** 다음 액션 1개 적용 */
    private stepForward(): void {
        if (this.cursor >= this.logs.length) {
            this.finished = true;
            this.playing = false;
            this.cb.addLog('🏁 리플레이 재생 완료');
            this.cb.onComplete?.();
            return;
        }

        const log = this.logs[this.cursor++];
        const actor = this.units.get(log.officerId);

        // [312][491-500] 액션이 일어난 지점으로 카메라를 부드럽게 이동 + 줌 재계산
        this.focusCameraOn(log);

        switch (log.actionType) {
            case 'MOVE': {
                if (actor) {
                    actor.q = log.x;
                    actor.r = log.y;
                    actor.flashMs = 120;
                }
                break;
            }
            case 'ATTACK': {
                // 피격자 위치에 피격 이펙트
                if (actor) actor.flashMs = this.flashDurationMs;
                const targetId = log.targetId;
                const target = targetId ? this.units.get(targetId) : undefined;
                const fx = target ?? actor;
                if (fx) {
                    fx.flashMs = this.flashDurationMs;
                    // 렌더 좌표는 draw에서 계산하므로 여기서는 진행률만 부여
                    this.effects.push({
                        kind: 'HIT_TEXT',
                        progress: 0,
                        fromX: log.x,
                        fromY: log.y,
                        toX: log.x,
                        toY: log.y,
                        value: log.value,
                        color: fx.isFriendly ? '#ff8080' : '#ffd080',
                    });
                }
                break;
            }
            case 'DEPLOY': {
                if (actor) {
                    actor.q = log.x;
                    actor.r = log.y;
                    actor.flashMs = 200;
                }
                break;
            }
            case 'TURN':
            default:
                break;
        }

        // UI 로그 (10개당 1개는 요약) — 콘솔 스팸 방지
        if (log.actionType !== 'TURN') {
            this.cb.addLog(
                `▶ T${log.turn} ${log.officerId} ${log.actionType}` +
                (log.targetId ? ` → ${log.targetId}` : '') +
                (log.value > 0 ? ` (-${log.value})` : ''),
            );
        }
    }

    // ============================================================
    // 렌더링 — 헥스 타일 위에 유닛/이펙트 그리기
    // ============================================================

    /**
     * battleFrontend가 그린 헥스 맵 위에 유닛과 이펙트를 오버레이
     * @param ctx 캔버스 컨텍스트 (이미 translate/zoom이 적용된 상태)
     * @param size 헥스 크기 (hexRenderer.zoomAt 반영)
     * @param cx 캔버스 중심 X
     * @param cy 캔버스 중심 Y
     */
    draw(ctx: CanvasRenderingContext2D, size: number, cx: number, cy: number): void {
        // 유닛 렌더
        for (const u of this.units.values()) {
            const pos = hexToPixel(u.q, u.r, size);
            const x = cx + pos.x;
            const y = cy + pos.y;

            const color = u.isFriendly ? '#4488cc' : '#cc5544';
            const flash = u.flashMs > 0;

            // 유닛 원
            ctx.beginPath();
            ctx.arc(x, y, size * 0.45, 0, Math.PI * 2);
            ctx.fillStyle = flash ? '#ffffff' : color;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = u.isFriendly ? '#aaddff' : '#ffaaaa';
            ctx.stroke();

            // ID 라벨
            ctx.fillStyle = '#ffffff';
            ctx.font = `bold ${Math.max(9, size * 0.3)}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(u.officerId.slice(0, 6), x, y + size * 0.1);
            ctx.textAlign = 'start';
        }

        // 이펙트 렌더 (피해 숫자 — 위로 떠오르며 사라짐)
        for (const e of this.effects) {
            if (e.kind !== 'HIT_TEXT') continue;
            const pos = hexToPixel(e.fromX, e.fromY, size);
            const x = cx + pos.x;
            const y = cy + pos.y - e.progress * size;
            ctx.globalAlpha = 1 - e.progress;
            ctx.fillStyle = e.color;
            ctx.font = `bold ${Math.max(11, size * 0.42)}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(`-${e.value}`, x, y);
            ctx.textAlign = 'start';
            ctx.globalAlpha = 1;
        }
    }
}
