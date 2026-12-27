/**
 * 모드 시나리오 통합 테스트 — 로드/검증 → 월드 빌드 → 엔진 턴 진행 → 세이브/로드 라운드트립.
 * 기존 mod_scenario_schema 단위 검증을 실제 게임 루프와 연결해 회귀를 잡는다.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RuntimeModLoader } from '../src/core/runtime_mod_loader.js';
import { GameStore } from '../src/core/game_store.js';
import { GameEngine } from '../src/core/game_engine.js';
import { GamePhase } from '../src/core/types.js';
import { modScenarioToScenarioData } from '../src/core/mod_scenario_adapter.js';
import { buildWorld, setModScenarios, getRuntimeModScenarios } from '../src/core/scenario_system.js';

function makeMod(overrides: Record<string, unknown> = {}) {
    return {
        meta: {
            id: 'scenario_mod_int', name: '통합 모드', version: '1.0.0',
            author: 'tester', description: '통합 테스트 시나리오', createdAt: '2026-12-27',
        },
        officers: [
            { id: 'mod_liu', name: '유모', birthYear: 160, factionId: 'mod_shu', cityId: 'mod_chengdu' },
            { id: 'mod_guan', name: '관모', birthYear: 162, factionId: 'mod_shu', cityId: 'mod_jiangzhou' },
            { id: 'mod_cao', name: '조모', birthYear: 158, factionId: 'mod_wei', cityId: 'mod_xuchang' },
            { id: 'mod_xia', name: '하모', birthYear: 159, factionId: 'mod_wei', cityId: 'mod_xuchang' },
        ],
        factions: [
            { id: 'mod_shu', name: '촉모', color: '#228833', cities: ['mod_chengdu', 'mod_jiangzhou'] },
            { id: 'mod_wei', name: '위모', color: '#2255aa', cities: ['mod_xuchang'] },
        ],
        cities: [
            { id: 'mod_chengdu', name: '성도', x: 0.28, y: 0.56, factionId: 'mod_shu', population: 60000 },
            { id: 'mod_jiangzhou', name: '강주', x: 0.41, y: 0.62, factionId: 'mod_shu' },
            { id: 'mod_xuchang', name: '허창', x: 0.60, y: 0.42, factionId: 'mod_wei' },
        ],
        scenarios: [{
            id: 'mod_s_int',
            name: '모드 통합 시나리오',
            titleEn: 'Mod Integration',
            description: '모드 통합 테스트',
            year: 201,
            month: 3,
            difficulty: 3,
            factions: [
                { factionId: 'mod_shu', cities: ['mod_chengdu', 'mod_jiangzhou'] },
                { factionId: 'mod_wei', cities: ['mod_xuchang'], diplomacy: { mod_shu: -40 } },
            ],
            officers: [
                { officerId: 'mod_liu', factionId: 'mod_shu', cityId: 'mod_chengdu', rank: 10 },
                { officerId: 'mod_guan', factionId: 'mod_shu', cityId: 'mod_jiangzhou', rank: 8 },
                { officerId: 'mod_cao', factionId: 'mod_wei', cityId: 'mod_xuchang', rank: 10 },
                { officerId: 'mod_xia', factionId: 'mod_wei', cityId: 'mod_xuchang', rank: 7 },
            ],
            map: [
                { cityId: 'mod_chengdu', x: 0.30, y: 0.55 },
                { cityId: 'mod_jiangzhou', x: 0.42, y: 0.63 },
                { cityId: 'mod_xuchang', x: 0.61, y: 0.41 },
            ],
            events: [
                { id: 'evt_start', title: '시작', triggerYear: 201, triggerMonth: 3, nextEventId: 'evt_next' },
                { id: 'evt_next', title: '후속', triggerYear: 201, triggerMonth: 6 },
            ],
        }],
        ...overrides,
    };
}

describe('모드 시나리오 통합 [309]', () => {
    beforeEach(() => {
        setModScenarios([]);
    });

    it('모드 시나리오를 로드→빌드→3턴 진행→세이브/로드 라운드트립', async () => {
        const loader = new RuntimeModLoader(new GameStore());
        const loadResult = await loader.loadModFromFile(JSON.stringify(makeMod()));
        expect(loadResult.success).toBe(true);

        const bundles = loader.getLoadedScenarioBundles();
        expect(bundles).toHaveLength(1);
        const scenario = modScenarioToScenarioData(bundles[0]);
        const world = buildWorld(scenario, 0);

        // 월드 무결성
        expect(world.officers.some(o => o.id === 'mod_liu')).toBe(true);
        expect(world.officers.some(o => o.id.endsWith('_gen1'))).toBe(false);
        expect(world.cities).toHaveLength(3);
        expect(world.factions).toHaveLength(2);

        const store = new GameStore();
        const engine = new GameEngine(store);
        engine.initWorld(world.officers, world.factions, world.cities, [], scenario.id);
        store.setGlobalState({ playerFactionId: world.factions[0].id });

        const beforeTurn = store.getGlobalState().turnCount;
        for (let i = 0; i < 3; i++) {
            await engine.executeTurn();
            expect(engine.getCurrentPhase()).toBe(GamePhase.WORLD_MAP);
        }
        expect(store.getGlobalState().turnCount).toBeGreaterThanOrEqual(beforeTurn + 3);

        // 세이브/로드 라운드트립
        const saved = engine.save();
        const store2 = new GameStore();
        const engine2 = new GameEngine(store2);
        engine2.load(saved);

        const gs1 = store.getGlobalState();
        const gs2 = store2.getGlobalState();
        expect(gs2.turnCount).toBe(gs1.turnCount);
        expect(gs2.time.year).toBe(gs1.time.year);
        expect(gs2.time.month).toBe(gs1.time.month);
        expect(store2.getAllOfficers().length).toBe(store.getAllOfficers().length);
        expect(store2.getAllCities().length).toBe(store.getAllCities().length);
        const liu = store2.getOfficer('mod_liu');
        expect(liu).toBeDefined();
        expect(liu!.id).toBe('mod_liu');
        expect(typeof liu!.name).toBe('string');
        expect(liu!.name.length).toBeGreaterThan(0);
    });

    it('잘못된 모드 시나리오는 로드 거부되고 런타임 캐시에 남지 않는다', async () => {
        const bad = makeMod();
        (bad.scenarios as Array<Record<string, unknown>>)[0].officers = [
            { officerId: 'missing_off', factionId: 'missing_fac', cityId: 'missing_city' },
        ];
        const loader = new RuntimeModLoader(new GameStore());
        const result = await loader.loadModFromFile(JSON.stringify(bad));
        expect(result.success).toBe(false);
        expect(loader.getLoadedScenarioBundles()).toHaveLength(0);
        expect(getRuntimeModScenarios()).toHaveLength(0);
    });
});
