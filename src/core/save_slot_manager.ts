/**
 * 세이브 슬롯 관리자 [17][212]
 *
 * - 수동 슬롯 3개 + 자동 저장 슬롯 1개 (localStorage 기반)
 * - 슬롯마다 메타데이터(저장 시각/연도/월/턴/세력명)를 함께 보관해
 *   이어하기 화면에서 슬롯 정보를 미리 보여줄 수 있다.
 * - 데이터는 LZString 압축 문자열 그대로 저장한다 (용량 보호).
 */

import {
    IndexedDBSaveStore,
    SLOT_STORAGE_PREFIX,
    LEGACY_SAVE_KEY,
    parseSlotPayload,
    migrateLocalStorageSavesToIndexedDB,
    type SaveSlotPayload,
    type SaveStoreBackend,
    type MigrationResult,
} from './indexeddb_save_store.js';

export type SlotId = 1 | 2 | 3 | 'auto';

export interface SaveSlotMeta {
    slot: SlotId;
    savedAt: number;
    year: number;
    month: number;
    turnCount: number;
    factionName: string;
    /** [461-480] UI 설정 스냅샷 — 접근성/색약 모드/튜토리얼 표시 상태 복원 */
    uiSettings?: UiSettingsSnapshot;
}

/** [461-480] UI 설정 스냅샷 — 구버전 세이브 호환을 위해 선택 필드 */
export interface UiSettingsSnapshot {
    fontMode?: string;
    textScale?: number;
    screenShake?: boolean;
    showStatNumbers?: boolean;
    colorblindMode?: string;
    colorPattern?: string;
    tutorialDone?: boolean;
}

const PREFIX = SLOT_STORAGE_PREFIX;
const LEGACY_KEY = LEGACY_SAVE_KEY;

/** [E43] localStorage 에 넣기엔 큰 세이브는 IndexedDB 로 보낸다 (문자 수 기준, 약 2MB) */
export const IDB_PAYLOAD_THRESHOLD = 1_000_000;

export interface SaveSlotManagerOptions {
    /** [E43] IndexedDB 백엔드 주입(테스트용). 미지정 시 브라우저에서만 자동 생성. */
    indexedDB?: SaveStoreBackend | null;
    /** [E43] 이 길이를 넘는 payload 는 localStorage 대신 IndexedDB 로 저장 */
    idbThreshold?: number;
}

export class SaveSlotManager {
    /** [E43] IndexedDB 백엔드 */
    private readonly idb: SaveStoreBackend | null;
    /** [E43] IndexedDB 에만 있는 슬롯의 메모리 캐시 — 동기 load/getMeta 폴백 */
    private readonly idbFallbacks = new Map<SlotId, SaveSlotPayload>();
    private readonly idbThreshold: number;

    constructor(options: SaveSlotManagerOptions = {}) {
        if (options.indexedDB !== undefined) {
            this.idb = options.indexedDB;
        } else {
            this.idb = (typeof indexedDB !== 'undefined') ? new IndexedDBSaveStore() : null;
        }
        this.idbThreshold = options.idbThreshold ?? IDB_PAYLOAD_THRESHOLD;
    }

    /** [E43] IndexedDB 에 미러/백업 저장 — 실패해도 게임 진행을 막지 않는다. */
    private persistToIndexedDB(payload: SaveSlotPayload): void {
        if (!this.idb) return;
        void this.idb.putSlot(payload).catch(() => false);
    }

    /** [E43] IndexedDB 로만 저장할 때 남아 있던 구형 localStorage 사본을 제거한다. */
    private clearLocalSlot(slot: SlotId): void {
        try {
            localStorage.removeItem(PREFIX + String(slot));
        } catch {
            // ignore
        }
    }

    /**
     * 슬롯에 세이브 저장 [17][212][E43]
     * - 보통 크기는 localStorage 에 저장하고 IndexedDB 에도 미러링한다.
     * - 임계 크기 초과 또는 localStorage 용량 초과 시 IndexedDB 로 폴백한다.
     */
    save(slot: SlotId, data: string, meta: Omit<SaveSlotMeta, 'slot' | 'savedAt'>): boolean {
        const payload: SaveSlotPayload = {
            meta: { ...meta, slot, savedAt: Date.now() },
            data,
        };
        let raw: string;
        try {
            raw = JSON.stringify(payload);
        } catch {
            return false;
        }

        const saveToIndexedDB = (): boolean => {
            if (!this.idb) return false;
            this.idbFallbacks.set(slot, payload);
            // 이전의 작은 localStorage 사본이 남아 있으면 load 가 낡은 데이터를 읽는다
            this.clearLocalSlot(slot);
            this.persistToIndexedDB(payload);
            return true;
        };

        if (raw.length > this.idbThreshold && this.idb) {
            return saveToIndexedDB();
        }
        try {
            localStorage.setItem(PREFIX + String(slot), raw);
            this.idbFallbacks.delete(slot);
            this.persistToIndexedDB(payload);
            return true;
        } catch {
            return saveToIndexedDB();
        }
    }

    /** 슬롯에서 세이브 복원 — 압축 문자열 반환, 없으면 null */
    load(slot: SlotId): string | null {
        try {
            const raw = localStorage.getItem(PREFIX + String(slot));
            const local = parseSlotPayload(raw);
            if (local) return local.data;
            const fallback = this.idbFallbacks.get(slot);
            if (fallback) return fallback.data;
            // 하위 호환: auto 슬롯이 비어 있으면 구버전 단일 키로 폴백
            if (slot === 'auto' && localStorage.getItem(LEGACY_KEY)) {
                return localStorage.getItem(LEGACY_KEY);
            }
            return null;
        } catch {
            return this.idbFallbacks.get(slot)?.data ?? null;
        }
    }

    /** 슬롯 메타데이터 조회 (미리보기용) — 없으면 null */
    getMeta(slot: SlotId): SaveSlotMeta | null {
        try {
            const raw = localStorage.getItem(PREFIX + String(slot));
            const local = parseSlotPayload(raw);
            if (local) return local.meta;
        } catch {
            // localStorage 접근 불가 시 아래 폴백으로
        }
        return this.idbFallbacks.get(slot)?.meta ?? null;
    }

    /** [461-480] 슬롯의 UI 설정 스냅샷 — 없으면 null (구버전 세이브 호환) */
    getUiSettings(slot: SlotId): UiSettingsSnapshot | null {
        return this.getMeta(slot)?.uiSettings ?? null;
    }

    /** 모든 슬롯 메타데이터 (1, 2, 3, auto 순) */
    getAllMetas(): SaveSlotMeta[] {
        const slots: SlotId[] = [1, 2, 3, 'auto'];
        return slots
            .map(s => this.getMeta(s))
            .filter((m): m is SaveSlotMeta => m !== null);
    }

    /** 슬롯 삭제 */
    delete(slot: SlotId): void {
        try {
            localStorage.removeItem(PREFIX + String(slot));
        } catch {
            // ignore
        }
        this.idbFallbacks.delete(slot);
        if (this.idb) {
            void this.idb.deleteSlot(slot).catch(() => false);
        }
    }

    /** 저장된 슬롯이 하나라도 있는지 (이어하기 버튼 표시 판정) */
    hasAnySave(): boolean {
        try {
            if (this.getAllMetas().length > 0 || !!localStorage.getItem(LEGACY_KEY)) return true;
        } catch {
            // ignore
        }
        return this.idbFallbacks.size > 0;
    }

    /**
     * [E43] IndexedDB 슬롯을 메모리 폴백에 적재한다 — 새로고침 후 큰 세이브 복원용.
     * localStorage 에 더 최신 사본이 있으면 localStorage 를 유지한다.
     */
    async hydrateFromIndexedDB(): Promise<SlotId[]> {
        if (!this.idb) return [];
        let payloads: SaveSlotPayload[] = [];
        try {
            if (!(await this.idb.open())) return [];
            payloads = await this.idb.getAllSlots();
        } catch {
            return [];
        }
        const hydrated: SlotId[] = [];
        for (const payload of payloads) {
            const slot = payload.meta.slot;
            if (![1, 2, 3, 'auto'].includes(slot)) continue;
            const pending = this.idbFallbacks.get(slot);
            if (pending && pending.meta.savedAt >= payload.meta.savedAt) {
                hydrated.push(slot);
                continue;
            }
            let local: SaveSlotPayload | null = null;
            try {
                local = parseSlotPayload(localStorage.getItem(PREFIX + String(slot)));
            } catch {
                local = null;
            }
            if (local && local.meta.savedAt >= payload.meta.savedAt) continue;
            // IndexedDB 쪽이 더 최신이면 load/getMeta 가 낡은 localStorage 를 먼저 읽지 않게 제거
            if (local) this.clearLocalSlot(slot);
            this.idbFallbacks.set(slot, payload);
            hydrated.push(slot);
        }
        return hydrated;
    }

    /**
     * [E43] 기존 localStorage 세이브를 IndexedDB 로 마이그레이션하고
     * IndexedDB 전용 슬롯을 메모리 폴백에 적재한다.
     */
    async migrateToIndexedDB(storage?: Pick<Storage, 'getItem'> | null): Promise<MigrationResult & { hydrated: SlotId[] }> {
        if (!this.idb) {
            return { migrated: [], skipped: [], migratedLegacy: false, failed: [], unavailable: true, hydrated: [] };
        }
        const migration = await migrateLocalStorageSavesToIndexedDB(this.idb, storage);
        const hydrated = await this.hydrateFromIndexedDB();
        return { ...migration, hydrated };
    }
}
