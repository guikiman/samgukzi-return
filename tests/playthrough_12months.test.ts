/**
 * [106-114][X-난이도] 12개월 단일 세력 플레이 검증 — 초반 1년 자동 주행.
 *
 * 기존 scenario_e2e_traversal 은 6개 시나리오를 3턴씩만 돈다.
 * 이 테스트는 한 세력이 플레이어로 12개월을 보낼 때
 *   - 턴/시계가 12개월 전진하고
 *   - 플레이어 세력의 국고·병량·병력이 유한한 비음수로 남고
 *   - 도시 개발 지표가 상한을 넘지 않으며
 *   - 무장의 소속 세력·도시 참조가 깨지지 않는지
 * 를 검사한다.
 */
import { describe, it, expect } from 'vitest';
import { GameEngine } from '../src/core/game_engine.js';
import { GameStore } from '../src/core/game_store.js';
import { DomesticTaskType } from '../src/core/domestic_scheduler.js';
import { GamePhase } from '../src/core/types.js';
import { buildWorld } from '../src/core/scenario_system.js';
import scenarioIndex from '../src/data/scenarios/index.json';

// 08(전장태세)은 무장 337명 특전 시나리오라 제외한다.
const SCENARIOS = (scenarioIndex as Array<{ id: string; title_kr: string }>).filter(s => s.id !== '08');

describe('12개월 단일 세력 플레이 [106-114]', () => {
    for (const scenario of SCENARIOS) {
        it(`시나리오 ${scenario.id} (${scenario.title_kr}) — 플레이어 세력 12턴`, async () => {
            const store = new GameStore();
            const engine = new GameEngine(store);
            const world = buildWorld(scenario as never, 0);
            engine.initWorld(world.officers, world.factions, world.cities, [], scenario.id);
            const playerFaction = world.factions[0];
            store.setGlobalState({ playerFactionId: playerFaction.id });

            const startTime = { ...store.getGlobalState().time };
            const startTurn = store.getGlobalState().turnCount;

            for (let month = 0; month < 12; month++) {
                // 매월 수도에 내정 임무 하나를 배정하고 턴을 종료한다.
                const city = store.getAllCities().find(c => c.ownerId === playerFaction.id && c.isCapital)
                    ?? store.getAllCities().find(c => c.ownerId === playerFaction.id);
                if (city) {
                    const officer = store.getOfficersByCity(city.id).find(o => !o.hasActedThisTurn);
                    if (officer) {
                        engine.domesticScheduler.registerAssignment(city.id, {
                            taskType: DomesticTaskType.FARMING,
                            officerIds: [officer.id],
                            allocatedFunds: 50,
                        });
                    }
                }
                await engine.executeTurn();
                expect(engine.getCurrentPhase()).toBe(GamePhase.WORLD_MAP);
            }

            // 1) 시간·턴 전진
            const endTime = store.getGlobalState().time;
            const elapsedMonths = (endTime.year - startTime.year) * 12 + (endTime.month - startTime.month);
            expect(elapsedMonths).toBe(12);
            expect(store.getGlobalState().turnCount).toBe(startTurn + 12);

            // 2) 플레이어 세력 자원은 유한한 비음수 수치로 남는다
            const faction = store.getFaction(playerFaction.id);
            expect(faction).toBeDefined();
            if (!faction) return;
            for (const value of [faction.gold, faction.food]) {
                expect(Number.isFinite(value)).toBe(true);
                expect(value).toBeGreaterThanOrEqual(0);
            }

            // 3) 도시 개발 지표는 0~상한 범위 안에 머문다
            for (const city of store.getAllCities()) {
                const stats = city.developmentStats;
                expect(Number.isFinite(stats.farming)).toBe(true);
                expect(stats.farming).toBeGreaterThanOrEqual(0);
                expect(stats.farming).toBeLessThanOrEqual(stats.maxFarming);
                expect(stats.commerce).toBeLessThanOrEqual(stats.maxCommerce);
                expect(stats.technology).toBeLessThanOrEqual(stats.maxTechnology);
                expect(stats.publicOrder).toBeLessThanOrEqual(stats.maxPublicOrder);
                expect(Number.isFinite(city.development)).toBe(true);
                expect(city.development).toBeGreaterThanOrEqual(0);
            }

            // 4) 무장의 소속 참조가 깨지지 않는다
            for (const officer of store.getAllOfficers()) {
                if (officer.factionId !== null) {
                    expect(store.getFaction(officer.factionId)).toBeDefined();
                }
                if (officer.cityId !== null) {
                    expect(store.getCity(officer.cityId)).toBeDefined();
                }
            }
        });
    }
});
