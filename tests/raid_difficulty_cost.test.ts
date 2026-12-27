/**
 * [83] 방랑군 재기 난이도 옵션 — 습격 전략 포인트 소비량 난이도별 차등 테스트
 */

import { describe, it, expect } from 'vitest';
import { GameStore } from '../src/core/game_store.js';
import { GameEngine } from '../src/core/game_engine.js';
import { buildWorld } from '../src/core/scenario_system.js';
import type { ScenarioData } from '../src/core/scenario_system.js';
import scenarioIndex from '../src/data/scenarios/index.json';
import { convertToFactionVagrant } from '../src/core/vagrant_revival_system.js';
import {
    RAID_COMMAND_COST,
    RAID_COMMAND_COSTS,
    getRaidCommandCost,
    getRaidCommandCostForStore,
} from '../src/core/vagrant_monthly_actions.js';
import { StrategicCommandManager } from '../src/core/strategic_command_system.js';

function createVagrantEngine() {
    const store = new GameStore();
    const engine = new GameEngine(store);
    const scenario = (scenarioIndex as ScenarioData[]).find(s => s.id === '05')!;
    const world = buildWorld(scenario, 0);
    engine.initWorld(world.officers, world.factions, world.cities, []);
    store.setGlobalState({ playerFactionId: 'fac_0' });
    for (const c of store.getAllCities()) {
        if (c.ownerId === 'fac_0') store.updateCity(c.id, { ownerId: null });
    }
    convertToFactionVagrant(store, 'fac_0');
    // 최약 도시 방어 1 — 습격 성공 보장
    for (const c of store.getAllCities()) {
        if (c.ownerId !== 'fac_0' && c.ownerId !== null) store.updateCity(c.id, { defense: 1 });
    }
    const target = store.getAllCities().find(c => c.ownerId !== null && c.ownerId !== 'fac_0')!;
    return { store, engine, target };
}

describe('[83] 방랑군 습격 난이도별 비용', () => {
    it('비용표는 5단계이고 표준 난이도(3)는 기본 30과 일치한다', () => {
        expect(RAID_COMMAND_COSTS).toHaveLength(5);
        expect(getRaidCommandCost(3)).toBe(RAID_COMMAND_COST);
        expect(getRaidCommandCost()).toBe(RAID_COMMAND_COST);
        expect(RAID_COMMAND_COSTS[0]).toBeLessThan(RAID_COMMAND_COSTS[2]);
        expect(RAID_COMMAND_COSTS[4]).toBeGreaterThan(RAID_COMMAND_COSTS[2]);
        // 난이도가 오를수록 비용이 줄어들지 않는다
        for (let i = 1; i < RAID_COMMAND_COSTS.length; i++) {
            expect(RAID_COMMAND_COSTS[i]).toBeGreaterThanOrEqual(RAID_COMMAND_COSTS[i - 1]);
        }
    });

    it('범위 밖/비정상 난이도는 1~5로 클램프하고 기본 30으로 폴백한다', () => {
        expect(getRaidCommandCost(0)).toBe(getRaidCommandCost(1));
        expect(getRaidCommandCost(99)).toBe(getRaidCommandCost(5));
        expect(getRaidCommandCost(3.4)).toBe(30);
        expect(getRaidCommandCost(Number.NaN)).toBe(30);
        expect(getRaidCommandCost(Number.POSITIVE_INFINITY)).toBe(30);
        expect(getRaidCommandCost(1)).toBe(20);
        expect(getRaidCommandCost(5)).toBe(50);
    });

    it('스토어 난이도 설정을 반영한다 (미지정은 표준 30)', () => {
        const store = new GameStore();
        store.initWorld([], [], [], []);
        expect(getRaidCommandCostForStore(store)).toBe(30);
        store.setGlobalState({ difficulty: 1 });
        expect(getRaidCommandCostForStore(store)).toBe(20);
        store.setGlobalState({ difficulty: 2 });
        expect(getRaidCommandCostForStore(store)).toBe(25);
        store.setGlobalState({ difficulty: 4 });
        expect(getRaidCommandCostForStore(store)).toBe(40);
        store.setGlobalState({ difficulty: 5 });
        expect(getRaidCommandCostForStore(store)).toBe(50);
    });

    it('StrategicCommandManager.orderRaid 는 주입 비용만큼 소비하고 부족 시 미소비', () => {
        const mgr = new StrategicCommandManager('fac_0', 60);
        expect(mgr.orderRaid(20)).toBe(true);
        expect(mgr.getStrategyPoints()).toBe(40);
        expect(mgr.orderRaid(45)).toBe(false);
        expect(mgr.getStrategyPoints()).toBe(40);
        expect(mgr.orderRaid()).toBe(true);
        expect(mgr.getStrategyPoints()).toBe(10);
        // 비정상 비용은 0 이상 정수로 보정
        expect(mgr.orderRaid(-5)).toBe(true);
        expect(mgr.getStrategyPoints()).toBe(10);
        expect(mgr.orderRaid(Number.NaN)).toBe(false); // 기본 30 > 10
        expect(mgr.getStrategyPoints()).toBe(10);
    });

    it('쉬움 난이도에서는 20 포인트만 차감하고 재기한다', () => {
        const { store, engine, target } = createVagrantEngine();
        store.setGlobalState({ difficulty: 1 });
        const before = engine.strategicCommand.getStrategyPoints();
        expect(before).toBe(100);
        const outcome = engine.playerRaidCity(target.id);
        expect(outcome.success).toBe(true);
        expect(engine.strategicCommand.getStrategyPoints()).toBe(before - 20);
        expect(store.getFaction('fac_0')!.isVagrant).toBe(false);
    });

    it('지옥 난이도에서는 50 포인트를 차감하고, 부족 시 요구 비용을 안내한다', () => {
        const { store, engine, target } = createVagrantEngine();
        store.setGlobalState({ difficulty: 5 });
        const before = engine.strategicCommand.getStrategyPoints();
        const success = engine.playerRaidCity(target.id);
        expect(success.success).toBe(true);
        expect(engine.strategicCommand.getStrategyPoints()).toBe(before - 50);
        expect(store.getFaction('fac_0')!.isVagrant).toBe(false);

        // 포인트 40만 남긴 상태에서 지옥 난이도(50) 습격 거부
        const second = createVagrantEngine();
        second.store.setGlobalState({ difficulty: 5 });
        expect(second.engine.strategicCommand.consumePoints(60)).toBe(true);
        expect(second.engine.strategicCommand.getStrategyPoints()).toBe(40);
        const fail = second.engine.playerRaidCity(second.target.id);
        expect(fail.success).toBe(false);
        expect(fail.message).toContain('필요 50');
        expect(second.engine.strategicCommand.getStrategyPoints()).toBe(40);
        expect(second.store.getFaction('fac_0')!.isVagrant).toBe(true);

        // 같은 40 포인트라도 쉬움 난이도(20)에서는 성공한다
        second.store.setGlobalState({ difficulty: 1 });
        const easy = second.engine.playerRaidCity(second.target.id);
        expect(easy.success).toBe(true);
        expect(second.engine.strategicCommand.getStrategyPoints()).toBe(20);
    });
});
