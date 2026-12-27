/**
 * [212] 세이브 호환성 회귀 테스트
 *
 * 이전 버전 세이브 픽스처(스키마 버전 없음, 최신 부가 시스템 필드 없음)가
 * 현재 엔진에서 손실 없이 로드되고, 다시 저장→로드 사이클이 유지되는지 검증한다.
 */

import { describe, it, expect } from 'vitest';
import { GameEngine } from '../src/core/game_engine.js';
import { GameStore } from '../src/core/game_store.js';
import { buildWorld } from '../src/core/scenario_system.js';
import type { ScenarioData } from '../src/core/scenario_system.js';
import scenarioIndex from '../src/data/scenarios/index.json';
import { SaveCompressor } from '../src/core/save_compressor.js';
import { SaveSerializer } from '../src/core/save_serializer.js';
import {
    CURRENT_SCHEMA_VERSION,
    SCHEMA_VERSION_KEY,
    ensureSchemaVersion,
    getMigrationPath,
    migrateState,
    registerMigration,
} from '../src/core/state_migration.js';

function makeEngine(): { store: GameStore; engine: GameEngine } {
    const store = new GameStore();
    const engine = new GameEngine(store);
    const scenarios = scenarioIndex as ScenarioData[];
    const world = buildWorld(scenarios.find(s => s.id === '05')!, 2);
    engine.initWorld(world.officers, world.factions, world.cities, []);
    store.setGlobalState({
        ...store.getGlobalState(),
        playerFactionId: world.playerFactionId,
        time: { year: 208, month: 5 },
    });
    return { store, engine };
}

function saveObject(engine: GameEngine): Record<string, unknown> {
    const compressor = new SaveCompressor();
    return JSON.parse(compressor.decompress(engine.saveCompressed())) as Record<string, unknown>;
}

function compressObject(obj: unknown): string {
    return new SaveCompressor().compress(JSON.stringify(obj));
}

describe('[212] 이전 버전 세이브 픽스처 로드', () => {
    it('최신 부가 시스템 필드가 없는 v1 세이브를 로드할 수 있다', () => {
        const { engine } = makeEngine();
        const legacy = saveObject(engine);
        // 최신 필드 제거 — 예전 세이브에는 없던 것들
        delete legacy.diplomacy;
        delete legacy.chronicle;
        delete legacy.commandReplayLog;
        delete legacy.ported;
        const gs = legacy.globalState as Record<string, unknown>;
        delete gs.visitedCityIds;
        delete gs.cityBuildingStates;
        delete gs.savedAt;
        delete gs.activeTravel;
        delete gs.difficulty;

        const store2 = new GameStore();
        const engine2 = new GameEngine(store2);
        expect(engine2.loadCompressed(compressObject(legacy))).toBe(true);
        expect(engine2.chronicle.list()).toEqual([]);
        expect(engine2.getCommandReplayLog()).toEqual([]);
        expect(Object.keys(store2.getState().cities).length).toBeGreaterThan(0);
        expect(Object.keys(store2.getState().officers).length).toBeGreaterThan(0);
    });

    it('최소 골격(state/globalState/commands)만 있는 구버전 세이브도 로드된다', () => {
        const { engine } = makeEngine();
        const current = saveObject(engine);
        const minimal = {
            state: current.state,
            globalState: current.globalState,
            commands: current.commands,
        };

        const store2 = new GameStore();
        const engine2 = new GameEngine(store2);
        expect(engine2.loadCompressed(compressObject(minimal))).toBe(true);
        expect(store2.getGlobalState().time.year).toBe(208);
        expect(engine2.getPendingCommandCount()).toBe(0);
        expect(engine2.canUndo()).toBe(false);

        // 로드 후 다시 저장 → 다른 엔진에서 재로드해도 동일하게 복원된다
        const resaved = engine2.saveCompressed();
        const store3 = new GameStore();
        const engine3 = new GameEngine(store3);
        expect(engine3.loadCompressed(resaved)).toBe(true);
        expect(store3.getGlobalState().time.year).toBe(208);
        expect(Object.keys(store3.getState().cities)).toEqual(Object.keys(store2.getState().cities));
    });

    it('알 수 없는 미래 필드가 추가돼도 무시하고 로드한다', () => {
        const { engine } = makeEngine();
        const fixture = saveObject(engine);
        fixture.futureExpansionField = { nested: true };
        (fixture.globalState as Record<string, unknown>).futureGlobalField = 123;

        const store2 = new GameStore();
        const engine2 = new GameEngine(store2);
        expect(engine2.loadCompressed(compressObject(fixture))).toBe(true);
        expect(store2.getGlobalState().time.year).toBe(208);
    });

    it('손상된 픽스처(잘린 압축/필수 필드 누락)는 false 로 안전하게 거부한다', () => {
        const { engine } = makeEngine();
        const compressed = engine.saveCompressed();
        const store2 = new GameStore();
        const engine2 = new GameEngine(store2);
        expect(engine2.loadCompressed(compressed.slice(0, -1))).toBe(false);
        expect(engine2.loadCompressed('not-a-save')).toBe(false);
        expect(engine2.loadCompressed(JSON.stringify({ state: {} }))).toBe(false);
    });
});

describe('[212] 스키마 마이그레이션 (state_migration)', () => {
    it('스키마 버전이 없는 상태를 v0→v1 내장 마이그레이션으로 정규화한다', () => {
        const legacy: Record<string, unknown> = {
            currentTurn: 12,
            currentYear: 196,
            currentMonth: 8,
        };
        const migrated = ensureSchemaVersion(legacy, {
            version: 0, timestamp: 0, turn: 12, date: '196-08', checksum: 0,
        });
        expect(migrated[SCHEMA_VERSION_KEY]).toBe(CURRENT_SCHEMA_VERSION);
        expect(migrated.currentTurn).toBe(12);
        expect(migrated.calendar).toEqual({ year: 196, month: 8 });
        expect(migrated.officers).toEqual({});
        expect(migrated.factions).toEqual({});
        expect(migrated.cities).toEqual({});
        expect(Array.isArray(migrated.turnQueue)).toBe(true);
        expect(Array.isArray(migrated.renderQueue)).toBe(true);
        // 원본 객체는 변이시키지 않는다
        expect(legacy[SCHEMA_VERSION_KEY]).toBeUndefined();
    });

    it('SaveSerializer.deserialize 가 구버전(스키마 없음) JSON 을 마이그레이션해 읽는다', () => {
        const serializer = new SaveSerializer();
        const legacyJson = JSON.stringify({
            header: { version: 0, timestamp: 1, turn: 3, date: '190-04', checksum: 0 },
            state: {
                currentTurn: 3,
                calendar: { year: 190, month: 4 },
                officers: {},
                factions: {},
                cities: {},
            },
        });
        const restored = serializer.deserialize(legacyJson);
        expect(restored.state.currentTurn).toBe(3);
        expect(restored.state.calendar.toString()).toContain('190');
        // v0 스키마는 마이그레이션되지 않으면 예외가 났어야 한다
        expect(getMigrationPath(0, CURRENT_SCHEMA_VERSION).length).toBeGreaterThan(0);
    });

    it('이미 최신 스키마 버전이면 마이그레이션 없이 그대로 반환한다', () => {
        const current: Record<string, unknown> = { [SCHEMA_VERSION_KEY]: CURRENT_SCHEMA_VERSION, currentTurn: 5 };
        const out = ensureSchemaVersion(current, {
            version: CURRENT_SCHEMA_VERSION, timestamp: 0, turn: 5, date: '200-01', checksum: 0,
        });
        expect(out).toBe(current);
    });

    it('마이그레이션 경로가 없는 버전 전환과 순차적이지 않은 등록을 거부한다', () => {
        expect(() => migrateState({}, 99, 100)).toThrow(/No migration path/);
        expect(() => registerMigration(0, 1, s => s)).toThrow(/already registered/);
        expect(() => registerMigration(1, 3, s => s)).toThrow(/sequential/);
    });
});
