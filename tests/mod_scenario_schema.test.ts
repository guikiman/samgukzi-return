/**
 * [309] 시나리오 모드 스키마 + 지도 배치/세력/이벤트 트리 + 월드 빌드 회귀 테스트
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RuntimeModLoader } from '../src/core/runtime_mod_loader.js';
import { GameStore } from '../src/core/game_store.js';
import { modScenarioToScenarioData, convertModScenarios } from '../src/core/mod_scenario_adapter.js';
import { buildWorld, setModScenarios, getCachedScenarios, getRuntimeModScenarios } from '../src/core/scenario_system.js';

function makeMod(overrides: Record<string, unknown> = {}) {
    return {
        meta: {
            id: 'scenario_mod', name: '시나리오 모드', version: '1.0.0',
            author: 'tester', description: '테스트 시나리오', createdAt: '2026-12-27',
        },
        officers: [
            { id: 'mod_liu', name: '유모', birthYear: 160, factionId: 'mod_shu', cityId: 'mod_chengdu' },
            { id: 'mod_guan', name: '관모', birthYear: 162, factionId: 'mod_shu', cityId: 'mod_jiangzhou' },
            { id: 'mod_cao', name: '조모', birthYear: 158, factionId: 'mod_wei', cityId: 'mod_xuchang' },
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
            id: 'mod_s1',
            name: '모드 분열기',
            titleEn: 'Mod Fracture',
            description: '모드 전용 시나리오',
            year: 201,
            month: 3,
            difficulty: 4,
            factions: [
                { factionId: 'mod_shu', cities: ['mod_chengdu', 'mod_jiangzhou'] },
                { factionId: 'mod_wei', cities: ['mod_xuchang'], diplomacy: { mod_shu: -40 } },
            ],
            officers: [
                { officerId: 'mod_liu', factionId: 'mod_shu', cityId: 'mod_chengdu', rank: 10 },
                { officerId: 'mod_guan', factionId: 'mod_shu', cityId: 'mod_jiangzhou', rank: 8 },
                { officerId: 'mod_cao', factionId: 'mod_wei', cityId: 'mod_xuchang', rank: 10 },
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

describe('[309] 시나리오 모드 스키마', () => {
    let loader: RuntimeModLoader;
    beforeEach(() => {
        loader = new RuntimeModLoader(new GameStore());
    });

    it('지도 배치/세력/이벤트 트리를 가진 시나리오 모드를 검증·로드한다', async () => {
        const result = await loader.loadModFromFile(JSON.stringify(makeMod()));
        expect(result.success).toBe(true);
        expect(result.stats.scenariosLoaded).toBe(1);
        expect(loader.getLoadedScenarios().map(s => s.id)).toEqual(['mod_s1']);
        expect(loader.getLoadedScenarioBundles()).toHaveLength(1);

        loader.unloadMod('scenario_mod');
        expect(loader.getLoadedScenarios()).toEqual([]);
    });

    it('존재하지 않는 세력/도시/무장/이벤트 참조를 거부한다', async () => {
        const mod = makeMod();
        mod.scenarios = [{
            ...mod.scenarios[0],
            year: 201,
            month: 13,
            factions: [{ factionId: 'missing_fac', cities: ['missing_city'] }],
            officers: [{ officerId: 'missing_off', factionId: 'missing_fac', cityId: 'missing_city' }],
            map: [{ cityId: 'missing_city', x: 1.5, y: -0.2 }],
            events: [{ id: 'evt_a', triggerMonth: 14, nextEventId: 'evt_missing' }],
        }];
        const result = await loader.loadModFromFile(JSON.stringify(mod));
        expect(result.success).toBe(false);
        const text = result.errors.join('\n');
        expect(text).toContain('REFERENCE_INVALID');
        expect(text).toContain('RANGE_EXCEEDED');
        expect(text).toContain('month');
        expect(text).toContain('nextEventId');
        expect(loader.getLoadedScenarios()).toEqual([]);
    });

    it('시나리오 ID 중복을 거부한다', async () => {
        const mod = makeMod();
        mod.scenarios = [mod.scenarios[0], { ...mod.scenarios[0] }];
        const result = await loader.loadModFromFile(JSON.stringify(mod));
        expect(result.success).toBe(false);
        expect(result.errors.some(e => e.includes('Duplicate scenario ID'))).toBe(true);
    });
});

describe('[309] 모드 시나리오 어댑터 + 월드 빌드', () => {
    it('모드 시나리오를 ScenarioData로 변환하고 buildWorld가 로스터/도시를 배치한다', async () => {
        const loader = new RuntimeModLoader(new GameStore());
        expect((await loader.loadModFromFile(JSON.stringify(makeMod()))).success).toBe(true);
        const bundles = loader.getLoadedScenarioBundles();
        const scenario = modScenarioToScenarioData(bundles[0]);
        expect(scenario.id).toBe('mod_s1');
        expect(scenario.title_kr).toBe('모드 분열기');
        expect(scenario.start_date).toBe('201-03');
        expect(scenario.difficulty).toBe(4);
        expect(scenario.factions.map(f => f.name)).toEqual(['촉모', '위모']);
        expect(scenario.factions[0].capital).toBe('성도');
        expect(scenario.factions[0].leader_id).toBe('mod_liu');
        expect(scenario.factions[0].map_x).toBe(0.30);
        expect(scenario.cities?.map(c => c.name)).toEqual(['강주']);
        expect(scenario.mod_events?.map(e => e.id)).toEqual(['evt_start', 'evt_next']);

        const world = buildWorld(scenario, 0);
        expect(world.startYear).toBe(201);
        expect(world.startMonth).toBe(3);
        expect(world.scenario).toEqual({ id: 'mod_s1', difficulty: 4 });
        expect(world.factions).toHaveLength(2);
        expect(world.cities.map(c => c.name).sort()).toEqual(['성도', '강주', '허창'].sort());
        // 모드 시나리오 로스터가 폴백 합성무장으로 대체되지 않는다
        expect(world.officers.some(o => o.id === 'mod_liu')).toBe(true);
        expect(world.officers.some(o => o.id === 'mod_guan')).toBe(true);
        expect(world.officers.some(o => o.id === 'mod_cao')).toBe(true);
        expect(world.officers.some(o => o.id.endsWith('_gen1'))).toBe(false);
        const shu = world.factions[0];
        expect(shu.officers).toEqual(['mod_liu', 'mod_guan']);
        expect(shu.cities).toHaveLength(2);
        // 지도 배치 좌표가 도시 mapX/mapY에 반영된다
        const chengdu = world.cities.find(c => c.name === '성도')!;
        expect(chengdu.mapX).toBeCloseTo(0.30);
        expect(chengdu.mapY).toBeCloseTo(0.55);
    });

    it('런타임 모드 시나리오 등록/제거가 getCachedScenarios에 반영된다', async () => {
        const loader = new RuntimeModLoader(new GameStore());
        await loader.loadModFromFile(JSON.stringify(makeMod()));
        const converted = convertModScenarios(loader.getLoadedScenarioBundles());
        setModScenarios(converted);
        expect(getRuntimeModScenarios().map(s => s.id)).toEqual(['mod_s1']);
        expect(getCachedScenarios().some(s => s.id === 'mod_s1')).toBe(true);

        setModScenarios([]);
        expect(getRuntimeModScenarios()).toEqual([]);
        expect(getCachedScenarios().some(s => s.id === 'mod_s1')).toBe(false);
    });
});
