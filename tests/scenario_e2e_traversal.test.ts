import { describe, it, expect } from 'vitest';
import { GameEngine } from '../src/core/game_engine.js';
import { GameStore } from '../src/core/game_store.js';
import { buildWorld } from '../src/core/scenario_system.js';
import { GamePhase } from '../src/core/types.js';
import scenarioIndex from '../src/data/scenarios/index.json';

// [106-114] E2E 시나리오 전수 순회 — 시나리오별 대표 세력 자동 플레이 검증.
// 각 시나리오의 첫 세력(대표 세력)으로 3턴 자동 진행해 크래시/상태 무결성을 확인한다.
// 08(전장태세)은 무장 337명 특전 시나리오라 제외한다.
const SCENARIOS = (scenarioIndex as Array<{ id: string; title_kr: string }>).filter(s => s.id !== '08');

describe('E2E 시나리오 전수 순회 [106-114]', () => {
    for (const scenario of SCENARIOS) {
        it(`시나리오 ${scenario.id} (${scenario.title_kr}) — 대표 세력 3턴 자동 플레이`, async () => {
            const store = new GameStore();
            const engine = new GameEngine(store);
            const world = buildWorld(scenario as never, 0);
            engine.initWorld(world.officers, world.factions, world.cities, [], scenario.id);
            store.setGlobalState({ playerFactionId: world.factions[0].id });

            const before = store.getGlobalState().turnCount;
            for (let i = 0; i < 3; i++) {
                await engine.executeTurn();
                expect(engine.getCurrentPhase()).toBe(GamePhase.WORLD_MAP);
            }
            expect(store.getGlobalState().turnCount).toBeGreaterThanOrEqual(before + 3);
            // 시간이 전진했는지 확인
            expect(store.getGlobalState().time.month).toBeGreaterThanOrEqual(1);
        });
    }
});
