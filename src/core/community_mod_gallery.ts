/**
 * [309][520] 커뮤니티 모드 갤러리 — GitHub Discussions 공유 연동
 *
 * 정적 PWA 환경에서도 GitHub Discussions 게시판으로 모드를 공유하고
 * 공개 토론 목록을 갤러리 카드로 변환할 수 있도록 URL 빌더/파서를 제공한다.
 */

import type { ModMeta } from './runtime_mod_loader.js';

export interface CommunityRepo {
    readonly owner: string;
    readonly name: string;
}

export const COMMUNITY_REPO: CommunityRepo = {
    owner: 'guikiman',
    name: 'samgukzi-return',
};

/** 모드 공유를 위한 Discussions 카테고리 슬러그 */
export const MOD_SHARE_CATEGORY = 'mods';

export interface CommunityModEntry {
    readonly id: string;
    readonly title: string;
    readonly url: string;
    readonly author: string;
    readonly description: string;
    readonly category: string;
    readonly updatedAt?: string;
}

export function buildDiscussionsUrl(repo: CommunityRepo = COMMUNITY_REPO): string {
    return `https://github.com/${repo.owner}/${repo.name}/discussions`;
}

export function buildDiscussionsSearchUrl(query: string, repo: CommunityRepo = COMMUNITY_REPO): string {
    const base = buildDiscussionsUrl(repo);
    const q = query.trim();
    return q ? `${base}?discussions_q=${encodeURIComponent(q)}` : base;
}

/** 공유 게시글 본문 템플릿 — 모드 메타와 설치 안내를 담는다. */
export function buildModShareTemplate(meta: ModMeta): string {
    return [
        `## ${meta.name} v${meta.version}`,
        '',
        meta.description || '설명 없음',
        '',
        '- 작성자: ' + (meta.author || '익명'),
        '- 모드 ID: `' + meta.id + '`',
        '- 게임 버전: ' + (meta.gameVersion || 'v1.1.0'),
        '',
        '### 설치 방법',
        '1. 아래에 모드 JSON 파일을 첨부합니다.',
        '2. 삼국지리턴 화면에 JSON 파일을 드래그&드롭합니다.',
        '3. 모드 관리에서 충돌/우선순위를 확인합니다.',
        '',
        '### 피드백',
        '버그/밸런스 의견을 댓글로 남겨 주세요.',
    ].join('\n');
}

/** GitHub Discussions 새 글 작성 URL — 제목/본문/카테고리 프리필 */
export function buildModShareUrl(meta: ModMeta, repo: CommunityRepo = COMMUNITY_REPO): string {
    const base = `${buildDiscussionsUrl(repo)}/new`;
    const params = new URLSearchParams();
    params.set('category', MOD_SHARE_CATEGORY);
    params.set('title', `[모드] ${meta.name} v${meta.version}`);
    params.set('body', buildModShareTemplate(meta));
    return `${base}?${params.toString()}`;
}

/** GitHub GraphQL discussions 응답을 갤러리 항목으로 변환한다. */
export function parseGitHubDiscussionsPayload(payload: unknown): CommunityModEntry[] {
    const nodes = (payload as {
        data?: { repository?: { discussions?: { nodes?: unknown[] } } };
    })?.data?.repository?.discussions?.nodes;
    if (!Array.isArray(nodes)) return [];
    const entries: CommunityModEntry[] = [];
    for (const raw of nodes) {
        if (!raw || typeof raw !== 'object') continue;
        const node = raw as Record<string, unknown>;
        const title = typeof node.title === 'string' ? node.title : '';
        const url = typeof node.url === 'string' ? node.url : '';
        if (!title || !url) continue;
        const authorObj = node.author as Record<string, unknown> | undefined;
        const categoryObj = node.category as Record<string, unknown> | undefined;
        entries.push({
            id: typeof node.id === 'string' ? node.id : url,
            title,
            url,
            author: typeof authorObj?.login === 'string' ? authorObj.login : 'unknown',
            description: typeof node.bodyText === 'string' ? node.bodyText.slice(0, 180) : '',
            category: typeof categoryObj?.name === 'string' ? categoryObj.name : 'General',
            ...(typeof node.updatedAt === 'string' ? { updatedAt: node.updatedAt } : {}),
        });
    }
    return entries;
}

/** 공개 Discussions 목록을 조회한다. 실패/토큰 없음 시 빈 배열(갤러리 링크는 유지). */
export async function fetchCommunityMods(
    fetcher: typeof fetch = fetch,
    repo: CommunityRepo = COMMUNITY_REPO,
): Promise<CommunityModEntry[]> {
    const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){discussions(first:30,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{id title url bodyText updatedAt author{login} category{name}}}}}`;
    try {
        const res = await fetcher('https://api.github.com/graphql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, variables: { owner: repo.owner, name: repo.name } }),
        });
        if (!res.ok) return [];
        return parseGitHubDiscussionsPayload(await res.json());
    } catch {
        return [];
    }
}
