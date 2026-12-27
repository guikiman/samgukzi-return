/**
 * [E43] IndexedDB 세이브 슬롯 저장소 + localStorage 마이그레이션
 *
 * localStorage 는 약 5MB 한계가 있어 큰 세이브(리플레이/모드/장기 게임)를
 * 저장하지 못한다. 이 모듈은 기존 localStorage 슬롯을 IndexedDB 로 옮기고
 * 5MB 를 넘는 세이브를 IndexedDB 에 보관하기 위한 비동기 백엔드를 제공한다.
 *
 * - 키 형식: `slot:1`, `slot:2`, `slot:3`, `slot:auto`
 * - 저장 값: `{ meta: SaveSlotMeta, data: string }` (기존 localStorage payload 와 동일)
 * - 마이그레이션은 멱등(idempotent) — 이미 있는 최신 슬롯은 덮어쓰지 않는다.
 */

import { IndexedDBAutoSave } from './indexeddb_auto_save.js';
import type { SaveSlotMeta, SlotId } from './save_slot_manager.js';

export interface SaveSlotPayload {
    meta: SaveSlotMeta;
    data: string;
}

export const SLOT_STORAGE_PREFIX = 'sik_re_slot_';
export const LEGACY_SAVE_KEY = 'sik_re_save';
export const ALL_SLOT_IDS: readonly SlotId[] = [1, 2, 3, 'auto'];
export const SLOT_KEY_PREFIX = 'slot:';

export function slotToStorageKey(slot: SlotId): string {
    return SLOT_KEY_PREFIX + String(slot);
}

export function parseSlotStorageKey(key: string): SlotId | null {
    if (!key.startsWith(SLOT_KEY_PREFIX)) return null;
    const suffix = key.slice(SLOT_KEY_PREFIX.length);
    if (suffix === 'auto') return 'auto';
    if (suffix === '1' || suffix === '2' || suffix === '3') return Number(suffix) as SlotId;
    return null;
}

/** localStorage 문자열을 안전하게 슬롯 payload 로 파싱한다. 손상 시 null. */
export function parseSlotPayload(raw: string | null): SaveSlotPayload | null {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<SaveSlotPayload>;
        if (!parsed || typeof parsed.data !== 'string' || !parsed.meta || typeof parsed.meta !== 'object') {
            return null;
        }
        const meta = parsed.meta as SaveSlotMeta;
        if (typeof meta.savedAt !== 'number' || !Number.isFinite(meta.savedAt)) return null;
        return { meta, data: parsed.data };
    } catch {
        return null;
    }
}

/** IndexedDB / 테스트용 가짜 백엔드 공통 인터페이스 */
export interface SaveStoreBackend {
    open(): Promise<boolean>;
    putSlot(payload: SaveSlotPayload): Promise<boolean>;
    getSlot(slot: SlotId): Promise<SaveSlotPayload | null>;
    getAllSlots(): Promise<SaveSlotPayload[]>;
    deleteSlot(slot: SlotId): Promise<boolean>;
}

/** IndexedDBAutoSave 위에 슬롯 단위 API 를 얹은 구현체 */
export class IndexedDBSaveStore implements SaveStoreBackend {
    private readonly db: IndexedDBAutoSave;
    private ready: Promise<boolean> | null = null;

    constructor(db: IndexedDBAutoSave = new IndexedDBAutoSave()) {
        this.db = db;
    }

    open(): Promise<boolean> {
        if (!this.ready) this.ready = this.db.open();
        return this.ready;
    }

    private async ensureOpen(): Promise<boolean> {
        return this.open();
    }

    async putSlot(payload: SaveSlotPayload): Promise<boolean> {
        if (!(await this.ensureOpen())) return false;
        return this.db.save(slotToStorageKey(payload.meta.slot), payload);
    }

    async getSlot(slot: SlotId): Promise<SaveSlotPayload | null> {
        if (!(await this.ensureOpen())) return null;
        const row = await this.db.load(slotToStorageKey(slot));
        if (!row) return null;
        return this.coercePayload(row.data, slot);
    }

    async getAllSlots(): Promise<SaveSlotPayload[]> {
        if (!(await this.ensureOpen())) return [];
        const rows = await this.db.listSaves();
        const out: SaveSlotPayload[] = [];
        for (const row of rows) {
            const slot = parseSlotStorageKey(row.id);
            if (!slot) continue;
            const loaded = await this.db.load(row.id);
            if (!loaded) continue;
            const payload = this.coercePayload(loaded.data, slot);
            if (payload) out.push(payload);
        }
        return out;
    }

    async deleteSlot(slot: SlotId): Promise<boolean> {
        if (!(await this.ensureOpen())) return false;
        return this.db.delete(slotToStorageKey(slot));
    }

    private coercePayload(data: unknown, slot: SlotId): SaveSlotPayload | null {
        if (!data || typeof data !== 'object') return null;
        const p = data as Partial<SaveSlotPayload>;
        if (typeof p.data !== 'string' || !p.meta || typeof p.meta !== 'object') return null;
        return { meta: { ...p.meta, slot }, data: p.data };
    }
}

export interface MigrationResult {
    migrated: SlotId[];
    skipped: SlotId[];
    migratedLegacy: boolean;
    failed: string[];
    /** 저장소 자체를 열지 못했는지 (IndexedDB 미지원/차단) */
    unavailable: boolean;
}

type StorageLike = Pick<Storage, 'getItem'>;

function defaultStorage(): StorageLike | null {
    try {
        return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
        return null;
    }
}

/**
 * 기존 localStorage 슬롯(1/2/3/auto)과 구버전 단일 키(sik_re_save)를
 * IndexedDB 로 복사한다. localStorage 원본은 지우지 않는다 — 기존 동기 로더와
 * 구버전 폴백이 계속 동작하고, 용량 초과로 저장이 실패할 때만 IndexedDB 를 쓴다.
 * 같은 savedAt 이하의 기존 IndexedDB 항목은 건드리지 않는다(멱등).
 */
export async function migrateLocalStorageSavesToIndexedDB(
    store: SaveStoreBackend,
    storage: StorageLike | null = defaultStorage(),
): Promise<MigrationResult> {
    const result: MigrationResult = {
        migrated: [],
        skipped: [],
        migratedLegacy: false,
        failed: [],
        unavailable: false,
    };
    if (!storage) return result;

    let opened = false;
    try {
        opened = await store.open();
    } catch {
        opened = false;
    }
    if (!opened) {
        result.unavailable = true;
        return result;
    }

    for (const slot of ALL_SLOT_IDS) {
        const key = SLOT_STORAGE_PREFIX + String(slot);
        let raw: string | null = null;
        try {
            raw = storage.getItem(key);
        } catch {
            raw = null;
        }
        if (raw === null) continue;
        const payload = parseSlotPayload(raw);
        if (!payload) {
            result.failed.push(String(slot));
            continue;
        }
        const normalized: SaveSlotPayload = { ...payload, meta: { ...payload.meta, slot } };
        let existing: SaveSlotPayload | null = null;
        try {
            existing = await store.getSlot(slot);
        } catch {
            existing = null;
        }
        if (existing && existing.meta.savedAt >= normalized.meta.savedAt) {
            result.skipped.push(slot);
            continue;
        }
        try {
            if (await store.putSlot(normalized)) result.migrated.push(slot);
            else result.failed.push(String(slot));
        } catch {
            result.failed.push(String(slot));
        }
    }

    // 구버전 단일 키 → auto 슬롯으로 이동 (auto 슬롯이 이미 있으면 건너뜀)
    let legacyRaw: string | null = null;
    try {
        legacyRaw = storage.getItem(LEGACY_SAVE_KEY);
    } catch {
        legacyRaw = null;
    }
    if (legacyRaw) {
        let hasAuto = false;
        try {
            hasAuto = (await store.getSlot('auto')) !== null;
        } catch {
            hasAuto = false;
        }
        const autoRaw = (() => {
            try { return storage.getItem(SLOT_STORAGE_PREFIX + 'auto'); } catch { return null; }
        })();
        if (!hasAuto && !autoRaw) {
            const legacyPayload: SaveSlotPayload = {
                meta: {
                    slot: 'auto',
                    savedAt: Date.now(),
                    year: 0,
                    month: 0,
                    turnCount: 0,
                    factionName: '구버전 세이브',
                },
                data: legacyRaw,
            };
            try {
                if (await store.putSlot(legacyPayload)) result.migratedLegacy = true;
                else result.failed.push('legacy');
            } catch {
                result.failed.push('legacy');
            }
        } else {
            result.skipped.push('auto');
        }
    }

    return result;
}
