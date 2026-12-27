/**
 * [191-200] 턴 종료 연출 강화 — 사기 변동/격파 수치 팝업
 *
 * 전투 턴 종료(아군 턴 ↔ 적군 턴 자동 해결 포함) 전후의 유닛 스냅샷을 비교해
 * 피해·사기 변동·궤멸 팝업 데이터를 만든다. DOM/캔버스와 무관한 순수 모듈.
 */

export interface BattleStatSnapshot {
    readonly unitId: string;
    readonly officerName?: string;
    readonly soldiers: number;
    readonly morale: number;
    readonly isFriendly: boolean;
    readonly q?: number;
    readonly r?: number;
}

export type TurnEndPopupKind = 'damage' | 'heal' | 'morale-up' | 'morale-down' | 'routed';

export interface TurnEndPopup {
    readonly id: string;
    readonly kind: TurnEndPopupKind;
    readonly unitId: string;
    readonly officerName: string;
    readonly isFriendly: boolean;
    readonly delta: number;
    readonly label: string;
}

/** 전투 상태에서 팝업 계산용 스냅샷을 만든다. */
export function snapshotBattleUnits(
    units: ReadonlyArray<{
        unitId: string;
        officerId?: string;
        soldiers: number;
        morale: number;
        position?: { q: number; r: number };
    }>,
): BattleStatSnapshot[] {
    return units.map(u => ({
        unitId: u.unitId,
        officerName: u.unitId.replace(/^(friendly|enemy)_/, '') || u.officerId || u.unitId,
        soldiers: u.soldiers,
        morale: u.morale,
        isFriendly: u.unitId.startsWith('friendly_'),
        q: u.position?.q,
        r: u.position?.r,
    }));
}

/** 턴 종료 전후 스냅샷 차이를 팝업 이벤트로 변환한다. */
export function computeTurnEndPopups(
    before: readonly BattleStatSnapshot[],
    after: readonly BattleStatSnapshot[],
): TurnEndPopup[] {
    const beforeById = new Map(before.map(u => [u.unitId, u]));
    const afterById = new Map(after.map(u => [u.unitId, u]));
    const popups: TurnEndPopup[] = [];
    let seq = 0;
    const push = (
        base: BattleStatSnapshot,
        kind: TurnEndPopupKind,
        delta: number,
        label: string,
    ) => {
        popups.push({
            id: `${base.unitId}_${kind}_${seq++}`,
            kind,
            unitId: base.unitId,
            officerName: base.officerName ?? base.unitId,
            isFriendly: base.isFriendly,
            delta,
            label,
        });
    };

    for (const prev of before) {
        const next = afterById.get(prev.unitId);
        if (!next) {
            if (prev.soldiers > 0) {
                push(prev, 'routed', -prev.soldiers, `💀 ${prev.officerName ?? prev.unitId} 궤멸!`);
            }
            continue;
        }
        const soldierDelta = next.soldiers - prev.soldiers;
        if (soldierDelta < 0) {
            const damage = -soldierDelta;
            push(prev, 'damage', soldierDelta, `⚔️ -${damage.toLocaleString()}명`);
        } else if (soldierDelta > 0) {
            push(prev, 'heal', soldierDelta, `✚ +${soldierDelta.toLocaleString()}명`);
        }
        const moraleDelta = Math.round(next.morale - prev.morale);
        if (moraleDelta !== 0) {
            push(
                prev,
                moraleDelta > 0 ? 'morale-up' : 'morale-down',
                moraleDelta,
                `사기 ${moraleDelta > 0 ? '+' : ''}${moraleDelta}`,
            );
        }
    }

    // 스냅샷에 없다가 새로 등장한 유닛(증원 등)은 회복 팝업으로 표시
    for (const next of after) {
        if (beforeById.has(next.unitId)) continue;
        if (next.soldiers > 0) {
            push(next, 'heal', next.soldiers, `✚ ${next.officerName ?? next.unitId} 합류 (${next.soldiers.toLocaleString()}명)`);
        }
    }

    return popups;
}

export interface TurnEndPopupSummary {
    readonly total: number;
    readonly damage: number;
    readonly routed: number;
    readonly moraleChanges: number;
}

export function summarizeTurnEndPopups(popups: readonly TurnEndPopup[]): TurnEndPopupSummary {
    let damage = 0;
    let routed = 0;
    let moraleChanges = 0;
    for (const p of popups) {
        if (p.kind === 'damage') damage += Math.abs(p.delta);
        else if (p.kind === 'routed') routed++;
        else if (p.kind === 'morale-up' || p.kind === 'morale-down') moraleChanges++;
    }
    return { total: popups.length, damage, routed, moraleChanges };
}

/** 팝업 수명 관리 — UI 레이어가 시간 경과에 따라 제거할 목록을 돌려준다. */
export class TurnEndPopupTimeline {
    private entries: Array<{ popup: TurnEndPopup; spawnedAt: number; durationMs: number; index: number }> = [];

    enqueue(popups: readonly TurnEndPopup[], now: number, spacingMs = 80, durationMs = 1400): void {
        const baseIndex = this.entries.length;
        popups.forEach((popup, i) => {
            this.entries.push({
                popup,
                spawnedAt: now + i * spacingMs,
                durationMs,
                index: baseIndex + i,
            });
        });
    }

    /** 현재 시각에 살아 있는 팝업만 반환하고 만료된 항목을 정리한다. */
    activeAt(now: number): TurnEndPopup[] {
        this.entries = this.entries.filter(e => now < e.spawnedAt + e.durationMs);
        return this.entries
            .filter(e => now >= e.spawnedAt)
            .sort((a, b) => a.index - b.index)
            .map(e => e.popup);
    }

    clear(): void {
        this.entries = [];
    }

    get pendingCount(): number {
        return this.entries.length;
    }
}
