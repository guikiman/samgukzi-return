/**
 * [131-145] 병종 상성 단일 기준표 (Single Source of Truth)
 *
 * 기병 > 궁병 > 창병(보병) > 기병 순환을 강화한다.
 * - 우위: 1.5배, 역상성: 0.75배, 동일 병종: 1.0배
 * - 공성병(SIEGE)은 보병/기병/궁병 공격 시 0.8배, 궁병의 공성병 공격은 1.2배다.
 *
 * 전투 계산기(`battle_calculations.ts`)와 병과 친화도 API(`UnitAffinityTable`)가
 * 모두 이 표를 참조해 수치가 어긋나지 않게 한다.
 */

/** 전투 계산기와 공유하는 대문자 병종 타입 */
export type AffinityUnitType = 'INFANTRY' | 'CAVALRY' | 'ARCHER' | 'SIEGE';

/** 기존 소문자 병종 타입 (호환 유지) */
export type UnitType = 'infantry' | 'cavalry' | 'archer' | 'siege';

export const UNIT_TYPE_ADVANTAGE = 1.5;
export const UNIT_TYPE_DISADVANTAGE = 0.75;
export const UNIT_TYPE_NEUTRAL = 1.0;
export const ARCHER_VS_SIEGE = 1.2;
export const SIEGE_VS_OTHERS = 0.8;

/** 공격 병종(행) → 방어 병종(열) 대미지 배율 */
export const UNIT_TYPE_MATCHUP_TABLE: Readonly<
    Record<AffinityUnitType, Readonly<Record<AffinityUnitType, number>>>
> = Object.freeze({
    INFANTRY: Object.freeze({
        INFANTRY: UNIT_TYPE_NEUTRAL,
        CAVALRY: UNIT_TYPE_ADVANTAGE,
        ARCHER: UNIT_TYPE_DISADVANTAGE,
        SIEGE: SIEGE_VS_OTHERS,
    }),
    CAVALRY: Object.freeze({
        INFANTRY: UNIT_TYPE_DISADVANTAGE,
        CAVALRY: UNIT_TYPE_NEUTRAL,
        ARCHER: UNIT_TYPE_ADVANTAGE,
        SIEGE: SIEGE_VS_OTHERS,
    }),
    ARCHER: Object.freeze({
        INFANTRY: UNIT_TYPE_ADVANTAGE,
        CAVALRY: UNIT_TYPE_DISADVANTAGE,
        ARCHER: UNIT_TYPE_NEUTRAL,
        SIEGE: ARCHER_VS_SIEGE,
    }),
    SIEGE: Object.freeze({
        INFANTRY: SIEGE_VS_OTHERS,
        CAVALRY: SIEGE_VS_OTHERS,
        ARCHER: SIEGE_VS_OTHERS,
        SIEGE: UNIT_TYPE_NEUTRAL,
    }),
});

const LOWERCASE_TO_UPPER: Record<UnitType, AffinityUnitType> = {
    infantry: 'INFANTRY',
    cavalry: 'CAVALRY',
    archer: 'ARCHER',
    siege: 'SIEGE',
};

/** 공격/방어 병종 조합의 대미지 배율 — 미지의 병종은 중립 1.0 */
export function getUnitTypeMatchup(
    attacker: AffinityUnitType,
    defender: AffinityUnitType,
): number {
    return UNIT_TYPE_MATCHUP_TABLE[attacker]?.[defender] ?? UNIT_TYPE_NEUTRAL;
}

/** 순환 상성 우위 여부 (기병>궁병, 궁병>창병, 창병>기병) */
export function hasTypeCycleAdvantage(
    attacker: AffinityUnitType,
    defender: AffinityUnitType,
): boolean {
    return getUnitTypeMatchup(attacker, defender) > UNIT_TYPE_NEUTRAL;
}

export class UnitAffinityTable {
    /** 소문자 병종 API — 대문자 상성표에서 파생한 친화도(배율 - 1) */
    getAffinity(attacker: UnitType, defender: UnitType): number {
        const a = LOWERCASE_TO_UPPER[attacker];
        const d = LOWERCASE_TO_UPPER[defender];
        if (!a || !d) return 0;
        return getUnitTypeMatchup(a, d) - UNIT_TYPE_NEUTRAL;
    }

    /** 대문자 병종 API — 상성 배율 직접 조회 */
    getMatchup(attacker: AffinityUnitType, defender: AffinityUnitType): number {
        return getUnitTypeMatchup(attacker, defender);
    }
}
