/**
 * [309][520] 커뮤니티 모드 갤러리 — GitHub Discussions 공유 URL/파서/UI 테스트
 */

import { describe, it, expect } from 'vitest';
import {
    COMMUNITY_REPO,
    buildDiscussionsUrl,
    buildDiscussionsSearchUrl,
    buildModShareTemplate,
    buildModShareUrl,
    parseGitHubDiscussionsPayload,
    fetchCommunityMods,
    type CommunityModEntry,
} from '../src/core/community_mod_gallery.js';
import { renderCommunityGalleryHtml } from '../src/ui/mod_manager_panel.js';
import type { ModMeta } from '../src/core/runtime_mod_loader.js';

const meta: ModMeta = {
    id: 'mod_gallery', name: '갤러리 모드', version: '1.2.0', author: '홍길동',
    description: '새 시나리오를 추가합니다', createdAt: '2026-12-27',
};

describe('[309][520] 커뮤니티 모드 갤러리', () => {
    it('저장소 Discussions 및 검색 URL을 만든다', () => {
        expect(buildDiscussionsUrl()).toBe(`https://github.com/${COMMUNITY_REPO.owner}/${COMMUNITY_REPO.name}/discussions`);
        expect(buildDiscussionsSearchUrl('')).toBe(buildDiscussionsUrl());
        const search = buildDiscussionsSearchUrl('시나리오 모드');
        expect(search).toContain('discussions_q=');
        expect(search).toContain(encodeURIComponent('시나리오 모드'));
    });

    it('공유 템플릿과 새 글 작성 URL을 만든다', () => {
        const template = buildModShareTemplate(meta);
        expect(template).toContain('갤러리 모드 v1.2.0');
        expect(template).toContain('홍길동');
        expect(template).toContain('`mod_gallery`');
        expect(template).toContain('드래그&드롭');
        const url = buildModShareUrl(meta);
        expect(url).toContain('/discussions/new?');
        const params = new URL(url).searchParams;
        expect(params.get('category')).toBe('mods');
        expect(params.get('title')).toBe('[모드] 갤러리 모드 v1.2.0');
        expect(params.get('body')).toContain('새 시나리오를 추가합니다');
    });

    it('GitHub GraphQL discussions 응답을 파싱한다', () => {
        const entries = parseGitHubDiscussionsPayload({
            data: {
                repository: {
                    discussions: {
                        nodes: [
                            {
                                id: 'D_1', title: '[모드] 삼국 통일', url: 'https://github.com/guikiman/samgukzi-return/discussions/1',
                                bodyText: '새 모드입니다', updatedAt: '2026-12-27T00:00:00Z',
                                author: { login: 'tester' }, category: { name: 'Mods' },
                            },
                            { id: 'bad', title: '', url: '' },
                            null,
                        ],
                    },
                },
            },
        });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
            id: 'D_1', title: '[모드] 삼국 통일', author: 'tester', category: 'Mods', description: '새 모드입니다',
        });
        expect(parseGitHubDiscussionsPayload(null)).toEqual([]);
        expect(parseGitHubDiscussionsPayload({ data: {} })).toEqual([]);
    });

    it('fetchCommunityMods는 요청 실패/예외 시 빈 배열을 반환한다', async () => {
        const ok = await fetchCommunityMods((async () => ({
            ok: true,
            json: async () => ({ data: { repository: { discussions: { nodes: [
                { id: 'D', title: 'T', url: 'https://example.test/d/1', author: { login: 'u' }, category: { name: 'Mods' } },
            ] } } } }),
        })) as unknown as typeof fetch);
        expect(ok.map(e => e.title)).toEqual(['T']);

        const fail = await fetchCommunityMods((async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch);
        expect(fail).toEqual([]);
        const throws = await fetchCommunityMods((async () => { throw new Error('offline'); }) as unknown as typeof fetch);
        expect(throws).toEqual([]);
    });
});

describe('[309][520] 커뮤니티 갤러리 UI', () => {
    const galleryUrl = 'https://github.com/guikiman/samgukzi-return/discussions';

    it('비어 있어도 공유 페이지 링크와 안내를 표시한다', () => {
        const html = renderCommunityGalleryHtml([], galleryUrl);
        expect(html).toContain('커뮤니티 모드 갤러리');
        expect(html).toContain('GitHub Discussions 열기');
        expect(html).toContain(galleryUrl);
        expect(html).toContain('아직 불러온 공유 모드가 없습니다');
        expect(html).not.toContain('mod-gallery-card');
    });

    it('공유 모드 카드를 렌더링하고 사용자 입력을 이스케이프한다', () => {
        const entries: CommunityModEntry[] = [{
            id: 'D_1',
            title: '<script>alert(1)</script>',
            url: 'https://github.com/guikiman/samgukzi-return/discussions/1',
            author: '<b>author</b>',
            description: '<img src=x onerror=1>',
            category: 'Mods',
        }];
        const html = renderCommunityGalleryHtml(entries, galleryUrl);
        expect(html).toContain('mod-gallery-card');
        expect(html).not.toContain('<script>');
        expect(html).not.toContain('<img src=x');
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).toContain('rel="noopener"');
    });
});
