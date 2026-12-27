import { describe, it, expect } from 'vitest';
import {
    snapshotBattleUnits,
    computeTurnEndPopups,
    summarizeTurnEndPopups,
    TurnEndPopupTimeline,
} from '../src/core/turn_end_popups.js';
import { renderTurnEndPopupsHtml } from '../src/ui/turn_end_popups_ui.js';

describe('[191-200] 턴 종료 수치 팝업', () => {
    const before = snapshotBattleUnits([
        { unitId: 'friendly_guan_yu', officerId: 'guan_yu', soldiers: 1000, morale: 80, position: { q: 0, r: 0 } },
        { unitId: 'enemy_zhang_liao', officerId: 'zhang_liao', soldiers: 800, morale: 70, position: { q: 1, r: 0 } },
    ]);

    it('피해·사기 변동·궤멸 팝업을 계산한다', () => {
        const after = snapshotBattleUnits([
            { unitId: 'friendly_guan_yu', officerId: 'guan_yu', soldiers: 850, morale: 75 },
            // enemy 궤멸 (유닛 제거)
        ]);
        const popups = computeTurnEndPopups(before, after);
        expect(popups.map(p => p.kind)).toEqual(['damage', 'morale-down', 'routed']);
        const damage = popups.find(p => p.kind === 'damage')!;
        expect(damage.delta).toBe(-150);
        expect(damage.isFriendly).toBe(true);
        expect(damage.label).toContain('150');
        const morale = popups.find(p => p.kind === 'morale-down')!;
        expect(morale.delta).toBe(-5);
        expect(morale.label).toContain('-5');
        const routed = popups.find(p => p.kind === 'routed')!;
        expect(routed.unitId).toBe('enemy_zhang_liao');
        expect(routed.label).toContain('궤멸');
    });

    it('사기 상승과 신규 합류 유닛도 팝업으로 표시한다', () => {
        const after = snapshotBattleUnits([
            { unitId: 'friendly_guan_yu', officerId: 'guan_yu', soldiers: 1000, morale: 90 },
            { unitId: 'enemy_zhang_liao', officerId: 'zhang_liao', soldiers: 800, morale: 70 },
            { unitId: 'friendly_zhao_yun', officerId: 'zhao_yun', soldiers: 500, morale: 80 },
        ]);
        const popups = computeTurnEndPopups(before, after);
        expect(popups.some(p => p.kind === 'morale-up' && p.delta === 10)).toBe(true);
        expect(popups.some(p => p.kind === 'heal' && p.officerName === 'zhao_yun')).toBe(true);
    });

    it('변화가 없으면 팝업이 없다', () => {
        expect(computeTurnEndPopups(before, before)).toEqual([]);
    });

    it('팝업 요약 통계를 계산한다', () => {
        const popups = computeTurnEndPopups(before, snapshotBattleUnits([
            { unitId: 'friendly_guan_yu', officerId: 'guan_yu', soldiers: 900, morale: 75 },
        ]));
        const summary = summarizeTurnEndPopups(popups);
        expect(summary.damage).toBe(100);
        expect(summary.routed).toBe(1);
        expect(summary.moraleChanges).toBe(1);
        expect(summary.total).toBe(3);
    });

    it('타임라인은 지연 스폰과 만료를 처리한다', () => {
        const popups = computeTurnEndPopups(before, snapshotBattleUnits([
            { unitId: 'friendly_guan_yu', officerId: 'guan_yu', soldiers: 850, morale: 75 },
        ]));
        const timeline = new TurnEndPopupTimeline();
        timeline.enqueue(popups, 1000, 80, 1400);
        expect(timeline.activeAt(999)).toEqual([]);
        expect(timeline.activeAt(1000).map(p => p.kind)).toEqual(['damage']);
        expect(timeline.activeAt(1080).map(p => p.kind)).toEqual(['damage', 'morale-down']);
        expect(timeline.activeAt(2560)).toEqual([]);
        expect(timeline.pendingCount).toBe(0);
    });

    it('팝업 HTML을 안전하게 렌더링한다', () => {
        const html = renderTurnEndPopupsHtml([
            {
                id: 'x', kind: 'damage', unitId: 'u', officerName: '<img src=x>',
                isFriendly: true, delta: -10, label: '-10명',
            },
        ]);
        expect(html).toContain('turn-popup--damage');
        expect(html).toContain('turn-popup--friendly');
        expect(html).not.toContain('<img src=x>');
        expect(html).toContain('&lt;img src=x&gt;');
    });
});
