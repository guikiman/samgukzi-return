/**
 * [E43] PWA Service Worker 업데이트 알림기
 *
 * 배경:
 *   sw.js 는 설치 즉시 skipWaiting() + clients.claim() 으로 새 버전을 활성화한다.
 *   하지만 열려 있는 페이지는 옛 번들을 계속 실행하므로, 새 버전이 설치되면
 *   사용자에게 "새로고침" 안내를 띄워야 한다. 첫 설치(기존 컨트롤러 없음)에서는
 *   알리지 않는다 — 그건 업데이트가 아니라 최초 설치이기 때문이다.
 *
 * DOM 을 직접 만지지 않고 콜백(onUpdateAvailable / onApplyUpdate)만 호출하므로
 * 단위 테스트에서 가짜 컨테이너로 검증할 수 있다.
 */

export interface SwWorkerLike {
    readonly state: string;
    addEventListener(type: string, listener: () => void): void;
    postMessage?(message: unknown): void;
}

export interface SwRegistrationLike {
    readonly installing: SwWorkerLike | null;
    readonly waiting: SwWorkerLike | null;
    addEventListener(type: string, listener: () => void): void;
}

export interface SwContainerLike {
    readonly controller: unknown | null;
    register(scriptURL: string): Promise<SwRegistrationLike>;
    addEventListener(type: string, listener: () => void): void;
}

export interface SwUpdateNotifierOptions {
    /** navigator.serviceWorker (또는 테스트용 가짜 컨테이너) */
    container: SwContainerLike | null | undefined;
    /** 기본 'sw.js' — 서브경로 배포 호환을 위해 상대 경로 */
    scriptUrl?: string;
    /** 새 버전이 준비되면 호출 (배너 표시 등) */
    onUpdateAvailable: () => void;
    /** 사용자가 새로고침을 확정했을 때 호출 */
    onApplyUpdate: () => void;
}

export class SwUpdateNotifier {
    private readonly container: SwContainerLike;
    private readonly scriptUrl: string;
    private readonly onUpdateAvailable: () => void;
    private readonly onApplyUpdate: () => void;
    private hadControllerAtStart = false;
    private announced = false;
    private registration: SwRegistrationLike | null = null;
    private listening = false;

    constructor(options: SwUpdateNotifierOptions) {
        if (!options.container) {
            throw new Error('SwUpdateNotifier requires a ServiceWorkerContainer');
        }
        this.container = options.container;
        this.scriptUrl = options.scriptUrl ?? 'sw.js';
        this.onUpdateAvailable = options.onUpdateAvailable;
        this.onApplyUpdate = options.onApplyUpdate;
    }

    /** 업데이트 알림을 이미 띄웠는지 */
    get notified(): boolean { return this.announced; }

    /**
     * SW 등록 + 업데이트 감지 시작.
     * 첫 설치에서는 절대 알리지 않는다.
     */
    async start(): Promise<SwRegistrationLike | null> {
        if (this.listening) return this.registration;
        this.listening = true;
        // 페이지가 열린 시점에 이미 컨트롤러가 있었다면, 이후의 컨트롤러 교체는 업데이트다.
        this.hadControllerAtStart = !!this.container.controller;

        this.container.addEventListener('controllerchange', () => {
            if (this.hadControllerAtStart) this.announce();
        });

        let reg: SwRegistrationLike;
        try {
            reg = await this.container.register(this.scriptUrl);
        } catch {
            // 등록 실패(비보안 컨텍스트, 네트워크 오류) 시에도 게임은 정상 구동
            return null;
        }
        this.registration = reg;

        // 이미 대기 중인 새 SW (skipWaiting 을 쓰지 않는 환경 대비)
        if (reg.waiting && this.hadControllerAtStart) this.announce();

        reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
                if (installing.state === 'installed' && this.hadControllerAtStart) {
                    this.announce();
                }
            });
        });

        return reg;
    }

    /** 사용자가 새로고침을 눌렀을 때 — 대기 중 워커가 있으면 활성화 요청 후 콜백 */
    applyUpdate(): void {
        try {
            this.registration?.waiting?.postMessage?.({ type: 'SKIP_WAITING' });
        } catch {
            // postMessage 실패해도 새로고침은 진행한다
        }
        this.onApplyUpdate();
    }

    private announce(): void {
        if (this.announced) return;
        this.announced = true;
        this.onUpdateAvailable();
    }
}

/** navigator.serviceWorker 가 있으면 업데이트 감지기를 시작한다. */
export function setupSwUpdateNotifier(
    options: Partial<SwUpdateNotifierOptions> & Pick<SwUpdateNotifierOptions, 'onUpdateAvailable' | 'onApplyUpdate'>,
): SwUpdateNotifier | null {
    const container = options.container
        ?? (typeof navigator !== 'undefined' ? (navigator as unknown as { serviceWorker?: SwContainerLike }).serviceWorker : undefined);
    if (!container) return null;
    const notifier = new SwUpdateNotifier({
        container,
        scriptUrl: options.scriptUrl,
        onUpdateAvailable: options.onUpdateAvailable,
        onApplyUpdate: options.onApplyUpdate,
    });
    void notifier.start();
    return notifier;
}
