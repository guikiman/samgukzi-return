import type { GameState, FactionState, OfficerState, CityState } from "./sisyphus_orchestrator";
import type { SaveHeader } from "./save_serializer";

export const CURRENT_SCHEMA_VERSION = 1;

interface MigrationStep {
  from: number;
  to: number;
  migrate: (state: Record<string, unknown>) => Record<string, unknown>;
}

const migrations: MigrationStep[] = [];

export function registerMigration(from: number, to: number, migrate: (state: Record<string, unknown>) => Record<string, unknown>): void {
  if (from + 1 !== to) {
    throw new Error(`Migration must be sequential (from ${from} → to ${to}), not skip versions`);
  }
  const existing = migrations.findIndex(m => m.from === from || m.to === to);
  if (existing >= 0) {
    throw new Error(`Migration from ${from} to ${to} already registered`);
  }
  migrations.push({ from, to, migrate });
  migrations.sort((a, b) => a.from - b.from);
}

export function migrateState(state: Record<string, unknown>, fromVersion: number, toVersion: number): Record<string, unknown> {
  let current = { ...state };
  let currentVersion = fromVersion;

  while (currentVersion < toVersion) {
    const step = migrations.find(m => m.from === currentVersion);
    if (!step) {
      throw new Error(`No migration path from version ${currentVersion} to ${currentVersion + 1}`);
    }
    current = step.migrate(current);
    currentVersion = step.to;
  }

  current._schemaVersion = toVersion;
  return current;
}

export function getMigrationPath(fromVersion: number, toVersion: number): string[] {
  const path: string[] = [];
  let current = fromVersion;
  while (current < toVersion) {
    const step = migrations.find(m => m.from === current);
    if (!step) break;
    path.push(step.migrate.name || `v${step.from}_to_v${step.to}`);
    current = step.to;
  }
  return path;
}

export function ensureSchemaVersion(data: Record<string, unknown>, header: SaveHeader): Record<string, unknown> {
  const version = data._schemaVersion as number ?? header.version ?? 0;
  if (version < CURRENT_SCHEMA_VERSION) {
    return migrateState(data, version, CURRENT_SCHEMA_VERSION);
  }
  return data;
}

export function getSchemaVersion(data: Record<string, unknown>): number {
  return (data._schemaVersion as number) ?? 0;
}

export const SCHEMA_VERSION_KEY = "_schemaVersion";

/**
 * [212] 내장 v0 → v1 마이그레이션
 *
 * 최초 스키마 버전이 없는 구버전 세이브(_schemaVersion 없음)도 로드할 수 있도록
 * 핵심 컨테이너와 달력 필드를 안전한 기본값으로 정규화한다.
 * 이미 채워진 값은 덮어쓰지 않는다.
 */
registerMigration(0, 1, (state) => {
  const next: Record<string, unknown> = { ...state };
  if (!next.calendar || typeof next.calendar !== 'object') {
    const legacy = next as { currentYear?: unknown; currentMonth?: unknown };
    next.calendar = {
      year: typeof legacy.currentYear === 'number' ? legacy.currentYear : 184,
      month: typeof legacy.currentMonth === 'number' ? legacy.currentMonth : 1,
    };
  }
  if (typeof next.currentTurn !== 'number') next.currentTurn = 0;
  if (!next.officers || typeof next.officers !== 'object') next.officers = {};
  if (!next.factions || typeof next.factions !== 'object') next.factions = {};
  if (!next.cities || typeof next.cities !== 'object') next.cities = {};
  if (!Array.isArray(next.turnQueue)) next.turnQueue = [];
  if (!Array.isArray(next.renderQueue)) next.renderQueue = [];
  return next;
});