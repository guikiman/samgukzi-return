/**
 * [309] 모드 시나리오 스키마 → ScenarioData 변환기
 *
 * 모드가 정의한 도시/세력/무장 참조와 지도 배치·이벤트 트리를
 * 기존 시나리오 월드 빌더가 바로 사용할 수 있는 형태로 변환한다.
 */

import type { ModScenarioBundle, ModScenarioDef, ModData } from './runtime_mod_loader.js';
import type {
    ScenarioCityData,
    ScenarioData,
    ScenarioEventTreeNode,
    ScenarioFaction,
} from './scenario_system.js';

const MOD_FACTION_PALETTE = [
    '#c0392b', '#2980b9', '#27ae60', '#8e44ad',
    '#d35400', '#16a085', '#7f8c8d', '#c2185b',
] as const;

function cityNameOf(modData: ModData, cityId: string): string {
    return modData.cities?.find(c => c.id === cityId)?.name ?? cityId;
}

function cityCoordOf(
    modData: ModData,
    scenario: ModScenarioDef,
    cityId: string,
): { x: number; y: number } | null {
    const placed = scenario.map?.find(m => m.cityId === cityId);
    if (placed) return { x: placed.x, y: placed.y };
    const def = modData.cities?.find(c => c.id === cityId);
    if (def && Number.isFinite(def.x) && Number.isFinite(def.y)) return { x: def.x, y: def.y };
    return null;
}

/** 모드 시나리오 하나를 ScenarioData로 변환한다. */
export function modScenarioToScenarioData(bundle: ModScenarioBundle): ScenarioData {
    const { scenario, modData, modId } = bundle;
    const factions: ScenarioFaction[] = [];
    const cities: ScenarioCityData[] = [];
    const rosters: Record<number, string[]> = {};

    scenario.factions.forEach((sf, factionIndex) => {
        const factionDef = modData.factions?.find(f => f.id === sf.factionId);
        const factionOfficers = scenario.officers
            .filter(o => o.factionId === sf.factionId)
            .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
        const leaderId = factionOfficers[0]?.officerId ?? '';
        const ownedCities = sf.cities.length > 0 ? sf.cities : [];
        const capitalId = ownedCities[0] ?? '';
        const capitalName = cityNameOf(modData, capitalId);
        const capitalCoord = cityCoordOf(modData, scenario, capitalId);
        const capitalDef = modData.cities?.find(c => c.id === capitalId);

        const profile = capitalDef ? {
            population: capitalDef.population,
            defense: capitalDef.defense,
            funds: capitalDef.gold,
            loyalty: capitalDef.loyalty,
        } : undefined;

        factions.push({
            name: factionDef?.name ?? sf.factionId,
            capital: capitalName,
            leader_id: leaderId,
            color: factionDef?.color ?? MOD_FACTION_PALETTE[factionIndex % MOD_FACTION_PALETTE.length],
            ...(capitalCoord ? { map_x: capitalCoord.x, map_y: capitalCoord.y } : {}),
            ...(profile ? { city_profile: profile } : {}),
        });

        rosters[factionIndex] = factionOfficers.map(o => o.officerId);

        // 수도 외 도시 — 지도 배치 + 소속 세력 인덱스
        ownedCities.slice(1).forEach((cityId) => {
            const coord = cityCoordOf(modData, scenario, cityId);
            const def = modData.cities?.find(c => c.id === cityId);
            cities.push({
                name: cityNameOf(modData, cityId),
                faction_index: factionIndex,
                ...(coord ? { map_x: coord.x, map_y: coord.y } : {}),
                ...(def ? {
                    profile: {
                        population: def.population,
                        defense: def.defense,
                        funds: def.gold,
                        loyalty: def.loyalty,
                    },
                } : {}),
            });
        });
    });

    const events: ScenarioEventTreeNode[] | undefined = scenario.events?.map(e => ({
        id: e.id,
        title: e.title,
        description: e.description,
        triggerYear: e.triggerYear,
        triggerMonth: e.triggerMonth,
        nextEventId: e.nextEventId,
    }));

    return {
        id: scenario.id,
        title_kr: scenario.name,
        title_en: scenario.titleEn ?? scenario.name,
        start_date: `${scenario.year}-${String(scenario.month).padStart(2, '0')}`,
        description: scenario.description,
        difficulty: Math.max(1, Math.min(5, scenario.difficulty ?? 3)),
        factions,
        ...(cities.length > 0 ? { cities } : {}),
        mod_rosters: rosters,
        ...(events ? { mod_events: events } : {}),
        mod_id: modId,
        special_conditions: {
            victory: 'mod_scenario',
            historical_mode: false,
        },
        status: 'mod',
    };
}

/** 로더의 모든 모드 시나리오 번들을 변환한다. 잘못된 번들은 건너뛴다. */
export function convertModScenarios(bundles: readonly ModScenarioBundle[]): ScenarioData[] {
    const out: ScenarioData[] = [];
    const seen = new Set<string>();
    for (const bundle of bundles) {
        if (!bundle.scenario?.id || seen.has(bundle.scenario.id)) continue;
        try {
            out.push(modScenarioToScenarioData(bundle));
            seen.add(bundle.scenario.id);
        } catch {
            // 개별 시나리오 변환 실패가 나머지 모드 시나리오를 막지 않는다.
        }
    }
    return out;
}
