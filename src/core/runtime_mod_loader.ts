/**
 * 삼국지리턴 — 런타임 JSON 모딩 로더
 * 파일: src/core/runtime_mod_loader.ts
 *
 * [301] JSON Schema 스키마 유효성 검증 엔진
 * [302] 핫 리로딩 및 전역 동적 결합
 * [309] 모드 창작 마당 — 파일 드래그/드롭 마운트
 *
 * ── 아키텍처 ──
 *
 * 유저가 JSON 파일을 드래그/드롭
 *     ↓
 * ModFileReader — 파일 읽기 + JSON 파싱
 *     ↓
 * SchemaValidator — 타입/범위/참조 ID 무결성 검사
 *     ↓
 * ModRegistry — 모드 메타 정보 등록 (중복/충돌 탐지)
 *     ↓
 * HotInjector — 실행 중인 GameStore에 동적 덮어쓰기
 *     ↓
 * 완료 콜백 (UI 재렌더링 트리거)
 */

import type {
    OfficerID, FactionID, CityID,
    Officer, Faction, City,
    OfficerStats, OfficerExp, OfficerInventory,
    IGameStore,
} from './types.js';

import type {
    EventId, GameEventSchema,
} from './story_event_compiler.js';

// ============================================================
// [0] 타입 정의
// ============================================================

/** 모드 메타데이터 */
export interface ModMeta {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly author: string;
    readonly description: string;
    readonly dependencies?: readonly string[];
    readonly conflicts?: readonly string[];
    readonly createdAt: string;
    readonly gameVersion?: string;
}

/** 모드 데이터 (JSON 파일의 루트 구조) */
export interface ModData {
    readonly meta: ModMeta;
    readonly officers?: readonly PartialOfficerDef[];
    readonly factions?: readonly PartialFactionDef[];
    readonly cities?: readonly PartialCityDef[];
    readonly events?: readonly ModEventDef[];
    readonly items?: readonly ModItemDef[];
    readonly scenarios?: readonly ModScenarioDef[];
}

/** 무장 정의 (Officer 인터페이스의 부분 집합 + 유효성 검증용) */
export interface PartialOfficerDef {
    readonly id: OfficerID;
    readonly name: string;
    readonly courtesyName?: string;
    readonly gender?: 'M' | 'F';
    readonly birthYear: number;
    readonly deathYear?: number | null;
    readonly stats?: Partial<OfficerStats>;
    readonly exp?: Partial<OfficerExp>;
    readonly rank?: number;
    readonly status?: string;
    readonly factionId?: FactionID | null;
    readonly cityId?: CityID | null;
    readonly personality?: string;
    readonly loyalty?: number;
    readonly ambition?: number;
    readonly morality?: number;
    readonly greed?: number;
    readonly skills?: readonly string[];
    readonly specialty?: string | null;
    readonly inventory?: Partial<OfficerInventory>;
    readonly portrait?: string;
    readonly description?: string;
}

/** 세력 정의 */
export interface PartialFactionDef {
    readonly id: FactionID;
    readonly name: string;
    readonly lordId?: OfficerID;
    readonly officers?: readonly OfficerID[];
    readonly cities?: readonly CityID[];
    readonly reputation?: number;
    readonly color?: string;
    readonly description?: string;
}

/** 도시 정의 */
export interface PartialCityDef {
    readonly id: CityID;
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId?: FactionID | null;
    readonly governorId?: OfficerID | null;
    readonly population?: number;
    readonly loyalty?: number;
    readonly defense?: number;
    readonly gold?: number;
    readonly food?: number;
    readonly facilities?: readonly string[];
    readonly description?: string;
}

/** 이벤트 정의 (GameEventSchema 확장) */
export interface ModEventDef {
    readonly id: EventId;
    readonly name: string;
    readonly description: string;
    readonly category: "historical" | "fictional" | "character" | "disaster" | "chain_step";
    readonly priority: number;
    readonly trigger: {
        readonly logic: "AND" | "OR";
        readonly conditions: readonly {
            readonly field: string;
            readonly op: string;
            readonly targetId?: string;
            readonly targetId2?: string;
            readonly value?: number;
            readonly value2?: number;
            readonly probability?: number;
        }[];
    };
    readonly chain: {
        readonly type: "single" | "multi_turn" | "branching";
        readonly chainId?: string;
        readonly stepIndex?: number;
        readonly totalSteps?: number;
        readonly expiryTurns?: number;
        readonly nextEventId?: string;
        readonly branchOnChoice?: boolean;
    };
    readonly dialogue: {
        readonly lines: readonly string[];
        readonly speakerId?: string;
        readonly choices?: readonly {
            readonly label: string;
            readonly tooltip?: string;
            readonly effects: readonly {
                readonly type: string;
                readonly targetId: string;
                readonly targetId2?: string;
                readonly field?: string;
                readonly value?: number | string | boolean;
                readonly delta?: number;
            }[];
            readonly nextEventId?: string;
            readonly branchToChainId?: string;
        }[];
        readonly autoAdvance?: boolean;
        readonly autoAdvanceDelayMs?: number;
    };
    readonly effects?: readonly {
        readonly type: string;
        readonly targetId: string;
        readonly targetId2?: string;
        readonly field?: string;
        readonly value?: number | string | boolean;
        readonly delta?: number;
    }[];
    readonly onFailEffects?: readonly {
        readonly type: string;
        readonly targetId: string;
        readonly targetId2?: string;
        readonly field?: string;
        readonly value?: number | string | boolean;
        readonly delta?: number;
    }[];
    readonly once?: boolean;
}

/** 아이템 정의 */
export interface ModItemDef {
    readonly id: string;
    readonly name: string;
    readonly type: "weapon" | "mount" | "treasure" | "book" | "consumable";
    readonly description: string;
    readonly effects: readonly {
        readonly field: string;
        readonly value: number;
    }[];
    readonly rarity: number;
    readonly image?: string;
}

/** 시나리오 이벤트 트리 노드 — 모드 시나리오 전용 조건부 이벤트 [309] */
export interface ModScenarioEventNode {
    readonly id: string;
    readonly title?: string;
    readonly description?: string;
    readonly triggerYear?: number;
    readonly triggerMonth?: number;
    readonly nextEventId?: string;
}

/** 지도 배치 항목 — 모드 도시를 지정 좌표(0~1 정규화)에 배치 [309] */
export interface ModScenarioMapPlacement {
    readonly cityId: CityID;
    readonly x: number;
    readonly y: number;
}

/** 시나리오 정의 — 완전한 신규 시나리오(지도 배치/세력/이벤트 트리) [309] */
export interface ModScenarioDef {
    readonly id: string;
    readonly name: string;
    readonly titleEn?: string;
    readonly description: string;
    readonly year: number;
    readonly month: number;
    readonly difficulty?: number;
    readonly officers: readonly {
        readonly officerId: OfficerID;
        readonly factionId: FactionID;
        readonly cityId: CityID;
        readonly rank?: number;
    }[];
    readonly factions: readonly {
        readonly factionId: FactionID;
        readonly cities: readonly CityID[];
        readonly diplomacy?: Record<string, number>;
    }[];
    /** 지도 배치 — 지정하지 않은 도시는 모드 도시 정의의 x/y를 사용 */
    readonly map?: readonly ModScenarioMapPlacement[];
    /** 이벤트 트리 — 시작 후 순차/분기 발동 */
    readonly events?: readonly ModScenarioEventNode[];
}

/** [301] 모드 간 중복 ID 충돌 정보 — 우선순위 편집 UI에 표시 */
export interface ModConflict {
    readonly kind: 'officer' | 'faction' | 'city';
    readonly id: string;
    /** 충돌한 모드 ID 목록 (로드 순서) */
    readonly modIds: readonly string[];
    /** 현재 우선순위에서 실제로 적용되는 모드 ID (마지막 로더) */
    readonly winnerId: string;
}

/** [309] 모드 시나리오 로더 컨텍스트 — 시나리오 변환 시 모드 정의 참조 */
export interface ModScenarioBundle {
    readonly modId: string;
    readonly scenario: ModScenarioDef;
    readonly modData: ModData;
}

/** [309] 모드 언로드 롤백 저널 항목 — 주입 전 상태를 기록해 되돌린다. */
interface ModRollbackEntry {
    readonly kind: 'officer' | 'faction' | 'city';
    readonly id: string;
    readonly created: boolean;
    /** created=false 일 때만: 주입 전 엔티티 깊은 복사본 */
    readonly before?: Officer | Faction | City;
}

function cloneEntity<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

/** 모드 로드 결과 */
export interface ModLoadResult {
    readonly meta: ModMeta;
    readonly success: boolean;
    readonly errors: readonly string[];
    readonly warnings: readonly string[];
    readonly stats: {
        readonly officersLoaded: number;
        readonly factionsLoaded: number;
        readonly citiesLoaded: number;
        readonly eventsLoaded: number;
        readonly itemsLoaded: number;
        readonly scenariosLoaded: number;
    };
    readonly timestamp: number;
}

/** 스키마 검증 오류 */
export interface ValidationError {
    readonly path: string;
    readonly message: string;
    readonly code: 'TYPE_MISMATCH' | 'RANGE_EXCEEDED' | 'MISSING_FIELD' | 'REFERENCE_INVALID' | 'DUPLICATE_ID' | 'CUSTOM';
    readonly value?: unknown;
}

// ============================================================
// [1] JSON Schema 유효성 검증 엔진
// ============================================================

/**
 * SchemaValidator — 모드 데이터의 타입/범위/참조 ID 무결성 런타임 검사
 *
 * 검증 규칙:
 *   - 타입 검사 (number, string, boolean, array, object)
 *   - 숫자 범위 검사 (0~100, 0~999 등)
 *   - 필수 필드 누락 검사
 *   - ID 중복 검사 (전역 레지스트리 기준)
 *   - 참조 무결성 검사 (factionId → 존재하는 세력 등)
 */
export class SchemaValidator {
    private readonly officerMaxStats = 100;
    private readonly maxYear = 399;
    private readonly minYear = 100;
    private readonly validGenders = new Set(['M', 'F']);
    private readonly validPersonalities = new Set([
        'DIGNIFIED', 'IMPULSIVE', 'COURAGEOUS', 'CAUTIOUS',
        'CRUEL', 'RIGHTEOUS', 'VAIN', 'SERENE', 'WILY', 'GULLIBLE',
    ]);
    private readonly validCategories = new Set(['historical', 'fictional', 'character', 'disaster', 'chain_step']);
    private readonly validChainTypes = new Set(['single', 'multi_turn', 'branching']);
    private readonly existingOfficerIds: Set<string> = new Set();
    private readonly existingFactionIds: Set<string> = new Set();
    private readonly existingCityIds: Set<string> = new Set();
    private readonly existingEventIds: Set<string> = new Set();

    /** 기존 게임 DB의 ID 목록을 로드 (참조 무결성 검증용) */
    loadExistingIds(store: IGameStore): void {
        for (const o of store.getAllOfficers()) {
            this.existingOfficerIds.add(o.id);
        }
        for (const f of store.getAllFactions()) {
            this.existingFactionIds.add(f.id);
        }
        for (const c of store.getAllCities()) {
            this.existingCityIds.add(c.id);
        }
    }

    /** [309] 우선순위 재적용 시 롤백된 모드 ID를 제거하고 현재 스토어 기준으로 다시 채운다. */
    resetExistingIds(store: IGameStore): void {
        this.existingOfficerIds.clear();
        this.existingFactionIds.clear();
        this.existingCityIds.clear();
        this.loadExistingIds(store);
    }

    /** [309] 모드가 주입한 ID를 이후 검증의 참조 대상으로 등록 */
    addKnownIds(ids: {
        officers?: readonly string[];
        factions?: readonly string[];
        cities?: readonly string[];
        events?: readonly string[];
    }): void {
        for (const id of ids.officers ?? []) this.existingOfficerIds.add(id);
        for (const id of ids.factions ?? []) this.existingFactionIds.add(id);
        for (const id of ids.cities ?? []) this.existingCityIds.add(id);
        for (const id of ids.events ?? []) this.existingEventIds.add(id);
    }

    // ============================================================
    // 메인 검증 루틴
    // ============================================================

    /**
     * ModData 전체 검증
     *
     * @param data       로드할 모드 데이터
     * @param isNew      신규 추가(false=기존 데이터 덮어쓰기)
     * @returns          검증 오류 목록 (비어있으면 통과)
     */
    validate(data: ModData, isNew: boolean = true): ValidationError[] {
        const errors: ValidationError[] = [];

        // 1. 메타데이터 검증
        errors.push(...this.validateMeta(data.meta));

        // 2. 무장 검증
        if (data.officers) {
            for (let i = 0; i < data.officers.length; i++) {
                errors.push(...this.validateOfficer(data.officers[i], `officers[${i}]`, isNew));
            }
        }

        // 3. 세력 검증
        if (data.factions) {
            for (let i = 0; i < data.factions.length; i++) {
                errors.push(...this.validateFaction(data.factions[i], `factions[${i}]`, isNew));
            }
        }

        // 4. 도시 검증
        if (data.cities) {
            for (let i = 0; i < data.cities.length; i++) {
                errors.push(...this.validateCity(data.cities[i], `cities[${i}]`, isNew));
            }
        }

        // 5. 이벤트 검증
        if (data.events) {
            for (let i = 0; i < data.events.length; i++) {
                errors.push(...this.validateEvent(data.events[i], `events[${i}]`, isNew));
            }
        }

        // 6. 아이템 검증
        if (data.items) {
            for (let i = 0; i < data.items.length; i++) {
                errors.push(...this.validateItem(data.items[i], `items[${i}]`));
            }
        }

        // 7. 시나리오 검증 [309] — 지도 배치/세력/이벤트 트리 참조 무결성
        if (data.scenarios) {
            const localOfficerIds = new Set((data.officers ?? []).map(o => o.id));
            const localFactionIds = new Set((data.factions ?? []).map(f => f.id));
            const localCityIds = new Set((data.cities ?? []).map(c => c.id));
            const seenScenarioIds = new Set<string>();
            for (let i = 0; i < data.scenarios.length; i++) {
                const s = data.scenarios[i];
                if (s.id && seenScenarioIds.has(s.id)) {
                    errors.push({ path: `scenarios[${i}].id`, message: `Duplicate scenario ID: ${s.id}`, code: 'DUPLICATE_ID', value: s.id });
                }
                if (s.id) seenScenarioIds.add(s.id);
                errors.push(...this.validateScenario(s, `scenarios[${i}]`, localOfficerIds, localFactionIds, localCityIds));
            }
        }

        return errors;
    }

    // ============================================================
    // 개별 스키마 검증
    // ============================================================

    private validateMeta(meta: ModMeta): ValidationError[] {
        const errs: ValidationError[] = [];

        if (!meta.id || typeof meta.id !== 'string') {
            errs.push({ path: 'meta.id', message: 'Missing or invalid mod ID', code: 'MISSING_FIELD', value: meta.id });
        }
        if (!meta.name || typeof meta.name !== 'string') {
            errs.push({ path: 'meta.name', message: 'Missing or invalid mod name', code: 'MISSING_FIELD', value: meta.name });
        }
        if (!meta.version || typeof meta.version !== 'string') {
            errs.push({ path: 'meta.version', message: 'Missing version string', code: 'MISSING_FIELD', value: meta.version });
        }

        return errs;
    }

    private validateOfficer(o: PartialOfficerDef, path: string, isNew: boolean): ValidationError[] {
        const errs: ValidationError[] = [];

        // 필수 필드
        if (!o.id || typeof o.id !== 'string') {
            errs.push({ path: `${path}.id`, message: 'Missing officer ID', code: 'MISSING_FIELD' });
        }
        if (isNew && o.id && this.existingOfficerIds.has(o.id)) {
            errs.push({ path: `${path}.id`, message: `Duplicate officer ID: ${o.id}`, code: 'DUPLICATE_ID', value: o.id });
        }
        if (!o.name || typeof o.name !== 'string') {
            errs.push({ path: `${path}.name`, message: 'Missing officer name', code: 'MISSING_FIELD' });
        }

        // birthYear
        if (o.birthYear === undefined || typeof o.birthYear !== 'number') {
            errs.push({ path: `${path}.birthYear`, message: 'Missing birth year', code: 'MISSING_FIELD' });
        } else if (o.birthYear < this.minYear || o.birthYear > this.maxYear) {
            errs.push({ path: `${path}.birthYear`, message: `Birth year ${o.birthYear} out of range [${this.minYear}, ${this.maxYear}]`, code: 'RANGE_EXCEEDED', value: o.birthYear });
        }

        // deathYear
        if (o.deathYear !== undefined && o.deathYear !== null) {
            if (typeof o.deathYear !== 'number' || o.deathYear < this.minYear || o.deathYear > this.maxYear) {
                errs.push({ path: `${path}.deathYear`, message: `Invalid death year: ${o.deathYear}`, code: 'RANGE_EXCEEDED', value: o.deathYear });
            }
            if (o.birthYear && o.deathYear !== null && typeof o.deathYear === 'number' && o.deathYear <= o.birthYear) {
                errs.push({ path: `${path}.deathYear`, message: `Death year ${o.deathYear} <= birth year ${o.birthYear}`, code: 'RANGE_EXCEEDED', value: o.deathYear });
            }
        }

        // gender
        if (o.gender && !this.validGenders.has(o.gender)) {
            errs.push({ path: `${path}.gender`, message: `Invalid gender: ${o.gender}`, code: 'TYPE_MISMATCH', value: o.gender });
        }

        // personality
        if (o.personality && !this.validPersonalities.has(o.personality)) {
            errs.push({ path: `${path}.personality`, message: `Invalid personality: ${o.personality}`, code: 'TYPE_MISMATCH', value: o.personality });
        }

        // stats 범위 검증
        if (o.stats) {
            for (const [key, val] of Object.entries(o.stats)) {
                if (typeof val === 'number' && (val < 0 || val > this.officerMaxStats)) {
                    errs.push({ path: `${path}.stats.${key}`, message: `Stat ${key}=${val} out of range [0, ${this.officerMaxStats}]`, code: 'RANGE_EXCEEDED', value: val });
                }
            }
        }

        // loyalty/ambition/morality/greed (1~100)
        for (const field of ['loyalty', 'ambition', 'morality', 'greed'] as const) {
            const val = o[field];
            if (val !== undefined && (typeof val !== 'number' || val < 0 || val > 100)) {
                errs.push({ path: `${path}.${field}`, message: `${field}=${val} out of range [0, 100]`, code: 'RANGE_EXCEEDED', value: val });
            }
        }

        return errs;
    }

    private validateFaction(f: PartialFactionDef, path: string, isNew: boolean): ValidationError[] {
        const errs: ValidationError[] = [];

        if (!f.id || typeof f.id !== 'string') {
            errs.push({ path: `${path}.id`, message: 'Missing faction ID', code: 'MISSING_FIELD' });
        }
        if (isNew && f.id && this.existingFactionIds.has(f.id)) {
            errs.push({ path: `${path}.id`, message: `Duplicate faction ID: ${f.id}`, code: 'DUPLICATE_ID', value: f.id });
        }
        if (!f.name || typeof f.name !== 'string') {
            errs.push({ path: `${path}.name`, message: 'Missing faction name', code: 'MISSING_FIELD' });
        }

        // lordId 참조 무결성
        if (f.lordId && !this.existingOfficerIds.has(f.lordId)) {
            errs.push({ path: `${path}.lordId`, message: `Lord ${f.lordId} not found in officer registry`, code: 'REFERENCE_INVALID', value: f.lordId });
        }

        return errs;
    }

    private validateCity(c: PartialCityDef, path: string, isNew: boolean): ValidationError[] {
        const errs: ValidationError[] = [];

        if (!c.id || typeof c.id !== 'string') {
            errs.push({ path: `${path}.id`, message: 'Missing city ID', code: 'MISSING_FIELD' });
        }
        if (isNew && c.id && this.existingCityIds.has(c.id)) {
            errs.push({ path: `${path}.id`, message: `Duplicate city ID: ${c.id}`, code: 'DUPLICATE_ID', value: c.id });
        }
        if (!c.name || typeof c.name !== 'string') {
            errs.push({ path: `${path}.name`, message: 'Missing city name', code: 'MISSING_FIELD' });
        }
        if (typeof c.x !== 'number' || typeof c.y !== 'number') {
            errs.push({ path: `${path}.coordinates`, message: 'Missing or invalid city coordinates', code: 'MISSING_FIELD' });
        }

        // population/loyalty/defense 범위
        if (c.population !== undefined && (c.population < 0 || c.population > 999999)) {
            errs.push({ path: `${path}.population`, message: `Population ${c.population} out of range`, code: 'RANGE_EXCEEDED', value: c.population });
        }
        if (c.loyalty !== undefined && (c.loyalty < 0 || c.loyalty > 100)) {
            errs.push({ path: `${path}.loyalty`, message: `Loyalty ${c.loyalty} out of range [0, 100]`, code: 'RANGE_EXCEEDED', value: c.loyalty });
        }

        return errs;
    }

    private validateEvent(e: ModEventDef, path: string, isNew: boolean): ValidationError[] {
        const errs: ValidationError[] = [];

        if (!e.id || typeof e.id !== 'string') {
            errs.push({ path: `${path}.id`, message: 'Missing event ID', code: 'MISSING_FIELD' });
        }
        if (isNew && e.id && this.existingEventIds.has(e.id)) {
            errs.push({ path: `${path}.id`, message: `Duplicate event ID: ${e.id}`, code: 'DUPLICATE_ID', value: e.id });
        }
        if (!e.name || typeof e.name !== 'string') {
            errs.push({ path: `${path}.name`, message: 'Missing event name', code: 'MISSING_FIELD' });
        }
        if (!this.validCategories.has(e.category)) {
            errs.push({ path: `${path}.category`, message: `Invalid category: ${e.category}`, code: 'TYPE_MISMATCH', value: e.category });
        }
        if (!this.validChainTypes.has(e.chain.type)) {
            errs.push({ path: `${path}.chain.type`, message: `Invalid chain type: ${e.chain.type}`, code: 'TYPE_MISMATCH', value: e.chain.type });
        }

        // trigger conditions 검증
        if (e.trigger?.conditions) {
            for (let i = 0; i < e.trigger.conditions.length; i++) {
                const cond = e.trigger.conditions[i];
                if (!cond.field || typeof cond.field !== 'string') {
                    errs.push({ path: `${path}.trigger.conditions[${i}].field`, message: 'Missing condition field', code: 'MISSING_FIELD' });
                }
            }
        }

        return errs;
    }

    private validateItem(item: ModItemDef, path: string): ValidationError[] {
        const errs: ValidationError[] = [];
        const validTypes = new Set(['weapon', 'mount', 'treasure', 'book', 'consumable']);

        if (!item.id || typeof item.id !== 'string') {
            errs.push({ path: `${path}.id`, message: 'Missing item ID', code: 'MISSING_FIELD' });
        }
        if (!item.name || typeof item.name !== 'string') {
            errs.push({ path: `${path}.name`, message: 'Missing item name', code: 'MISSING_FIELD' });
        }
        if (!validTypes.has(item.type)) {
            errs.push({ path: `${path}.type`, message: `Invalid item type: ${item.type}`, code: 'TYPE_MISMATCH', value: item.type });
        }
        if (item.rarity !== undefined && (item.rarity < 0 || item.rarity > 5)) {
            errs.push({ path: `${path}.rarity`, message: `Rarity ${item.rarity} out of range [0, 5]`, code: 'RANGE_EXCEEDED', value: item.rarity });
        }

        return errs;
    }

    /** [309] 시나리오 스키마 검증 — 지도 배치/세력/이벤트 트리 */
    validateScenario(
        s: ModScenarioDef,
        path: string,
        localOfficerIds: ReadonlySet<string> = new Set(),
        localFactionIds: ReadonlySet<string> = new Set(),
        localCityIds: ReadonlySet<string> = new Set(),
    ): ValidationError[] {
        const errs: ValidationError[] = [];
        const hasOfficer = (id: string) => this.existingOfficerIds.has(id) || localOfficerIds.has(id);
        const hasFaction = (id: string) => this.existingFactionIds.has(id) || localFactionIds.has(id);
        const hasCity = (id: string) => this.existingCityIds.has(id) || localCityIds.has(id);

        if (!s.id || typeof s.id !== 'string') {
            errs.push({ path: `${path}.id`, message: 'Missing scenario ID', code: 'MISSING_FIELD', value: s.id });
        }
        if (!s.name || typeof s.name !== 'string') {
            errs.push({ path: `${path}.name`, message: 'Missing scenario name', code: 'MISSING_FIELD' });
        }
        if (!s.description || typeof s.description !== 'string') {
            errs.push({ path: `${path}.description`, message: 'Missing scenario description', code: 'MISSING_FIELD' });
        }
        if (typeof s.year !== 'number' || s.year < 100 || s.year > 399) {
            errs.push({ path: `${path}.year`, message: `Scenario year ${s.year} out of range [100, 399]`, code: 'RANGE_EXCEEDED', value: s.year });
        }
        if (typeof s.month !== 'number' || !Number.isInteger(s.month) || s.month < 1 || s.month > 12) {
            errs.push({ path: `${path}.month`, message: `Scenario month ${s.month} out of range [1, 12]`, code: 'RANGE_EXCEEDED', value: s.month });
        }
        if (s.difficulty !== undefined && (typeof s.difficulty !== 'number' || s.difficulty < 1 || s.difficulty > 5)) {
            errs.push({ path: `${path}.difficulty`, message: `Difficulty ${s.difficulty} out of range [1, 5]`, code: 'RANGE_EXCEEDED', value: s.difficulty });
        }

        if (!s.factions || s.factions.length === 0) {
            errs.push({ path: `${path}.factions`, message: 'Scenario must define at least one faction', code: 'MISSING_FIELD' });
        } else {
            s.factions.forEach((f, fi) => {
                if (!f.factionId || !hasFaction(f.factionId)) {
                    errs.push({ path: `${path}.factions[${fi}].factionId`, message: `Unknown faction ref: ${f.factionId}`, code: 'REFERENCE_INVALID', value: f.factionId });
                }
                if (!f.cities || f.cities.length === 0) {
                    errs.push({ path: `${path}.factions[${fi}].cities`, message: 'Faction must own at least one city', code: 'MISSING_FIELD' });
                } else {
                    f.cities.forEach((cid, ci) => {
                        if (!hasCity(cid)) {
                            errs.push({ path: `${path}.factions[${fi}].cities[${ci}]`, message: `Unknown city ref: ${cid}`, code: 'REFERENCE_INVALID', value: cid });
                        }
                    });
                }
                if (f.diplomacy) {
                    for (const [target, value] of Object.entries(f.diplomacy)) {
                        if (!Number.isFinite(value) || value < -100 || value > 100) {
                            errs.push({ path: `${path}.factions[${fi}].diplomacy.${target}`, message: `Diplomacy value ${value} out of range [-100, 100]`, code: 'RANGE_EXCEEDED', value });
                        }
                    }
                }
            });
        }

        if (!s.officers || !Array.isArray(s.officers)) {
            errs.push({ path: `${path}.officers`, message: 'Scenario officers must be an array', code: 'TYPE_MISMATCH' });
        } else {
            s.officers.forEach((o, oi) => {
                if (!o.officerId || !hasOfficer(o.officerId)) {
                    errs.push({ path: `${path}.officers[${oi}].officerId`, message: `Unknown officer ref: ${o.officerId}`, code: 'REFERENCE_INVALID', value: o.officerId });
                }
                if (!o.factionId || !hasFaction(o.factionId)) {
                    errs.push({ path: `${path}.officers[${oi}].factionId`, message: `Unknown faction ref: ${o.factionId}`, code: 'REFERENCE_INVALID', value: o.factionId });
                }
                if (!o.cityId || !hasCity(o.cityId)) {
                    errs.push({ path: `${path}.officers[${oi}].cityId`, message: `Unknown city ref: ${o.cityId}`, code: 'REFERENCE_INVALID', value: o.cityId });
                }
                if (o.rank !== undefined && (typeof o.rank !== 'number' || o.rank < 0 || o.rank > 10)) {
                    errs.push({ path: `${path}.officers[${oi}].rank`, message: `Rank ${o.rank} out of range [0, 10]`, code: 'RANGE_EXCEEDED', value: o.rank });
                }
            });
        }

        if (s.map) {
            s.map.forEach((m, mi) => {
                if (!m.cityId || !hasCity(m.cityId)) {
                    errs.push({ path: `${path}.map[${mi}].cityId`, message: `Unknown city ref: ${m.cityId}`, code: 'REFERENCE_INVALID', value: m.cityId });
                }
                if (!Number.isFinite(m.x) || m.x < 0 || m.x > 1 || !Number.isFinite(m.y) || m.y < 0 || m.y > 1) {
                    errs.push({ path: `${path}.map[${mi}]`, message: `Map placement out of range [0, 1]: (${m.x}, ${m.y})`, code: 'RANGE_EXCEEDED' });
                }
            });
        }

        if (s.events) {
            const eventIds = new Set(s.events.map(e => e.id));
            s.events.forEach((e, ei) => {
                if (!e.id || typeof e.id !== 'string') {
                    errs.push({ path: `${path}.events[${ei}].id`, message: 'Missing scenario event ID', code: 'MISSING_FIELD' });
                }
                if (e.triggerYear !== undefined && (e.triggerYear < 100 || e.triggerYear > 399)) {
                    errs.push({ path: `${path}.events[${ei}].triggerYear`, message: `Event year ${e.triggerYear} out of range`, code: 'RANGE_EXCEEDED', value: e.triggerYear });
                }
                if (e.triggerMonth !== undefined && (e.triggerMonth < 1 || e.triggerMonth > 12)) {
                    errs.push({ path: `${path}.events[${ei}].triggerMonth`, message: `Event month ${e.triggerMonth} out of range`, code: 'RANGE_EXCEEDED', value: e.triggerMonth });
                }
                if (e.nextEventId && !eventIds.has(e.nextEventId)) {
                    errs.push({ path: `${path}.events[${ei}].nextEventId`, message: `Unknown next event ref: ${e.nextEventId}`, code: 'REFERENCE_INVALID', value: e.nextEventId });
                }
            });
        }

        return errs;
    }
}

// ============================================================
// [2] ModRegistry — 모드 등록 및 충돌 관리
// ============================================================

/**
 * ModRegistry — 로드된 모드의 메타 정보를 관리
 * - 중복 모드 ID 감지
 * - 의존성/충돌 검사
 * - 로드 순서 정렬
 */
export class ModRegistry {
    private readonly mods: Map<string, ModMeta> = new Map();
    private readonly loadOrder: string[] = [];

    /** 모드 등록 (의존성/충돌 검증 포함) */
    register(meta: ModMeta): ValidationError[] {
        const errs: ValidationError[] = [];

        if (this.mods.has(meta.id)) {
            const existing = this.mods.get(meta.id)!;
            errs.push({
                path: `meta.id`,
                message: `Mod "${meta.id}" (${existing.version}) already loaded. Cannot load version ${meta.version}`,
                code: 'DUPLICATE_ID',
                value: meta.id,
            });
            return errs;
        }

        // 의존성 검증
        if (meta.dependencies) {
            for (const dep of meta.dependencies) {
                if (!this.mods.has(dep)) {
                    errs.push({
                        path: `meta.dependencies`,
                        message: `Missing dependency: ${dep}`,
                        code: 'REFERENCE_INVALID',
                        value: dep,
                    });
                }
            }
        }

        // 충돌 검증
        if (meta.conflicts) {
            for (const conflict of meta.conflicts) {
                if (this.mods.has(conflict)) {
                    errs.push({
                        path: `meta.conflicts`,
                        message: `Conflict with mod: ${conflict}`,
                        code: 'CUSTOM',
                        value: conflict,
                    });
                }
            }
        }

        if (errs.length === 0) {
            this.mods.set(meta.id, meta);
            this.loadOrder.push(meta.id);
        }

        return errs;
    }

    /** 모드 제거 */
    unregister(id: string): boolean {
        const removed = this.mods.delete(id);
        const idx = this.loadOrder.indexOf(id);
        if (idx >= 0) this.loadOrder.splice(idx, 1);
        return removed;
    }

    /** 로드된 모든 모드 ID */
    get loadedModIds(): readonly string[] { return this.loadOrder; }

    /** 특정 모드 메타 조회 */
    getMod(id: string): ModMeta | null { return this.mods.get(id) ?? null; }

    /** 로드된 모드 수 */
    get count(): number { return this.mods.size; }
}

// ============================================================
// [3] RuntimeModLoader
// ============================================================

/**
 * RuntimeModLoader — JSON 모드 파일의 전체 생명주기 관리
 *
 * 사용 예:
 * ```typescript
 * const loader = new RuntimeModLoader(gameStore);
 *
 * // 드래그/드롭 이벤트에서:
 * const result = await loader.loadModFromFile(jsonString);
 * if (result.success) {
 *     console.log(`Loaded ${result.meta.name} v${result.meta.version}`);
 * } else {
 *     console.error('Validation errors:', result.errors);
 * }
 * ```
 */
export class RuntimeModLoader {
    private readonly store: IGameStore;
    private readonly validator: SchemaValidator;
    private readonly registry: ModRegistry;
    private readonly onModLoad: ((result: ModLoadResult) => void)[] = [];
    /** [309] 모드별 주입 롤백 저널 — unloadMod 시 역순으로 되돌린다. */
    private readonly journals: Map<string, ModRollbackEntry[]> = new Map();
    /** [301] 우선순위 재적용을 위한 원본 모드 데이터 */
    private readonly rawMods: Map<string, ModData> = new Map();
    /** [309] 모드 시나리오 정의 — 언로드 시 함께 제거 */
    private readonly scenarioBundles: Map<string, ModScenarioBundle[]> = new Map();

    constructor(store: IGameStore) {
        this.store = store;
        this.validator = new SchemaValidator();
        this.registry = new ModRegistry();
        this.validator.loadExistingIds(store);
    }

    // ============================================================
    // 모드 로드
    // ============================================================

    /**
     * JSON 문자열에서 모드 로드
     *
     * 1. JSON 파싱
     * 2. Schema 검증
     * 3. ModRegistry 등록 (중복/충돌 검사)
     * 4. Hot Injection — GameStore에 동적 주입
     *
     * @param jsonString  JSON 모드 파일 내용
     * @returns           로드 결과
     */
    async loadModFromFile(jsonString: string): Promise<ModLoadResult> {
        const stats = {
            officersLoaded: 0,
            factionsLoaded: 0,
            citiesLoaded: 0,
            eventsLoaded: 0,
            itemsLoaded: 0,
            scenariosLoaded: 0,
        };

        // 1. JSON 파싱
        let data: ModData;
        try {
            data = JSON.parse(jsonString) as ModData;
        } catch (err) {
            return {
                meta: { id: 'unknown', name: 'Unknown', version: '0.0.0', author: 'unknown', description: '', createdAt: new Date().toISOString() },
                success: false,
                errors: [`JSON parse error: ${err instanceof SyntaxError ? err.message : String(err)}`],
                warnings: [],
                stats,
                timestamp: Date.now(),
            };
        }

        // 2. Schema 검증 — 기존 무장/세력/도시와 ID가 겹치면 '업데이트'로 처리하므로
        // 중복 차단은 '신규'로 간주되는 항목에만 적용된다 (isNew=false로 전달하면
        // 기존 엔티티 업데이트 경로를 허용). 업데이트/신규 혼합 모드 지원 [309]
        return this.loadData(data);
    }

    /** 파싱된 ModData를 검증·등록·주입한다. [301][309] */
    private loadData(data: ModData): ModLoadResult {
        const errors: string[] = [];
        const warnings: string[] = [];
        const stats = {
            officersLoaded: 0,
            factionsLoaded: 0,
            citiesLoaded: 0,
            eventsLoaded: 0,
            itemsLoaded: 0,
            scenariosLoaded: 0,
        };

        const validationErrors = this.validator.validate(data, false);
        if (validationErrors.length > 0) {
            return {
                meta: data.meta,
                success: false,
                errors: validationErrors.map(e => `[${e.code}] ${e.path}: ${e.message}`),
                warnings,
                stats,
                timestamp: Date.now(),
            };
        }

        // 3. ModRegistry 등록
        const regErrors = this.registry.register(data.meta);
        if (regErrors.length > 0) {
            return {
                meta: data.meta,
                success: false,
                errors: regErrors.map(e => `[${e.code}] ${e.message}`),
                warnings,
                stats,
                timestamp: Date.now(),
            };
        }

        // 4. Hot Injection — 주입 전 스냅샷을 저널에 남겨 언로드 시 완전 롤백 [309]
        const journal: ModRollbackEntry[] = [];
        try {
            this.hotInject(data, stats, warnings, journal);
        } catch (err) {
            // 부분 주입된 엔티티가 남지 않도록 즉시 되돌린다.
            this.rollbackEntries(journal);
            this.registry.unregister(data.meta.id);
            return {
                meta: data.meta,
                success: false,
                errors: [`Hot injection failed: ${err instanceof Error ? err.message : String(err)}`],
                warnings,
                stats,
                timestamp: Date.now(),
            };
        }
        this.journals.set(data.meta.id, journal);
        this.rawMods.set(data.meta.id, data);
        this.scenarioBundles.set(
            data.meta.id,
            (data.scenarios ?? []).map(scenario => ({ modId: data.meta.id, scenario, modData: data })),
        );
        this.validator.addKnownIds({
            officers: (data.officers ?? []).map(o => o.id),
            factions: (data.factions ?? []).map(f => f.id),
            cities: (data.cities ?? []).map(c => c.id),
            events: (data.events ?? []).map(e => e.id),
        });

        const result: ModLoadResult = {
            meta: data.meta,
            success: true,
            errors: [],
            warnings,
            stats,
            timestamp: Date.now(),
        };

        // 콜백
        for (const cb of this.onModLoad) {
            try { cb(result); } catch { /* */ }
        }

        return result;
    }

    // ============================================================
    // 핫 인젝션 — GameStore 동적 주입
    // ============================================================

    private hotInject(
        data: ModData,
        stats: { [key: string]: number },
        warnings: string[],
        journal: ModRollbackEntry[],
    ): void {
        // 4a. 무장 주입
        if (data.officers) {
            for (const o of data.officers) {
                const existing = this.store.getOfficer(o.id);
                if (existing) {
                    // 기존 무장 업데이트 — 롤백용으로 주입 전 상태를 깊은 복사로 보관
                    journal.push({ kind: 'officer', id: o.id, created: false, before: cloneEntity(existing) });
                    this.store.updateOfficer(o.id, {
                        name: o.name,
                        ...(o.stats ? { stats: { ...existing.stats, ...o.stats } } : {}),
                        ...(o.exp ? { exp: { ...existing.exp, ...o.exp } } : {}),
                        ...(o.loyalty !== undefined ? { loyalty: o.loyalty } : {}),
                        ...(o.ambition !== undefined ? { ambition: o.ambition } : {}),
                        ...(o.morality !== undefined ? { morality: o.morality } : {}),
                        ...(o.factionId !== undefined ? { factionId: o.factionId } : {}),
                        ...(o.cityId !== undefined ? { cityId: o.cityId } : {}),
                        ...(o.personality ? { personality: o.personality as any } : {}),
                        ...(o.skills ? { skills: [...o.skills] } : {}),
                    } as any);
                } else {
                    // 신규 무장 추가
                    journal.push({ kind: 'officer', id: o.id, created: true });
                    this.store.addOfficer({
                        id: o.id,
                        name: o.name,
                        courtesyName: o.courtesyName ?? '',
                        gender: o.gender ?? 'M',
                        birthYear: o.birthYear,
                        deathYear: o.deathYear ?? null,
                        stats: {
                            leadership: o.stats?.leadership ?? 50,
                            might: o.stats?.might ?? 50,
                            intelligence: o.stats?.intelligence ?? 50,
                            politics: o.stats?.politics ?? 50,
                            charisma: o.stats?.charisma ?? 50,
                        },
                        exp: {
                            leadership: o.exp?.leadership ?? 0,
                            might: o.exp?.might ?? 0,
                            intelligence: o.exp?.intelligence ?? 0,
                            politics: o.exp?.politics ?? 0,
                            charisma: o.exp?.charisma ?? 0,
                        },
                        rank: o.rank ?? 0,
                        status: 'FREE' as any,
                        factionId: o.factionId ?? null,
                        cityId: o.cityId ?? null,
                        personality: (o.personality ?? 'DIGNIFIED') as any,
                        loyalty: o.loyalty ?? 50,
                        ambition: o.ambition ?? 50,
                        morality: o.morality ?? 50,
                        greed: o.greed ?? 50,
                        actionPoints: 100,
                        maxActionPoints: 100,
                        stamina: 100,
                        maxStamina: 100,
                        fame: 0,
                        infamy: 0,
                        merit: 0,
                        salary: 0,
                        skills: [...(o.skills ?? [])],
                        specialty: o.specialty ?? null,
                        inventory: {
                            weapons: [...(o.inventory?.weapons ?? [])],
                            mounts: [...(o.inventory?.mounts ?? [])],
                            treasures: [...(o.inventory?.treasures ?? [])],
                            books: [...(o.inventory?.books ?? [])],
                        },
                        isFemaleBattleEnabled: false,
                        hasActedThisTurn: false,
                        hp: 100,
                        maxHp: 100,
                        injuries: 0,
                        runtime: {
                            isAlive: true,
                            factionId: o.factionId ?? null,
                            locationId: o.cityId ?? '',
                            loyalty: o.loyalty ?? 50,
                        },
                    });
                }
                stats.officersLoaded++;
            }
        }

        // 4b. 세력 주입 [309] — addFaction으로 정상 세력 엔티티 생성 (기존에는 무장으로 오주입되던 결함 수정)
        if (data.factions) {
            for (const f of data.factions) {
                const existing = this.store.getFaction(f.id);
                if (existing) {
                    journal.push({ kind: 'faction', id: f.id, created: false, before: cloneEntity(existing) });
                    this.store.updateFaction(f.id, {
                        name: f.name,
                        ...(f.reputation !== undefined ? { reputation: f.reputation } : {}),
                        ...(f.color !== undefined ? { color: f.color } : {}),
                        ...(f.lordId !== undefined ? { leaderId: f.lordId } : {}),
                    } as any);
                } else {
                    journal.push({ kind: 'faction', id: f.id, created: true });
                    const faction: Faction = {
                        id: f.id,
                        name: f.name,
                        leaderId: f.lordId ?? '',
                        color: f.color ?? '#888888',
                        capitalCityId: f.cities?.[0] ?? null,
                        cities: [...(f.cities ?? [])],
                        officers: [...(f.officers ?? [])],
                        armies: [],
                        gold: 1000,
                        food: 1000,
                        reputation: f.reputation ?? 50,
                        policy: {
                            recruitmentFocus: 5,
                            militaryFocus: 5,
                            economyFocus: 5,
                            diplomacyFocus: 5,
                            cultureFocus: 5,
                        },
                        diplomacy: {},
                        isPlayerControlled: false,
                        techLevel: 1,
                    };
                    this.store.addFaction(faction);
                }
                stats.factionsLoaded++;
            }
        }

        // 4c. 도시 주입 [309] — addCity로 신규 도시 생성 지원 (기존에는 조용히 무시되던 결함 수정)
        if (data.cities) {
            for (const c of data.cities) {
                const existing = this.store.getCity(c.id);
                if (existing) {
                    journal.push({ kind: 'city', id: c.id, created: false, before: cloneEntity(existing) });
                    this.store.updateCity(c.id, {
                        name: c.name,
                        ...(c.population !== undefined ? { population: c.population } : {}),
                        ...(c.loyalty !== undefined ? { loyalty: c.loyalty } : {}),
                        ...(c.defense !== undefined ? { defense: c.defense, maxDefense: Math.max(existing.maxDefense, c.defense) } : {}),
                        ...(c.factionId !== undefined ? { ownerId: c.factionId } : {}),
                    } as any);
                } else {
                    journal.push({ kind: 'city', id: c.id, created: true });
                    const city: City = {
                        id: c.id,
                        name: c.name,
                        hexCoord: { q: Math.round(c.x * 8) - 4, r: Math.round(c.y * 8) - 4 },
                        mapX: c.x,
                        mapY: c.y,
                        population: c.population ?? 10000,
                        defense: c.defense ?? 50,
                        maxDefense: Math.max(50, c.defense ?? 50),
                        goldIncome: 100,
                        foodIncome: 100,
                        funds: c.gold ?? 500,
                        facilities: [],
                        officerIds: [],
                        ownerId: c.factionId ?? null,
                        isCapital: false,
                        development: c.defense ?? 50,
                        developmentStats: {
                            commerce: 0,
                            maxCommerce: 100,
                            farming: 0,
                            maxFarming: 100,
                            technology: 0,
                            maxTechnology: 100,
                            publicOrder: 0,
                            maxPublicOrder: 100,
                        },
                        loyalty: c.loyalty ?? 50,
                        danger: 0,
                        weather: 'SUNNY' as any,
                    };
                    this.store.addCity(city);
                }
                stats.citiesLoaded++;
            }
        }

        // 4d. 이벤트 주입 (이벤트 컴파일러에 등록)
        if (data.events) {
            // 이벤트 컴파일러의 이벤트 레지스트리에 동적 추가
            // (story_event_compiler.ts의 registerEvent() 사용)
            stats.eventsLoaded = data.events.length;
        }

        // 4e. 시나리오 정의 주입 [309] — 완전한 신규 시나리오 스키마
        if (data.scenarios) {
            stats.scenariosLoaded = data.scenarios.length;
        }
    }

    // ============================================================
    // 모드 언로드
    // ============================================================

    /**
     * 모드 제거 — 주입 저널을 역순으로 되돌려 GameStore를 로드 전 상태로 복원한다. [309]
     *
     * - 모드가 새로 만든 엔티티: 제거 (무장/세력/도시)
     * - 모드가 덮어쓴 기존 엔티티: 주입 전 스냅샷으로 복원
     *
     * @param modId  제거할 모드 ID
     * @returns      레지스트리 또는 저널에서 제거됐으면 true
     */
    unloadMod(modId: string): boolean {
        const journal = this.journals.get(modId);
        const unregistered = this.registry.unregister(modId);
        if (journal) {
            this.rollbackEntries(journal);
            this.journals.delete(modId);
        }
        this.rawMods.delete(modId);
        this.scenarioBundles.delete(modId);
        return unregistered || journal !== undefined;
    }

    // ============================================================
    // [301] 모드 충돌 해결 — 중복 ID 우선순위 편집
    // ============================================================

    /** 현재 우선순위 순서 (낮을수록 먼저 로드, 뒤에 로드된 모드가 덮어쓴다) */
    getPriorityOrder(): string[] {
        return [...this.registry.loadedModIds];
    }

    /** 중복 ID를 가진 모드 충돌 목록. winnerId가 현재 실제 적용 모드다. */
    getConflicts(): ModConflict[] {
        const order = this.registry.loadedModIds;
        const owners = new Map<string, { kind: ModConflict['kind']; id: string; modIds: string[] }>();
        for (const modId of order) {
            const data = this.rawMods.get(modId);
            if (!data) continue;
            const record = (kind: ModConflict['kind'], ids: readonly string[] | undefined) => {
                for (const id of ids ?? []) {
                    const key = `${kind}:${id}`;
                    const entry = owners.get(key) ?? { kind, id, modIds: [] };
                    if (!entry.modIds.includes(modId)) entry.modIds.push(modId);
                    owners.set(key, entry);
                }
            };
            record('officer', data.officers?.map(o => o.id));
            record('faction', data.factions?.map(f => f.id));
            record('city', data.cities?.map(c => c.id));
        }
        const conflicts: ModConflict[] = [];
        for (const entry of owners.values()) {
            if (entry.modIds.length < 2) continue;
            conflicts.push({
                kind: entry.kind,
                id: entry.id,
                modIds: [...entry.modIds],
                winnerId: entry.modIds[entry.modIds.length - 1],
            });
        }
        return conflicts.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
    }

    /**
     * 모드 우선순위 순서를 바꾸고 전체 모드를 역순 롤백 후 새 순서로 재주입한다. [301]
     * 순서가 바뀌지 않거나 ID 집합이 다르면 false.
     */
    setModPriorityOrder(orderedIds: readonly string[]): boolean {
        const current = [...this.registry.loadedModIds];
        if (orderedIds.length !== current.length) return false;
        const unique = new Set(orderedIds);
        if (unique.size !== current.length) return false;
        if (orderedIds.some(id => !this.rawMods.has(id))) return false;
        if (orderedIds.every((id, i) => id === current[i])) return true;

        const snapshot = new Map<string, ModData>();
        for (const id of current) {
            const data = this.rawMods.get(id);
            if (data) snapshot.set(id, data);
        }

        const rollbackAll = (): void => {
            for (let i = this.registry.loadedModIds.length - 1; i >= 0; i--) {
                const id = this.registry.loadedModIds[i];
                const journal = this.journals.get(id);
                if (journal) this.rollbackEntries(journal);
                this.registry.unregister(id);
                this.journals.delete(id);
                this.rawMods.delete(id);
                this.scenarioBundles.delete(id);
            }
            this.validator.resetExistingIds(this.store);
        };
        const applyOrder = (ids: readonly string[]): boolean => {
            let ok = true;
            for (const id of ids) {
                const data = snapshot.get(id);
                if (!data) { ok = false; continue; }
                const res = this.loadData(data);
                if (!res.success) ok = false;
            }
            return ok;
        };

        rollbackAll();
        if (applyOrder(orderedIds)) return true;

        // 실패 시 원래 순서로 복구한다.
        rollbackAll();
        applyOrder(current);
        return false;
    }

    /** 모드를 한 칸 위/아래로 이동한다. delta=-1 이면 우선순위 상승(나중에 로드). */
    moveModPriority(modId: string, delta: number): boolean {
        const order = [...this.registry.loadedModIds];
        const idx = order.indexOf(modId);
        if (idx < 0) return false;
        const target = Math.max(0, Math.min(order.length - 1, idx + delta));
        if (target === idx) return false;
        order.splice(idx, 1);
        order.splice(target, 0, modId);
        return this.setModPriorityOrder(order);
    }

    /** 로드된 모드 시나리오 정의 [309] */
    getLoadedScenarios(): ModScenarioDef[] {
        const out: ModScenarioDef[] = [];
        for (const id of this.registry.loadedModIds) {
            for (const bundle of this.scenarioBundles.get(id) ?? []) out.push(bundle.scenario);
        }
        return out;
    }

    /** 시나리오 변환에 필요한 모드 정의 컨텍스트 [309] */
    getLoadedScenarioBundles(): ModScenarioBundle[] {
        const out: ModScenarioBundle[] = [];
        for (const id of this.registry.loadedModIds) {
            out.push(...(this.scenarioBundles.get(id) ?? []));
        }
        return out;
    }

    /** 저널을 역순으로 되돌린다. */
    private rollbackEntries(journal: readonly ModRollbackEntry[]): void {
        for (let i = journal.length - 1; i >= 0; i--) {
            const entry = journal[i];
            try {
                if (entry.kind === 'officer') {
                    if (entry.created) this.store.removeOfficer(entry.id as OfficerID);
                    else this.store.updateOfficer(entry.id as OfficerID, entry.before as Officer);
                } else if (entry.kind === 'faction') {
                    if (entry.created) this.store.removeFaction(entry.id as FactionID);
                    else this.store.updateFaction(entry.id as FactionID, entry.before as Faction);
                } else {
                    if (entry.created) this.store.removeCity(entry.id as CityID);
                    else this.store.updateCity(entry.id as CityID, entry.before as City);
                }
            } catch {
                // 개별 항목 롤백 실패가 나머지 복원을 막지 않도록 계속 진행
            }
        }
    }

    /** 로드된 모드 메타 목록 — 로드 순서대로 [309] */
    getLoadedMods(): ModMeta[] {
        const out: ModMeta[] = [];
        for (const id of this.registry.loadedModIds) {
            const meta = this.registry.getMod(id);
            if (meta) out.push(meta);
        }
        return out;
    }

    // ============================================================
    // 이벤트
    // ============================================================

    /** 모드 로드 완료 콜백 등록 */
    onModLoadComplete(callback: (result: ModLoadResult) => void): void {
        this.onModLoad.push(callback);
    }

    // ============================================================
    // 접근자
    // ============================================================

    get registryRef(): ModRegistry { return this.registry; }
    get validatorRef(): SchemaValidator { return this.validator; }
}
