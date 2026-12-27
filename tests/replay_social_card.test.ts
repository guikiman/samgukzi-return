// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { summarizeReplayForSocialCard, renderReplaySocialCardSvg, createReplaySocialCardDataUrl, buildReplaySocialCardMeta, applyReplaySocialCardMeta, formatReplaySocialCardText, escapeSocialCardXml } from '../src/core/replay_social_card.js';
import type { ReplayActionLog } from '../src/core/replay_share_manager.js';

function log(turn: number, officerId: string, actionType: string, value: number): ReplayActionLog {
    return { turn, officerId, actionType, targetId: null, value, x: 0, y: 0 };
}

describe('[312] 리플레이 공유 소셜 카드', () => {
    it('전투 스코어를 요약한다 — 총 격파/공격 횟수/최고 활약', () => {
        const summary = summarizeReplayForSocialCard([
            log(1, 'guan_yu', 'ATTACK', 300),
            log(1, 'zhang_fei', 'ATTACK', 120),
            log(2, 'guan_yu', 'ATTACK', 200),
            log(2, 'guan_yu', 'MOVE', 0),
            log(3, 'zhang_fei', 'ATTACK', 80),
        ]);
        expect(summary.actionCount).toBe(5);
        expect(summary.turnCount).toBe(3);
        expect(summary.attackCount).toBe(4);
        expect(summary.totalDamage).toBe(700);
        expect(summary.officerCount).toBe(2);
        expect(summary.topOfficerId).toBe('guan_yu');
        expect(summary.topOfficerDamage).toBe(500);
        expect(summary.title).toContain('4회 공격');
        expect(summary.description).toContain('턴 3');
    });

    it('빈 로그에서도 안전한 기본 요약을 만든다', () => {
        const summary = summarizeReplayForSocialCard([]);
        expect(summary.actionCount).toBe(0);
        expect(summary.totalDamage).toBe(0);
        expect(summary.topOfficerId).toBeNull();
        expect(summary.title).toContain('리플레이');
    });

    it('SVG 카드에 요약 수치가 들어가고 XML 특수문자를 이스케이프한다', () => {
        const summary = summarizeReplayForSocialCard([log(2, '<script>', 'ATTACK', 500)]);
        const svg = renderReplaySocialCardSvg(summary);
        expect(svg).toContain('<svg');
        expect(svg).toContain('width="1200"');
        expect(svg).toContain('500');
        expect(svg).not.toContain('<script>');
        expect(svg).toContain('&lt;script&gt;');
        expect(escapeSocialCardXml(`a&"b'`)).toBe('a&amp;&quot;b&#39;');
    });

    it('데이터 URL과 OG/Twitter 메타를 생성한다', () => {
        const summary = summarizeReplayForSocialCard([log(1, 'cao_cao', 'ATTACK', 123)]);
        const url = createReplaySocialCardDataUrl(summary);
        expect(url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
        const meta = buildReplaySocialCardMeta(summary, 'https://example.test/?replay=abc');
        expect(meta['og:title']).toBe(summary.title);
        expect(meta['og:url']).toBe('https://example.test/?replay=abc');
        expect(meta['twitter:card']).toBe('summary_large_image');
        expect(meta['og:image']).toContain('data:image/svg+xml');
    });

    it('문서 head 의 메타 태그를 생성/갱신한다', () => {
        document.head.innerHTML = '';
        const summary = summarizeReplayForSocialCard([log(1, 'liu_bei', 'ATTACK', 50)]);
        applyReplaySocialCardMeta(document, summary, 'https://example.test/?replay=x');
        const ogTitle = document.head.querySelector('meta[property="og:title"]');
        expect(ogTitle?.getAttribute('content')).toBe(summary.title);
        const twitter = document.head.querySelector('meta[name="twitter:card"]');
        expect(twitter?.getAttribute('content')).toBe('summary_large_image');

        // 두 번째 호출은 중복 태그를 만들지 않고 갱신한다
        const next = summarizeReplayForSocialCard([log(1, 'liu_bei', 'ATTACK', 99)]);
        applyReplaySocialCardMeta(document, next, 'https://example.test/?replay=y');
        expect(document.head.querySelectorAll('meta[property="og:title"]').length).toBe(1);
        expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(next.title);
    });

    it('클립보드 공유 텍스트에 제목·요약·URL을 포함한다', () => {
        const summary = summarizeReplayForSocialCard([log(1, 'sun_quan', 'ATTACK', 10)]);
        const text = formatReplaySocialCardText(summary, 'https://example.test/?replay=z');
        expect(text).toContain(summary.title);
        expect(text).toContain(summary.description);
        expect(text).toContain('https://example.test/?replay=z');
    });
});
