/**
 * [E43] PWA Service Worker 업데이트 알림기 테스트
 *
 * - 첫 설치에서는 알리지 않는다 (컨트롤러가 없던 시점)
 * - 기존 컨트롤러가 있을 때 새 SW 설치/교체가 확인되면 정확히 1회 알린다
 * - applyUpdate 는 대기 워커에 SKIP_WAITING 을 보내고 콜백을 호출한다
 */

import { describe, it, expect } from 'vitest';
import {
    SwUpdateNotifier,
    setupSwUpdateNotifier,
    type SwContainerLike,
    type SwRegistrationLike,
    type SwWorkerLike,
} from '../src/core/sw_update_notifier.js';

class FakeWorker implements SwWorkerLike {
    state = 'installing';
    posted: unknown[] = [];
    private listeners = new Map<string, Array<() => void>>();

    addEventListener(type: string, listener: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    postMessage(message: unknown): void { this.posted.push(message); }

    fire(type: string): void {
        for (const listener of this.listeners.get(type) ?? []) listener();
    }

    setState(state: string): void {
        this.state = state;
        this.fire('statechange');
    }
}

class FakeRegistration implements SwRegistrationLike {
    installing: SwWorkerLike | null = null;
    waiting: SwWorkerLike | null = null;
    private listeners = new Map<string, Array<() => void>>();

    addEventListener(type: string, listener: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    fire(type: string): void {
        for (const listener of this.listeners.get(type) ?? []) listener();
    }
}

class FakeContainer implements SwContainerLike {
    controller: unknown = null;
    registerCalls: string[] = [];
    registration = new FakeRegistration();
    registerShouldFail = false;
    private listeners = new Map<string, Array<() => void>>();

    async register(scriptURL: string): Promise<SwRegistrationLike> {
        this.registerCalls.push(scriptURL);
        if (this.registerShouldFail) throw new Error('register failed');
        return this.registration;
    }

    addEventListener(type: string, listener: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    fireControllerChange(): void {
        for (const listener of this.listeners.get('controllerchange') ?? []) listener();
    }
}

describe('SwUpdateNotifier [E43]', () => {
    it('첫 설치(컨트롤러 없음)에서는 updatefound·controllerchange 모두 알리지 않는다', async () => {
        const container = new FakeContainer();
        let notified = 0;
        const notifier = new SwUpdateNotifier({
            container,
            onUpdateAvailable: () => { notified++; },
            onApplyUpdate: () => { /* noop */ },
        });
        await notifier.start();
        expect(container.registerCalls).toEqual(['sw.js']);

        const worker = new FakeWorker();
        container.registration.installing = worker;
        container.registration.fire('updatefound');
        worker.setState('installed');
        // clients.claim() 으로 첫 컨트롤러가 붙는 순간
        container.fireControllerChange();

        expect(notified).toBe(0);
        expect(notifier.notified).toBe(false);
    });

    it('기존 컨트롤러가 있을 때 새 SW 가 installed 되면 1회 알린다', async () => {
        const container = new FakeContainer();
        container.controller = { state: 'activated' };
        let notified = 0;
        const notifier = new SwUpdateNotifier({
            container,
            onUpdateAvailable: () => { notified++; },
            onApplyUpdate: () => { /* noop */ },
        });
        await notifier.start();

        const worker = new FakeWorker();
        container.registration.installing = worker;
        container.registration.fire('updatefound');
        worker.setState('activating'); // 아직 installed 아님
        expect(notified).toBe(0);
        worker.setState('installed');
        // skipWaiting + controllerchange 가 뒤이어 와도 중복 알림 없음
        container.fireControllerChange();

        expect(notified).toBe(1);
        expect(notifier.notified).toBe(true);
    });

    it('updatefound 없이 controllerchange 만 와도(즉시 활성화) 기존 컨트롤러가 있으면 알린다', async () => {
        const container = new FakeContainer();
        container.controller = { state: 'activated' };
        let notified = 0;
        const notifier = new SwUpdateNotifier({
            container,
            onUpdateAvailable: () => { notified++; },
            onApplyUpdate: () => { /* noop */ },
        });
        await notifier.start();
        container.fireControllerChange();
        container.fireControllerChange();
        expect(notified).toBe(1);
    });

    it('등록 시점에 이미 waiting 중인 새 SW 가 있고 기존 컨트롤러가 있으면 알린다', async () => {
        const container = new FakeContainer();
        container.controller = { state: 'activated' };
        container.registration.waiting = new FakeWorker();
        let notified = 0;
        const notifier = new SwUpdateNotifier({
            container,
            onUpdateAvailable: () => { notified++; },
            onApplyUpdate: () => { /* noop */ },
        });
        await notifier.start();
        expect(notified).toBe(1);
        expect(notifier.notified).toBe(true);
    });

    it('applyUpdate 는 waiting 워커에 SKIP_WAITING 을 보내고 적용 콜백을 호출한다', async () => {
        const container = new FakeContainer();
        container.controller = { state: 'activated' };
        const waiting = new FakeWorker();
        container.registration.waiting = waiting;
        let applied = 0;
        const notifier = new SwUpdateNotifier({
            container,
            onUpdateAvailable: () => { /* noop */ },
            onApplyUpdate: () => { applied++; },
        });
        await notifier.start();
        notifier.applyUpdate();

        expect(waiting.posted).toEqual([{ type: 'SKIP_WAITING' }]);
        expect(applied).toBe(1);
    });

    it('SW 등록 실패 시 예외 없이 null 을 반환한다', async () => {
        const container = new FakeContainer();
        container.registerShouldFail = true;
        const notifier = new SwUpdateNotifier({
            container,
            onUpdateAvailable: () => { /* noop */ },
            onApplyUpdate: () => { /* noop */ },
        });
        await expect(notifier.start()).resolves.toBeNull();
        expect(notifier.notified).toBe(false);
    });

    it('setupSwUpdateNotifier 는 컨테이너가 없으면 null 을 반환한다', () => {
        const result = setupSwUpdateNotifier({
            container: null,
            onUpdateAvailable: () => { /* noop */ },
            onApplyUpdate: () => { /* noop */ },
        });
        expect(result).toBeNull();
    });

    it('setupSwUpdateNotifier 는 커스텀 스크립트 경로로 시작한다', async () => {
        const container = new FakeContainer();
        container.controller = { state: 'activated' };
        let notified = 0;
        const created = setupSwUpdateNotifier({
            container,
            scriptUrl: 'custom-sw.js',
            onUpdateAvailable: () => { notified++; },
            onApplyUpdate: () => { /* noop */ },
        });
        expect(created).not.toBeNull();
        // register 는 비동기 — 마이크로태스크 대기
        await Promise.resolve();
        await Promise.resolve();
        expect(container.registerCalls).toEqual(['custom-sw.js']);
        container.fireControllerChange();
        expect(notified).toBe(1);
    });
});
