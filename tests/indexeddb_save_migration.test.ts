/**
 * [E43] IndexedDB 세이브 마이그레이션 — localStorage 슬롯/레거시 키 복사,
 * 큰 세이브 IndexedDB 폴백, 새로고침 후 hydrate 복원 테스트
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
    IndexedDBSaveStore,
    migrateLocalStorageSavesToIndexedDB,
    parseSlotPayload,
    parseSlotStorageKey,
    slotToStorageKey,
    type SaveSlotPayload,
    type SaveStoreBackend,
} from '../src/core/indexeddb_save_store.js';
import { SaveSlotManager, IDB_PAYLOAD_THRESHOLD } from '../src/core/save_slot_manager.js';
import type { SlotId } from '../src/core/save_slot_manager.js';

function installLocalStorageMock(): void {
    const g = globalThis as Record<string, unknown>;
    const store = new Map<string, string>();
    g.localStorage = {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
        clear: () => void store.clear(),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() { return store.size; },
    };
}

installLocalStorageMock();

/** 메모리 기반 IndexedDB 백엔드 목업 */
class MemorySaveStore implements SaveStoreBackend {
    readonly slots = new Map<SlotId, SaveSlotPayload>();
    opened = 0;
    failOpen = false;
    failPut = false;

    async open(): Promise<boolean> {
        this.opened++;
        return !this.failOpen;
    }
    async putSlot(payload: SaveSlotPayload): Promise<boolean> {
        if (this.failPut) return false;
        this.slots.set(payload.meta.slot, JSON.parse(JSON.stringify(payload)) as SaveSlotPayload);
        return true;
    }
    async getSlot(slot: SlotId): Promise<SaveSlotPayload | null> {
        return this.slots.get(slot) ?? null;
    }
    async getAllSlots(): Promise<SaveSlotPayload[]> {
        return Array.from(this.slots.values());
    }
    async deleteSlot(slot: SlotId): Promise<boolean> {
        return this.slots.delete(slot);
    }
}

function putLocalSlot(slot: SlotId, data: string, savedAt: number, extra: Record<string, unknown> = {}): void {
    localStorage.setItem('sik_re_slot_' + String(slot), JSON.stringify({
        meta: { slot, savedAt, year: 201, month: 3, turnCount: 7, factionName: '유비', ...extra },
        data,
    }));
}

describe('[E43] IndexedDB 슬롯 키/파싱 유틸', () => {
    it('슬롯 키를 왕복 변환하고 알 수 없는 키는 무시한다', () => {
        expect(slotToStorageKey(1)).toBe('slot:1');
        expect(slotToStorageKey('auto')).toBe('slot:auto');
        expect(parseSlotStorageKey('slot:1')).toBe(1);
        expect(parseSlotStorageKey('slot:auto')).toBe('auto');
        expect(parseSlotStorageKey('slot:9')).toBeNull();
        expect(parseSlotStorageKey('autosave')).toBeNull();
    });

    it('손상된 localStorage payload 는 null 로 파싱된다', () => {
        expect(parseSlotPayload(null)).toBeNull();
        expect(parseSlotPayload('{bad')).toBeNull();
        expect(parseSlotPayload(JSON.stringify({ meta: {}, data: 'x' }))).toBeNull();
        expect(parseSlotPayload(JSON.stringify({ meta: { slot: 1, savedAt: 10 }, data: 'x' }))?.data).toBe('x');
    });
});

describe('[E43] IndexedDBSaveStore (IndexedDBAutoSave 래핑)', () => {
    function fakeDb() {
        const rows = new Map<string, { id: string; data: unknown; timestamp: number; version: number }>();
        const db = {
            open: vi.fn(async () => true),
            save: vi.fn(async (id: string, data: unknown) => {
                rows.set(id, { id, data, timestamp: Date.now(), version: 1 });
                return true;
            }),
            load: vi.fn(async (id: string) => {
                const row = rows.get(id);
                return row ? { data: row.data, timestamp: row.timestamp } : null;
            }),
            listSaves: vi.fn(async () => Array.from(rows.values()).map(r => ({ id: r.id, timestamp: r.timestamp }))),
            delete: vi.fn(async (id: string) => rows.delete(id)),
        };
        return { db, rows };
    }

    it('slot:<id> 키로 저장/조회/삭제하고 비슬롯 키는 목록에서 제외한다', async () => {
        const { db, rows } = fakeDb();
        const store = new IndexedDBSaveStore(db as unknown as ConstructorParameters<typeof IndexedDBSaveStore>[0]);
        // autosave 같은 비슬롯 키는 getAllSlots 에서 무시되어야 한다
        await db.save('autosave', { whatever: true });
        expect(await store.putSlot({
            meta: { slot: 2, savedAt: 123, year: 200, month: 1, turnCount: 1, factionName: '조조' },
            data: 'COMPRESSED',
        })).toBe(true);
        expect(rows.has('slot:2')).toBe(true);

        const loaded = await store.getSlot(2);
        expect(loaded?.data).toBe('COMPRESSED');
        expect(loaded?.meta.slot).toBe(2);
        expect(loaded?.meta.savedAt).toBe(123);

        const all = await store.getAllSlots();
        expect(all.map(p => p.meta.slot)).toEqual([2]);

        expect(await store.deleteSlot(2)).toBe(true);
        expect(await store.getSlot(2)).toBeNull();
        expect(db.open).toHaveBeenCalledTimes(1);
    });
});

describe('[E43] localStorage → IndexedDB 마이그레이션', () => {
    let store: MemorySaveStore;

    beforeEach(() => {
        localStorage.clear();
        store = new MemorySaveStore();
    });

    it('슬롯 1/2/3/auto 와 구버전 단일 키를 IndexedDB 로 복사한다', async () => {
        putLocalSlot(1, 'DATA_1', 1000);
        putLocalSlot(3, 'DATA_3', 3000);
        putLocalSlot('auto', 'DATA_AUTO', 4000);
        localStorage.setItem('sik_re_save', 'LEGACY_DATA');

        const res = await migrateLocalStorageSavesToIndexedDB(store);
        expect(res.unavailable).toBe(false);
        expect(res.migrated).toEqual([1, 3, 'auto']);
        expect(res.migratedLegacy).toBe(false); // auto 슬롯이 이미 있어 legacy 는 건너뜀
        expect(store.slots.get(1)?.data).toBe('DATA_1');
        expect(store.slots.get(3)?.data).toBe('DATA_3');
        expect(store.slots.get('auto')?.data).toBe('DATA_AUTO');
        // localStorage 원본은 유지되어 기존 동기 로더가 계속 동작한다
        expect(localStorage.getItem('sik_re_slot_1')).not.toBeNull();
    });

    it('auto 슬롯이 없으면 legacy 단일 키를 auto 로 옮긴다', async () => {
        localStorage.setItem('sik_re_save', 'LEGACY_DATA');
        const res = await migrateLocalStorageSavesToIndexedDB(store);
        expect(res.migratedLegacy).toBe(true);
        expect(store.slots.get('auto')?.data).toBe('LEGACY_DATA');
        expect(store.slots.get('auto')?.meta.factionName).toBe('구버전 세이브');
    });

    it('IndexedDB 에 더 최신 슬롯이 있으면 덮어쓰지 않고, 같은 데이터 재실행은 멱등이다', async () => {
        putLocalSlot(1, 'OLD_LOCAL', 1000);
        store.slots.set(1, {
            meta: { slot: 1, savedAt: 2000, year: 205, month: 5, turnCount: 20, factionName: '신규' },
            data: 'NEW_IDB',
        });
        const first = await migrateLocalStorageSavesToIndexedDB(store);
        expect(first.skipped).toEqual([1]);
        expect(store.slots.get(1)?.data).toBe('NEW_IDB');
        expect(first.migrated).toEqual([]);
        const second = await migrateLocalStorageSavesToIndexedDB(store);
        expect(second.migrated).toEqual([]);
        expect(second.skipped).toEqual([1]);
    });

    it('손상된 슬롯은 failed 로 기록하고 나머지를 계속 마이그레이션한다', async () => {
        localStorage.setItem('sik_re_slot_1', '{broken');
        putLocalSlot(2, 'GOOD', 500);
        const res = await migrateLocalStorageSavesToIndexedDB(store);
        expect(res.failed).toEqual(['1']);
        expect(res.migrated).toEqual([2]);
        expect(store.slots.has(1)).toBe(false);
        expect(store.slots.get(2)?.data).toBe('GOOD');
    });

    it('저장소 열기 실패/put 실패를 안전하게 보고한다', async () => {
        putLocalSlot(1, 'DATA', 1);
        store.failOpen = true;
        const unopened = await migrateLocalStorageSavesToIndexedDB(store);
        expect(unopened.unavailable).toBe(true);
        expect(unopened.migrated).toEqual([]);

        store.failOpen = false;
        store.failPut = true;
        const putFail = await migrateLocalStorageSavesToIndexedDB(store);
        expect(putFail.failed).toEqual(['1']);
    });
});

describe('[E43] SaveSlotManager IndexedDB 폴백/복원', () => {
    let store: MemorySaveStore;

    beforeEach(() => {
        localStorage.clear();
        store = new MemorySaveStore();
    });

    const meta = { year: 200, month: 1, turnCount: 1, factionName: '조조' };

    it('일반 세이브는 localStorage 와 IndexedDB 양쪽에 저장된다', () => {
        const mgr = new SaveSlotManager({ indexedDB: store });
        expect(mgr.save(1, 'SMALL', meta)).toBe(true);
        expect(mgr.load(1)).toBe('SMALL');
        expect(store.slots.get(1)?.data).toBe('SMALL');
    });

    it('임계 크기를 넘는 큰 세이브는 localStorage 를 건너뛰고 IndexedDB 에 저장한다', () => {
        const mgr = new SaveSlotManager({ indexedDB: store, idbThreshold: 200 });
        const bigData = 'X'.repeat(5000);
        expect(mgr.save(2, bigData, meta)).toBe(true);
        expect(localStorage.getItem('sik_re_slot_2')).toBeNull();
        expect(store.slots.get(2)?.data).toBe(bigData);
        expect(mgr.load(2)).toBe(bigData);
        expect(mgr.getMeta(2)?.slot).toBe(2);
        expect(mgr.getAllMetas().map(m => m.slot)).toEqual([2]);
        expect(mgr.hasAnySave()).toBe(true);
    });

    it('localStorage 용량 초과 시에도 IndexedDB 로 폴백 저장된다', () => {
        const originalSetItem = localStorage.setItem;
        localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
        try {
            const mgr = new SaveSlotManager({ indexedDB: store });
            expect(mgr.save(3, 'QUOTA_SAVE', meta)).toBe(true);
            expect(store.slots.get(3)?.data).toBe('QUOTA_SAVE');
            expect(mgr.load(3)).toBe('QUOTA_SAVE');
            expect(mgr.getUiSettings(3)).toBeNull();
        } finally {
            localStorage.setItem = originalSetItem;
        }
    });

    it('IndexedDB 백엔드가 없으면 용량 초과 저장은 false 를 반환한다', () => {
        const originalSetItem = localStorage.setItem;
        localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
        try {
            const mgr = new SaveSlotManager({ indexedDB: null });
            expect(mgr.save(1, 'FAIL', meta)).toBe(false);
            expect(mgr.load(1)).toBeNull();
        } finally {
            localStorage.setItem = originalSetItem;
        }
    });

    it('새로고침(새 매니저) 후 hydrateFromIndexedDB 로 IndexedDB 세이브를 복원한다', async () => {
        const first = new SaveSlotManager({ indexedDB: store, idbThreshold: 200 });
        const bigData = 'BIG'.repeat(1000);
        first.save('auto', bigData, { year: 210, month: 6, turnCount: 99, factionName: '손권' });

        const reloaded = new SaveSlotManager({ indexedDB: store, idbThreshold: 200 });
        expect(reloaded.load('auto')).toBeNull();
        expect(reloaded.hasAnySave()).toBe(false);

        const hydrated = await reloaded.hydrateFromIndexedDB();
        expect(hydrated).toEqual(['auto']);
        expect(reloaded.load('auto')).toBe(bigData);
        expect(reloaded.getMeta('auto')?.turnCount).toBe(99);
        expect(reloaded.hasAnySave()).toBe(true);
    });

    it('localStorage 에 더 최신 사본이 있으면 IndexedDB 로 덮어쓰지 않는다', async () => {
        store.slots.set(1, {
            meta: { slot: 1, savedAt: 100, year: 200, month: 1, turnCount: 1, factionName: '구형' },
            data: 'IDB_OLD',
        });
        putLocalSlot(1, 'LOCAL_NEW', 200);
        const mgr = new SaveSlotManager({ indexedDB: store });
        const hydrated = await mgr.hydrateFromIndexedDB();
        expect(hydrated).toEqual([]);
        expect(mgr.load(1)).toBe('LOCAL_NEW');
        expect(mgr.getMeta(1)?.savedAt).toBe(200);
    });

    it('IndexedDB 가 더 최신인 슬롯은 낡은 localStorage 사본을 읽지 않는다', async () => {
        putLocalSlot(1, 'LOCAL_OLD', 100);
        store.slots.set(1, {
            meta: { slot: 1, savedAt: 300, year: 210, month: 6, turnCount: 99, factionName: '신형' },
            data: 'IDB_NEW',
        });
        const mgr = new SaveSlotManager({ indexedDB: store });
        const hydrated = await mgr.hydrateFromIndexedDB();
        expect(hydrated).toEqual([1]);
        expect(mgr.load(1)).toBe('IDB_NEW');
        expect(mgr.getMeta(1)?.savedAt).toBe(300);
        expect(localStorage.getItem('sik_re_slot_1')).toBeNull();
    });

    it('큰 세이브로 덮어쓰면 이전의 작은 localStorage 사본이 남지 않는다', () => {
        const mgr = new SaveSlotManager({ indexedDB: store, idbThreshold: 100 });
        expect(mgr.save(1, 'SMALL', meta)).toBe(true);
        expect(mgr.load(1)).toBe('SMALL');
        const big = 'B'.repeat(500);
        expect(mgr.save(1, big, meta)).toBe(true);
        expect(localStorage.getItem('sik_re_slot_1')).toBeNull();
        expect(mgr.load(1)).toBe(big);
        expect(store.slots.get(1)?.data).toBe(big);
    });

    it('delete 는 localStorage 와 IndexedDB 양쪽에서 슬롯을 제거한다', () => {
        const mgr = new SaveSlotManager({ indexedDB: store });
        mgr.save(1, 'DATA', meta);
        mgr.delete(1);
        expect(mgr.load(1)).toBeNull();
        expect(mgr.getMeta(1)).toBeNull();
        expect(store.slots.has(1)).toBe(false);
        expect(mgr.hasAnySave()).toBe(false);
    });

    it('migrateToIndexedDB 는 기존 localStorage 세이브를 복사하고 IDB 전용 슬롯을 hydrate 한다', async () => {
        putLocalSlot(1, 'LOCAL_ONLY', 500);
        store.slots.set('auto', {
            meta: { slot: 'auto', savedAt: 900, year: 209, month: 9, turnCount: 50, factionName: '유비' },
            data: 'IDB_ONLY',
        });
        const mgr = new SaveSlotManager({ indexedDB: store });
        const res = await mgr.migrateToIndexedDB();
        expect(res.migrated).toEqual([1]);
        expect(res.hydrated).toContain('auto');
        expect(store.slots.get(1)?.data).toBe('LOCAL_ONLY');
        expect(mgr.load(1)).toBe('LOCAL_ONLY');
        expect(mgr.load('auto')).toBe('IDB_ONLY');
    });

    it('IndexedDB 미지원 환경에서는 migrateToIndexedDB 가 unavailable 을 반환한다', async () => {
        const mgr = new SaveSlotManager({ indexedDB: null });
        const res = await mgr.migrateToIndexedDB();
        expect(res.unavailable).toBe(true);
        expect(res.hydrated).toEqual([]);
    });

    it('기본 임계값은 약 2MB(1,000,000자)이다', () => {
        expect(IDB_PAYLOAD_THRESHOLD).toBe(1_000_000);
    });
});
