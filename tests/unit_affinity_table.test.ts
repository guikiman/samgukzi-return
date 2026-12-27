/**
 * [131-145] 병종 상성 단일 기준표 회귀 테스트
 * - 기병 > 궁병 > 창병(보병) > 기병 순환 강화
 * - 전투 계산기와 병과 친화도 API 가 같은 표를 참조하는지 검증
 */

import { describe, it, expect } from 'vitest';
import {
    UNIT_TYPE_MATCHUP_TABLE,
    UNIT_TYPE_ADVANTAGE,
    UNIT_TYPE_DISADVANTAGE,
    UNIT_TYPE_NEUTRAL,
    getUnitTypeMatchup,
    hasTypeCycleAdvantage,
    UnitAffinityTable,
    type AffinityUnitType,
    type UnitType,
} from '../src/core/unit_affinity_table.js';
import {
    BattleCalculationsEngine,
    type AttackerInfo,
    type DefenderInfo,
    type BattleUnit,
    type BattleTile,
} from '../src/core/battle_calculations.js';
import type { Officer } from '../src/core/types.js';

const TYPES: AffinityUnitType[] = ['INFANTRY', 'CAVALRY', 'ARCHER', 'SIEGE'];
const LOWER_TYPES: UnitType[] = ['infantry', 'cavalry', 'archer', 'siege'];

describe('[131-145] 병종 상성 순환', () => {
    it('기병>궁병>창병(보병)>기병 순환이 1.5/0.75 대칭으로 성립한다', () => {
        const advantages: Array<[AffinityUnitType, AffinityUnitType]> = [
            ['CAVALRY', 'ARCHER'],
            ['ARCHER', 'INFANTRY'],
            ['INFANTRY', 'CAVALRY'],
        ];
        for (const [strong, weak] of advantages) {
            expect(getUnitTypeMatchup(strong, weak)).toBe(UNIT_TYPE_ADVANTAGE);
            expect(getUnitTypeMatchup(weak, strong)).toBe(UNIT_TYPE_DISADVANTAGE);
            expect(hasTypeCycleAdvantage(strong, weak)).toBe(true);
            expect(hasTypeCycleAdvantage(weak, strong)).toBe(false);
        }
    });

    it('같은 병종은 1.0배이고 공성병은 순환에 끼지 않는다', () => {
        for (const t of TYPES) {
            expect(getUnitTypeMatchup(t, t)).toBe(UNIT_TYPE_NEUTRAL);
            expect(hasTypeCycleAdvantage(t, t)).toBe(false);
        }
        // 공성병: 공격 시 보병/기병/궁병 모두 0.8
        expect(getUnitTypeMatchup('SIEGE', 'INFANTRY')).toBe(0.8);
        expect(getUnitTypeMatchup('SIEGE', 'CAVALRY')).toBe(0.8);
        expect(getUnitTypeMatchup('SIEGE', 'ARCHER')).toBe(0.8);
        // 방어 측 공성병: 보병/기병 공격은 0.8, 궁병 공격은 1.2
        expect(getUnitTypeMatchup('INFANTRY', 'SIEGE')).toBe(0.8);
        expect(getUnitTypeMatchup('CAVALRY', 'SIEGE')).toBe(0.8);
        expect(getUnitTypeMatchup('ARCHER', 'SIEGE')).toBe(1.2);
        expect(hasTypeCycleAdvantage('SIEGE', 'ARCHER')).toBe(false);
    });

    it('기준표의 모든 조합이 0.75~1.5 범위이며 미지 병종은 1.0', () => {
        for (const a of TYPES) {
            for (const d of TYPES) {
                expect(UNIT_TYPE_MATCHUP_TABLE[a][d]).toBe(getUnitTypeMatchup(a, d));
                expect(getUnitTypeMatchup(a, d)).toBeGreaterThanOrEqual(0.75);
                expect(getUnitTypeMatchup(a, d)).toBeLessThanOrEqual(1.5);
            }
        }
        expect(getUnitTypeMatchup('UNKNOWN' as AffinityUnitType, 'INFANTRY')).toBe(1.0);
    });

    it('UnitAffinityTable 은 대문자 상성표에서 파생된 친화도를 반환한다', () => {
        const table = new UnitAffinityTable();
        const pairs: Array<[UnitType, AffinityUnitType]> = [
            ['infantry', 'INFANTRY'], ['cavalry', 'CAVALRY'],
            ['archer', 'ARCHER'], ['siege', 'SIEGE'],
        ];
        for (const [la, ua] of pairs) {
            for (const [ld, ud] of pairs) {
                expect(table.getAffinity(la, ld)).toBeCloseTo(getUnitTypeMatchup(ua, ud) - 1, 10);
                expect(table.getMatchup(ua, ud)).toBe(getUnitTypeMatchup(ua, ud));
            }
        }
        // 기병→궁병 우위(+0.5), 궁병→기병 열위(-0.25)
        expect(table.getAffinity('cavalry', 'archer')).toBeCloseTo(0.5, 10);
        expect(table.getAffinity('archer', 'cavalry')).toBeCloseTo(-0.25, 10);
    });
});

function officer(id: string): Officer {
    return {
        id, name: id,
        stats: { leadership: 70, might: 70, intelligence: 60, politics: 50, charisma: 50 },
        exp: { leadership: 0, might: 0, intelligence: 0, politics: 0, charisma: 0 },
        rank: 5, status: 'ACTIVE', personality: 'CALM',
        factionId: 'f1', cityId: 'c1', salary: 0, loyalty: 80, morality: 70,
        ambition: 50, actionPoints: 100, maxActionPoints: 100,
        hasActedThisTurn: false, stamina: 100,
        inventory: { weapons: [], mounts: [], treasures: [], books: [] },
    } as unknown as Officer;
}

function unit(id: string, unitType: AffinityUnitType, officerId: string): BattleUnit {
    return {
        unitId: id, officerId, unitType, soldiers: 1000, morale: 100, training: 100,
        position: { q: 0, r: 0 }, facing: 0, isSupplied: true,
        baseAttack: 100, baseDefense: 80, movementPoints: 5, maxMovementPoints: 5,
        hasEvasionSkill: false, evasionProbability: 0,
    };
}

function tile(q: number): BattleTile {
    return { q, r: 0, terrain: 'PLAINS', elevation: 0, defense: 0, hasForestCover: false, isRiverCrossing: false };
}

describe('[131-145] 전투 계산기가 단일 상성표를 사용한다', () => {
    const engine = new BattleCalculationsEngine([], [], 'SUNNY');

    it('calculateTypeMatchup 이 모든 병종 조합에서 기준표와 일치한다', () => {
        for (const a of TYPES) {
            for (const d of TYPES) {
                expect(engine.calculateTypeMatchup(a, d)).toBe(getUnitTypeMatchup(a, d));
            }
        }
    });

    it('calculateDamage 결과의 typeMatchupMultiplier 가 기준표와 일치한다', () => {
        for (const a of TYPES) {
            for (const d of TYPES) {
                const attacker: AttackerInfo = {
                    unit: unit('a', a, 'o1'), officer: officer('o1'), tile: tile(0),
                };
                const defender: DefenderInfo = {
                    unit: unit('d', d, 'o2'), officer: officer('o2'), tile: tile(1),
                };
                const result = engine.calculateDamage(attacker, defender, 0);
                expect(result.typeMatchupMultiplier).toBe(getUnitTypeMatchup(a, d));
            }
        }
    });

    it('순환 우위 공격이 역상성 공격보다 높은 대미지 배율을 낸다', () => {
        const makeAttack = (a: AffinityUnitType, d: AffinityUnitType) => engine.calculateDamage(
            { unit: unit('a', a, 'o1'), officer: officer('o1'), tile: tile(0) },
            { unit: unit('d', d, 'o2'), officer: officer('o2'), tile: tile(1) },
            0,
        );
        expect(makeAttack('CAVALRY', 'ARCHER').typeMatchupMultiplier)
            .toBeGreaterThan(makeAttack('ARCHER', 'CAVALRY').typeMatchupMultiplier);
        expect(makeAttack('ARCHER', 'INFANTRY').typeMatchupMultiplier).toBe(1.5);
        expect(makeAttack('INFANTRY', 'CAVALRY').typeMatchupMultiplier).toBe(1.5);
    });
});
