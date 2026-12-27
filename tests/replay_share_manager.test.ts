import { describe, expect, it } from 'vitest';
import { ReplayShareManager, type ReplayCommandEvent, encodeReplayLogs, decodeReplayLogs } from '../src/core/replay_share_manager.js';
import { GameEngine } from '../src/core/game_engine.js';
import { GameStore } from '../src/core/game_store.js';
import { buildWorld } from '../src/core/scenario_system.js';
import scenarioIndex from '../src/data/scenarios/index.json';

const commandEvent: ReplayCommandEvent = {
    id: 'undo_battle_1',
    commandType: 'BATTLE',
    action: 'UNDO',
    turn: 3,
    timestamp: 1234,
    success: true,
    message: '전투 복구',
    logMessages: ['포로 처분 복구'],
    captiveOutcomes: [{
        officerId: 'officer_1',
        officerName: '관우',
        decision: 'RELEASE',
        success: false,
        message: '관우 포로를 석방했다',
    }],
};

describe('리플레이 커맨드 이벤트 [312][131-145][341-360]', () => {
    it('전투·포로·외교 명령 이벤트를 URL 로그와 함께 왕복한다', async () => {
        const manager = new ReplayShareManager();
        manager.recordAction(3, 'officer_1', 'ATTACK', 'enemy_1', 200, 1, 2);
        manager.recordCommandEvent(commandEvent);

        const encoded = await manager.exportToCompressedString();
        const restored = new ReplayShareManager();
        const logs = await restored.importFromCompressedString(encoded);

        expect(logs).toHaveLength(1);
        expect(restored.getCommandEvents()).toEqual([commandEvent]);
    });

    it('구버전 전투 로그 payload는 명령 이벤트 없이도 그대로 복원된다', async () => {
        const manager = new ReplayShareManager();
        manager.recordAction(1, 'officer_1', 'MOVE', null, 0, 0, 0);

        const restored = new ReplayShareManager();
        const logs = await restored.importFromCompressedString(await manager.exportToCompressedString());

        expect(logs[0]?.actionType).toBe('MOVE');
        expect(restored.getCommandEvents()).toEqual([]);
    });

    it('엔진 커맨드 리플레이가 URL 공유 파이프라인을 통해 왕복된다 [312]', async () => {
        const store = new GameStore();
        const engine = new GameEngine(store);
        const scenario = (scenarioIndex as Array<{ id: string }>).find(s => s.id === '05')!;
        const world = buildWorld(scenario as never, 0);
        engine.initWorld(world.officers, world.factions, world.cities, [], scenario.id);
        store.setGlobalState({ playerFactionId: world.factions[0].id });
        await engine.executeTurn();

        const commandEvents = engine.getCommandReplayLog();
        const manager = new ReplayShareManager();
        // 전투 액션 로그(샘플) + 엔진 명령 이벤트를 함께 실어 URL 공유 포맷을 검증한다.
        manager.recordAction(store.getGlobalState().turnCount, 'officer_1', 'TURN', null, 0, 0, 0);
        for (const ev of commandEvents) manager.recordCommandEvent(ev);

        const encoded = await manager.exportForUrlSharing();
        expect(encoded.length).toBeGreaterThan(0);
        expect(encoded.length).toBeLessThan(100 * 1024); // 100kB 제한

        // URL 파라미터로 안전한 base64url 문자만 포함
        expect(/^[A-Za-z0-9_-]+$/.test(encoded)).toBe(true);

        const restored = new ReplayShareManager();
        const logs = await restored.importFromCompressedString(encoded);
        expect(logs).toHaveLength(1);
        expect(logs[0].actionType).toBe('TURN');
        expect(restored.getCommandEvents()).toEqual(commandEvents);

        // 편의 함수도 동일한 로그를 왕복한다.
        const roundtripLogs = await decodeReplayLogs(await encodeReplayLogs(logs));
        expect(roundtripLogs).toEqual(logs);
    });
});
