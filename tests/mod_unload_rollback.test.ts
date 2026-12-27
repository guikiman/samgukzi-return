/**
 * [309] RuntimeModLoader 언로드 롤백 회귀 테스트
 *
 * 모드가 만든 엔티티(무장/세력/도시)는 제거되고,
 * 모드가 덮어쓴 기존 엔티티는 주입 전 값으로 정확히 되돌아와야 한다.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RuntimeModLoader } from '../src/core/runtime_mod_loader.js';
import { GameStore } from '../src/core/game_store.js';
import type { Officer, Faction, City } from '../src/core/types.js';

function makeOfficer(id: string, overrides: Partial<Officer> = {}): Officer {
    return {
        id, name: `무장_${id}`, courtesyName: '', gender: 'M',
        birthYear: 160, deathYear: null,
        stats: { leadership: 50, might: 50, intelligence: 50, politics: 50, charisma: 50 },
        exp: { leadership: 0, might: 0, intelligence: 0, politics: 0, charisma: 0 },
        rank: 0, status: 'FREE' as Officer['status'], factionId: null, cityId: null,
        personality: 'DIGNIFIED' as Officer['personality'], loyalty: 50, ambition: 50, morality: 50, greed: 50,
        actionPoints: 100, maxActionPoints: 100, stamina: 100, maxStamina: 100,
        fame: 0, infamy: 0, merit: 0, salary: 0, skills: [], specialty: null,
        inventory: { weapons: [], mounts: [], treasures: [], books: [] },
        isFemaleBattleEnabled: false, hasActedThisTurn: false,
        hp: 100, maxHp: 100, injuries: 0,
        runtime: { isAlive: true, factionId: null, locationId: '', loyalty: 50 },
        ...overrides,
    };
}

function makeFaction(id: string, overrides: Partial<Faction> = {}): Faction {
    return {
        id, name: `세력_${id}`, leaderId: '', color: '#888888', capitalCityId: null,
        cities: [], officers: [], armies: [], gold: 1000, food: 1000, reputation: 50,
        policy: { recruitmentFocus: 5, militaryFocus: 5, economyFocus: 5, diplomacyFocus: 5, cultureFocus: 5 },
        diplomacy: {}, isPlayerControlled: false, techLevel: 1,
        ...overrides,
    };
}

function makeCity(id: string, ownerId: string | null, overrides: Partial<City> = {}): City {
    return {
        id, name: `도시_${id}`, hexCoord: { q: 0, r: 0 }, mapX: 0.5, mapY: 0.5,
        population: 10000, defense: 50, maxDefense: 50, goldIncome: 100, foodIncome: 100, funds: 500,
        facilities: [], officerIds: [], ownerId, isCapital: false, development: 50,
        developmentStats: { commerce: 0, maxCommerce: 100, farming: 0, maxFarming: 100, technology: 0, maxTechnology: 100, publicOrder: 0, maxPublicOrder: 100 },
        loyalty: 50, danger: 0, weather: 'SUNNY' as City['weather'],
        ...overrides,
    };
}

describe('RuntimeModLoader 언로드 롤백 [309]', () => {
    let store: GameStore;
    let loader: RuntimeModLoader;

    beforeEach(() => {
        store = new GameStore();
        store.addOfficer(makeOfficer('off_base', {
            name: '원본무장',
            factionId: 'fac_base',
            cityId: 'city_base',
            stats: { leadership: 60, might: 61, intelligence: 62, politics: 63, charisma: 64 },
        }));
        store.addFaction(makeFaction('fac_base', {
            name: '원본세력',
            reputation: 40,
            cities: ['city_base'],
            officers: ['off_base'],
        }));
        store.addCity(makeCity('city_base', 'fac_base', { name: '원본도시', population: 20000, loyalty: 70, defense: 80, maxDefense: 80 }));
        loader = new RuntimeModLoader(store);
    });

    it('모드가 새로 만든 무장·세력·도시를 제거하고 인덱스를 정리한다', async () => {
        const mod = {
            meta: { id: 'add_mod', name: '추가 모드', version: '1.0.0', author: 'tester', description: '', createdAt: '2026-12-27' },
            officers: [{ id: 'off_mod', name: '모드무장', birthYear: 180, factionId: 'fac_mod', cityId: 'city_mod' }],
            factions: [{ id: 'fac_mod', name: '모드세력', reputation: 77, cities: ['city_mod'], officers: ['off_mod'] }],
            cities: [{ id: 'city_mod', name: '모드도시', x: 0.5, y: 0.4, factionId: 'fac_mod', population: 50000, loyalty: 80, defense: 90 }],
        };
        const result = await loader.loadModFromFile(JSON.stringify(mod));
        expect(result.success).toBe(true);
        expect(loader.getLoadedMods().map(m => m.id)).toEqual(['add_mod']);

        expect(store.getOfficer('off_mod')).not.toBeNull();
        expect(store.getFaction('fac_mod')).not.toBeNull();
        expect(store.getCity('city_mod')).not.toBeNull();
        expect(store.getCitiesByFaction('fac_mod').map(c => c.id)).toContain('city_mod');

        expect(loader.unloadMod('add_mod')).toBe(true);

        expect(store.getOfficer('off_mod')).toBeNull();
        expect(store.getFaction('fac_mod')).toBeNull();
        expect(store.getCity('city_mod')).toBeNull();
        expect(loader.getLoadedMods()).toEqual([]);
        // 기존 엔티티/인덱스는 그대로 살아 있다
        expect(store.getOfficer('off_base')).not.toBeNull();
        expect(store.getCity('city_base')).not.toBeNull();
        expect(store.getFaction('fac_base')).not.toBeNull();
        expect(store.getCitiesByFaction('fac_base').map(c => c.id)).toEqual(['city_base']);
        expect(store.getCitiesByFaction('fac_mod')).toEqual([]);
        expect(store.getOfficersByCity('city_mod')).toEqual([]);
    });

    it('모드가 덮어쓴 기존 무장·세력·도시를 주입 전 값으로 복원한다', async () => {
        const mod = {
            meta: { id: 'patch_mod', name: '수정 모드', version: '2.0.0', author: 'tester', description: '', createdAt: '2026-12-27' },
            officers: [{
                id: 'off_base', name: '수정무장', birthYear: 160,
                stats: { leadership: 99, might: 98 },
                loyalty: 10, skills: ['mod_skill'],
                factionId: 'fac_base', cityId: 'city_base',
            }],
            factions: [{ id: 'fac_base', name: '수정세력', reputation: 95, color: '#ff0000', lordId: 'off_base', cities: ['city_base'], officers: ['off_base'] }],
            cities: [{ id: 'city_base', name: '수정도시', x: 0.5, y: 0.5, population: 99999, loyalty: 5, defense: 200, factionId: 'fac_base' }],
        };
        expect((await loader.loadModFromFile(JSON.stringify(mod))).success).toBe(true);
        // 변경 확인
        expect(store.getOfficer('off_base')!.name).toBe('수정무장');
        expect(store.getOfficer('off_base')!.stats.leadership).toBe(99);
        expect(store.getOfficer('off_base')!.loyalty).toBe(10);
        expect(store.getFaction('fac_base')!.name).toBe('수정세력');
        expect(store.getFaction('fac_base')!.reputation).toBe(95);
        expect(store.getCity('city_base')!.name).toBe('수정도시');
        expect(store.getCity('city_base')!.maxDefense).toBe(200);

        expect(loader.unloadMod('patch_mod')).toBe(true);

        const officer = store.getOfficer('off_base')!;
        expect(officer.name).toBe('원본무장');
        expect(officer.stats).toEqual({ leadership: 60, might: 61, intelligence: 62, politics: 63, charisma: 64 });
        expect(officer.loyalty).toBe(50);
        expect(officer.skills).toEqual([]);
        const faction = store.getFaction('fac_base')!;
        expect(faction.name).toBe('원본세력');
        expect(faction.reputation).toBe(40);
        expect(faction.color).toBe('#888888');
        const city = store.getCity('city_base')!;
        expect(city.name).toBe('원본도시');
        expect(city.population).toBe(20000);
        expect(city.loyalty).toBe(70);
        expect(city.defense).toBe(80);
        expect(city.maxDefense).toBe(80);
    });

    it('여러 모드 중 하나만 언로드하면 다른 모드의 주입은 유지된다', async () => {
        const modA = {
            meta: { id: 'mod_a', name: '모드 A', version: '1.0.0', author: 'a', description: '', createdAt: '2026-12-27' },
            officers: [{ id: 'off_a', name: 'A무장', birthYear: 180 }],
        };
        const modB = {
            meta: { id: 'mod_b', name: '모드 B', version: '1.0.0', author: 'b', description: '', createdAt: '2026-12-27' },
            officers: [{ id: 'off_b', name: 'B무장', birthYear: 181 }],
        };
        expect((await loader.loadModFromFile(JSON.stringify(modA))).success).toBe(true);
        expect((await loader.loadModFromFile(JSON.stringify(modB))).success).toBe(true);

        expect(loader.unloadMod('mod_a')).toBe(true);
        expect(store.getOfficer('off_a')).toBeNull();
        expect(store.getOfficer('off_b')).not.toBeNull();
        expect(loader.getLoadedMods().map(m => m.id)).toEqual(['mod_b']);

        // 언로드한 모드 ID는 다시 마운트할 수 있다
        expect((await loader.loadModFromFile(JSON.stringify(modA))).success).toBe(true);
        expect(store.getOfficer('off_a')).not.toBeNull();
    });

    it('없는 모드 ID 언로드는 false를 반환한다', () => {
        expect(loader.unloadMod('no_such_mod')).toBe(false);
    });
});

describe('GameStore.removeCity [309]', () => {
    it('도시 제거 시 소유 세력/무장 인덱스와 무장의 cityId 참조를 정리한다', () => {
        const store = new GameStore();
        store.addFaction(makeFaction('fac_x', { cities: ['city_x', 'city_y'], officers: [] }));
        store.addCity(makeCity('city_x', 'fac_x', { officerIds: ['off_x'] }));
        store.addCity(makeCity('city_y', 'fac_x'));
        store.addOfficer(makeOfficer('off_x', { factionId: 'fac_x', cityId: 'city_x' }));

        store.removeCity('city_x');

        expect(store.getCity('city_x')).toBeNull();
        expect(store.getFaction('fac_x')!.cities).toEqual(['city_y']);
        expect(store.getCitiesByFaction('fac_x').map(c => c.id)).toEqual(['city_y']);
        expect(store.getOfficersByCity('city_x')).toEqual([]);
        expect(store.getOfficer('off_x')!.cityId).toBeNull();
        // 영향 없는 다른 도시는 유지된다
        expect(store.getCity('city_y')).not.toBeNull();
    });
});
