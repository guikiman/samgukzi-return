/**
 * [312] 리플레이 공유 링크 소셜 카드 — OG image 전투 스코어 요약
 *
 * 정적 PWA 환경에서도 공유 링크가 리치 프리뷰를 갖도록
 * 리플레이 로그를 전투 스코어 요약으로 집계하고,
 * 요약을 담은 SVG OG 이미지와 메타 태그를 생성한다.
 */

import type { ReplayActionLog } from './replay_share_manager.js';

export interface ReplaySocialCardSummary {
    readonly title: string;
    readonly description: string;
    readonly actionCount: number;
    readonly turnCount: number;
    readonly attackCount: number;
    readonly totalDamage: number;
    readonly officerCount: number;
    readonly topOfficerId: string | null;
    readonly topOfficerDamage: number;
}

export interface ReplaySocialCardMeta {
    readonly 'og:title': string;
    readonly 'og:description': string;
    readonly 'og:image': string;
    readonly 'og:url': string;
    readonly 'og:type': 'website';
    readonly 'twitter:card': 'summary_large_image';
    readonly 'twitter:title': string;
    readonly 'twitter:description': string;
    readonly 'twitter:image': string;
}

/** XML/HTML 속성·본문에 안전하도록 최소 이스케이프 */
export function escapeSocialCardXml(value: string): string {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** 리플레이 로그에서 전투 스코어 요약을 만든다. 로그가 비어도 안전한 기본값을 반환한다. */
export function summarizeReplayForSocialCard(
    logs: readonly ReplayActionLog[],
): ReplaySocialCardSummary {
    const officers = new Set<string>();
    const damageByOfficer = new Map<string, number>();
    let attackCount = 0;
    let totalDamage = 0;
    let turnCount = 0;

    for (const log of logs) {
        if (log.officerId) officers.add(log.officerId);
        if (Number.isFinite(log.turn)) turnCount = Math.max(turnCount, log.turn);
        const action = String(log.actionType ?? '').toUpperCase();
        if (action === 'ATTACK') {
            attackCount++;
            const damage = Math.max(0, Math.round(Number(log.value) || 0));
            totalDamage += damage;
            if (log.officerId) {
                damageByOfficer.set(log.officerId, (damageByOfficer.get(log.officerId) ?? 0) + damage);
            }
        }
    }

    let topOfficerId: string | null = null;
    let topOfficerDamage = 0;
    for (const [id, damage] of damageByOfficer) {
        if (damage > topOfficerDamage || (damage === topOfficerDamage && topOfficerId !== null && id < topOfficerId)) {
            topOfficerId = id;
            topOfficerDamage = damage;
        }
    }

    const officerCount = officers.size;
    const title = attackCount > 0
        ? `⚔️ 삼국지리턴 전투 리플레이 — ${attackCount}회 공격 · ${totalDamage.toLocaleString()} 격파`
        : '🎬 삼국지리턴 전투 리플레이';
    const parts = [
        `턴 ${turnCount}`,
        `액션 ${logs.length}건`,
        `참전 ${officerCount}명`,
        topOfficerId ? `최고 활약 ${topOfficerId} (${topOfficerDamage.toLocaleString()})` : '격파 기록 없음',
    ];
    const description = parts.join(' · ');

    return {
        title,
        description,
        actionCount: logs.length,
        turnCount,
        attackCount,
        totalDamage,
        officerCount,
        topOfficerId,
        topOfficerDamage,
    };
}

/** OG 이미지용 1200x630 SVG — 전투 스코어 요약 카드 */
export function renderReplaySocialCardSvg(
    summary: ReplaySocialCardSummary,
    width = 1200,
    height = 630,
): string {
    const title = escapeSocialCardXml(summary.title);
    const description = escapeSocialCardXml(summary.description);
    const top = summary.topOfficerId
        ? `${escapeSocialCardXml(summary.topOfficerId)} · ${summary.topOfficerDamage.toLocaleString()} 격파`
        : '격파 기록 없음';
    const stats: Array<[string, string]> = [
        ['액션', String(summary.actionCount)],
        ['공격', String(summary.attackCount)],
        ['총 격파', summary.totalDamage.toLocaleString()],
        ['참전 무장', String(summary.officerCount)],
    ];
    const statCards = stats.map(([label, value], i) => {
        const x = 80 + i * 265;
        return `<g transform="translate(${x},360)">
            <rect width="240" height="150" rx="18" fill="#1b2233" stroke="#d4af37" stroke-opacity="0.55"/>
            <text x="120" y="60" text-anchor="middle" font-size="34" font-weight="700" fill="#d4af37">${escapeSocialCardXml(value)}</text>
            <text x="120" y="106" text-anchor="middle" font-size="22" fill="#c9d2e3">${escapeSocialCardXml(label)}</text>
        </g>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}">
        <defs>
            <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="#0e1525"/>
                <stop offset="1" stop-color="#2a1b1b"/>
            </linearGradient>
        </defs>
        <rect width="${width}" height="${height}" fill="url(#bg)"/>
        <text x="80" y="92" font-size="28" fill="#d4af37" letter-spacing="4">三國志리턴 · BATTLE REPLAY</text>
        <text x="80" y="172" font-size="52" font-weight="800" fill="#ffffff">${title}</text>
        <text x="80" y="230" font-size="26" fill="#c9d2e3">${description}</text>
        <text x="80" y="292" font-size="24" fill="#f0c96a">최고 활약: ${top}</text>
        ${statCards}
        <text x="80" y="580" font-size="22" fill="#8fa0bd">삼국지리턴 — 공유된 전투 리플레이가 자동 재생됩니다</text>
    </svg>`;
}

/** SVG를 data URL로 변환 — 외부 자산 없이 OG 이미지로 사용 */
export function createReplaySocialCardDataUrl(summary: ReplaySocialCardSummary): string {
    const svg = renderReplaySocialCardSvg(summary);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** 공유 URL과 요약으로 OG/Twitter 메타 맵을 만든다. */
export function buildReplaySocialCardMeta(
    summary: ReplaySocialCardSummary,
    shareUrl: string,
): ReplaySocialCardMeta {
    const image = createReplaySocialCardDataUrl(summary);
    return {
        'og:title': summary.title,
        'og:description': summary.description,
        'og:image': image,
        'og:url': shareUrl,
        'og:type': 'website',
        'twitter:card': 'summary_large_image',
        'twitter:title': summary.title,
        'twitter:description': summary.description,
        'twitter:image': image,
    };
}

/** 문서 head 에 OG/Twitter 메타 태그를 적용한다. 이미 있으면 내용만 갱신. */
export function applyReplaySocialCardMeta(
    doc: Document,
    summary: ReplaySocialCardSummary,
    shareUrl: string,
): ReplaySocialCardMeta {
    const meta = buildReplaySocialCardMeta(summary, shareUrl);
    for (const [key, value] of Object.entries(meta)) {
        const attr = key.startsWith('twitter:') ? 'name' : 'property';
        let tag = doc.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
        if (!tag) {
            tag = doc.createElement('meta');
            tag.setAttribute(attr, key);
            doc.head.appendChild(tag);
        }
        tag.setAttribute('content', value);
    }
    return meta;
}

/** 클립보드/공유 시트용 텍스트 요약 */
export function formatReplaySocialCardText(
    summary: ReplaySocialCardSummary,
    shareUrl: string,
): string {
    return `${summary.title}\n${summary.description}\n${shareUrl}`;
}
