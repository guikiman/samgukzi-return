/**
 * 자동 릴리즈 노트 고도화 — 커밋 분류(기능/수정/균형/기타) 테스트
 */

import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    classifyCommit,
    formatCommitSubject,
    classifyCommits,
    formatReleaseNotes,
    getCommitSubjects,
    detectPrevTag,
    main,
} from '../scripts/release_notes.mjs';

describe('릴리즈 노트 커밋 분류', () => {
    it('conventional prefix 로 기능/수정/균형/기타를 분류한다', () => {
        expect(classifyCommit('feat: 리플레이 자동 카메라 추가')).toBe('features');
        expect(classifyCommit('fix: 세이브 슬롯 표시 오류 수정')).toBe('fixes');
        expect(classifyCommit('balance: 병종 상성 수치 조정')).toBe('balance');
        expect(classifyCommit('docs: 로드맵 갱신')).toBe('other');
        expect(classifyCommit('chore(ci): 워크플로 정리')).toBe('other');
        expect(classifyCommit('test: 회귀 테스트 추가')).toBe('other');
    });

    it('밸런스 키워드가 있으면 feat/fix 보다 균형을 우선한다', () => {
        expect(classifyCommit('feat: 방랑군 재기 난이도 비용 차등')).toBe('balance');
        expect(classifyCommit('fix(balance): 상성 표 불일치 보정')).toBe('balance');
        expect(classifyCommit('feat: 리플레이 소셜 카드')).toBe('features');
    });

    it('prefix 가 없는 커밋은 키워드 휴리스틱으로 분류한다', () => {
        expect(classifyCommit('전투 밸런스 조정')).toBe('balance');
        expect(classifyCommit('세이브 버그 수정')).toBe('fixes');
        expect(classifyCommit('모드 갤러리 신규 구현')).toBe('features');
        expect(classifyCommit('잡다한 정리')).toBe('other');
        expect(classifyCommit('')).toBe('other');
    });

    it('표시 제목에서 conventional prefix 를 제거한다', () => {
        expect(formatCommitSubject('feat: 리플레이 자동 카메라')).toBe('리플레이 자동 카메라');
        expect(formatCommitSubject('fix(core)!: 크래시 수정')).toBe('크래시 수정');
        expect(formatCommitSubject('접두어 없는 제목')).toBe('접두어 없는 제목');
        expect(formatCommitSubject('fix:')).toBe('fix:');
    });

    it('중복 제목을 제거하고 카테고리별로 묶는다', () => {
        const grouped = classifyCommits([
            'feat: A 기능',
            'fix: B 버그 수정',
            'feat: A 기능',
            'balance: C 밸런스 조정',
            'docs: D 문서',
            '',
        ]);
        expect(grouped.features).toEqual(['A 기능']);
        expect(grouped.fixes).toEqual(['B 버그 수정']);
        expect(grouped.balance).toEqual(['C 밸런스 조정']);
        expect(grouped.other).toEqual(['D 문서']);
    });

    it('마크다운은 비어 있지 않은 섹션만 출력하고 웹 버전 안내를 붙인다', () => {
        const grouped = classifyCommits([
            'feat: 리플레이 카메라',
            'fix: 저장 오류 수정',
            'balance: 난이도 곡선 조정',
        ]);
        const md = formatReleaseNotes(grouped, { prevTag: 'v1.0.0', headTag: 'v1.1.0' });
        expect(md).toContain('## 변경사항');
        expect(md).toContain('**v1.0.0 → v1.1.0**');
        expect(md).toContain('### ✨ 기능');
        expect(md).toContain('### 🐛 수정');
        expect(md).toContain('### ⚖️ 균형');
        expect(md).not.toContain('### 🔧 기타');
        expect(md).toContain('- 리플레이 카메라');
        expect(md).toContain('- 난이도 곡선 조정');
        expect(md).toContain('### 웹 버전');
        expect(md.indexOf('### ✨ 기능')).toBeLessThan(md.indexOf('### 🐛 수정'));
        expect(md.indexOf('### 🐛 수정')).toBeLessThan(md.indexOf('### ⚖️ 균형'));
    });

    it('커밋이 없으면 최초 정식 릴리즈로 표시한다', () => {
        const md = formatReleaseNotes({ features: [], fixes: [], balance: [], other: [] }, { totalCommits: 0 });
        expect(md).toContain('- 최초 정식 릴리즈');
        expect(md).not.toContain('### ✨ 기능');
        expect(md).toContain('### 웹 버전');
    });

    it('이전 태그가 없으면 git log 를 조회하지 않고 빈 목록을 반환한다', () => {
        expect(getCommitSubjects({ prevTag: '' })).toEqual([]);
        expect(getCommitSubjects({})).toEqual([]);
    });

    it('detectPrevTag 는 실패해도 빈 문자열로 안전하게 폴백한다', () => {
        const prev = detectPrevTag({ cwd: join(tmpdir(), '__not_a_git_repo_e43__') });
        expect(prev).toBe('');
    });

    it('CLI main() 은 파일 출력 시 릴리즈 노트를 쓰고 내용을 반환한다', () => {
        const dir = mkdtempSync(join(tmpdir(), 'e43_release_notes_'));
        try {
            const outPath = join(dir, 'notes.md');
            const notes = main(['--prev', '', '--head', '', '--output', outPath], dir);
            expect(notes).toContain('최초 정식 릴리즈');
            expect(readFileSync(outPath, 'utf8')).toBe(notes);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
