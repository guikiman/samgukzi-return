/**
 * [301] 모드 충돌 감지 + 중복 ID 우선순위 편집(재주입 롤백) + UI 렌더러 테스트
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RuntimeModLoader } from '../src/core/runtime_mod_loader.js';
import { GameStore } from '../src/core/game_store.js';
import type { Officer } from '../src/core/types.js';
import { renderModManagerHtml, renderModConflictsHtml } from '../src/ui/mod_manager_panel.js';

function makeOfficer(id: string, name: string): Officer {
    return {
        id, name, courtesyName: '', gender: 'M', birthYear: 160, deathYear: null,
        stats: { leadership: 50, might: 50, intelligence: 50, politics: 50, charisma: 50 },
        exp: { leadership: 0, might: 0, intelligence: 0, politics: 0, charisma: 0 },
        rank: 0, status: 'FREE', factionId: null, cityId: null,
        personality: 'DIGNIFIED', loyalty: 50, ambition: 50, morality: 50, greed: 50,
        actionPoints: 100, maxActionPoints: 100, stamina: 100, maxStamina: 100,
        fame: 0, infamy: 0, merit: 0, salary: 0, skills: [], specialty: null,
        inventory: { weapons: [], mounts: [], treasures: [], books: [] },
        isFemaleBattleEnabled: false, hasActedThisTurn: false,
        hp: 100, maxHp: 100, injuries: 0,
        runtime: { isAlive: true, factionId: null, locationId: '', loyalty: 50 },
    };
}

function mod(id: string, officerName: string) {
    return {
        meta: { id, name: `모드 ${id}`, version: '1.0.0', author: 'tester', description: '', createdAt: '2026-12-27' },
        officers: [{ id: 'off_shared', name: officerName, birthYear: 160 }],
    };
}

describe('[301] 모드 충돌 우선순위', () => {
    let store: GameStore;
    let loader: RuntimeModLoader;

    beforeEach(async () => {
        store = new GameStore();
        store.addOfficer(makeOfficer('off_shared', '원본'));
        loader = new RuntimeModLoader(store);
        expect((await loader.loadModFromFile(JSON.stringify(mod('mod_a', 'A무장')))).success).toBe(true);
        expect((await loader.loadModFromFile(JSON.stringify(mod('mod_b', 'B무장')))).success).toBe(true);
    });

    it('중복 ID 충돌과 현재 승자를 감지한다', () => {
        const conflicts = loader.getConflicts();
        expect(conflicts).toEqual([{
            kind: 'officer', id: 'off_shared', modIds: ['mod_a', 'mod_b'], winnerId: 'mod_b',
        }]);
        expect(store.getOfficer('off_shared')!.name).toBe('B무장');
    });

    it('우선순위를 바꾸면 롤백 후 새 순서로 재주입한다', () => {
        expect(loader.setModPriorityOrder(['mod_b', 'mod_a'])).toBe(true);
        expect(loader.getPriorityOrder()).toEqual(['mod_b', 'mod_a']);
        expect(store.getOfficer('off_shared')!.name).toBe('A무장');
        expect(loader.getConflicts()[0].winnerId).toBe('mod_a');
        // 기존 엔티티가 새 엔티티로 중복 생성되지 않는다
        expect(store.getAllOfficers().filter(o => o.id === 'off_shared')).toHaveLength(1);
        expect(store.getOfficer('off_shared')!.runtime.isAlive).toBe(true);
    });

    it('moveModPriority로 한 칸씩 이동한다', () => {
        // 현재 [mod_a, mod_b] → mod_a 를 +1 하면 [mod_b, mod_a]
        expect(loader.moveModPriority('mod_a', 1)).toBe(true);
        expect(loader.getPriorityOrder()).toEqual(['mod_b', 'mod_a']);
        expect(store.getOfficer('off_shared')!.name).toBe('A무장');
        expect(loader.moveModPriority('mod_a', 1)).toBe(false); // 이미 끝
        expect(loader.moveModPriority('mod_a', -1)).toBe(true);
        expect(loader.getPriorityOrder()).toEqual(['mod_a', 'mod_b']);
        expect(store.getOfficer('off_shared')!.name).toBe('B무장');
    });

    it('잘못된 순서/없는 모드는 상태를 바꾸지 않고 false', () => {
        expect(loader.setModPriorityOrder(['mod_a'])).toBe(false);
        expect(loader.setModPriorityOrder(['mod_a', 'mod_x'])).toBe(false);
        expect(loader.setModPriorityOrder(['mod_a', 'mod_a'])).toBe(false);
        expect(loader.getPriorityOrder()).toEqual(['mod_a', 'mod_b']);
        expect(store.getOfficer('off_shared')!.name).toBe('B무장');
    });

    it('우선순위 변경 후 언로드하면 원본으로 정확히 롤백된다', () => {
        loader.setModPriorityOrder(['mod_b', 'mod_a']);
        loader.unloadMod('mod_a');
        expect(loader.getPriorityOrder()).toEqual(['mod_b']);
        expect(store.getOfficer('off_shared')!.name).toBe('B무장');
        loader.unloadMod('mod_b');
        expect(store.getOfficer('off_shared')!.name).toBe('원본');
    });
});

describe('[301] 충돌/우선순위 UI 렌더러', () => {
    const meta = (id: string) => ({
        id, name: `모드 ${id}`, version: '1.0.0', author: 'a', description: '', createdAt: '2026-12-27',
    });

    it('충돌 목록과 승자, 우선순위 버튼을 렌더링한다', () => {
        const conflicts = [{
            kind: 'officer' as const,
            id: 'off_shared',
            modIds: ['mod_a', 'mod_b'],
            winnerId: 'mod_b',
        }];
        const html = renderModManagerHtml([meta('mod_a'), meta('mod_b')], conflicts);
        expect(html).toContain('mod-priority-up');
        expect(html).toContain('mod-priority-down');
        expect(html).toContain('mod-conflict-item');
        expect(html).toContain('off_shared');
        expect(html).toContain('mod_a → mod_b');
        expect(html).toContain('우선: mod_b');
        expect(html).toContain('mod-share-link');
    });

    it('첫/마지막 모드의 경계 우선순위 버튼은 비활성화된다', () => {
        const html = renderModManagerHtml([meta('mod_a'), meta('mod_b')]);
        expect(html).toMatch(/mod-priority-down" data-mod-id="mod_a" disabled/);
        expect(html).toMatch(/mod-priority-up" data-mod-id="mod_b" disabled/);
    });

    it('충돌 ID와 모드 ID의 HTML을 이스케이프한다', () => {
        const html = renderModConflictsHtml([{
            kind: 'faction', id: '<b>x</b>', modIds: ['<script>'], winnerId: '"w"',
        }]);
        expect(html).not.toContain('<b>x</b>');
        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
        expect(html).toContain('&quot;w&quot;');
    });

    it('충돌이 없으면 충돌 섹션을 렌더링하지 않는다', () => {
        expect(renderModConflictsHtml([])).toBe('');
    });
});
