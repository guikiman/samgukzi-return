#!/usr/bin/env node
/**
 * 자동 릴리즈 노트 생성기 [릴리즈 노트 고도화]
 *
 * 이전 태그..현재 태그 커밋을 기능/수정/균형/기타로 분류해 마크다운을 만든다.
 *
 * 사용법:
 *   node scripts/release_notes.mjs [--prev v1.0.0] [--head v1.1.0] [--output release_notes.md]
 *
 * --prev 가 비어 있으면 "최초 정식 릴리즈" 로 표시한다.
 * 분류 함수는 테스트에서 직접 import 할 수 있게 export 한다.
 */

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const CATEGORIES = Object.freeze({
    features: { key: 'features', heading: '### ✨ 기능' },
    fixes: { key: 'fixes', heading: '### 🐛 수정' },
    balance: { key: 'balance', heading: '### ⚖️ 균형' },
    other: { key: 'other', heading: '### 🔧 기타' },
});

const BALANCE_PATTERN = /(밸런스|균형|난이도|상성|비용|balance|difficulty|matchup)/i;
const FIX_PATTERN = /(수정|버그|오류|수정|fix|bug|hotfix|patch)/i;
const FEATURE_PATTERN = /(추가|구현|신규|기능|개편|도입|feat|add|new|implement)/i;

/** conventional commit 접두어와 본문 분리 */
export function splitCommitSubject(subject) {
    const text = String(subject ?? '').trim();
    const match = text.match(/^([a-zA-Z]+)(?:\([^)]*\))?(!)?:\s*(.*)$/);
    if (!match) return { type: '', scopeText: text, body: text };
    return { type: match[1].toLowerCase(), scopeText: text, body: match[3].trim() };
}

/**
 * 커밋 제목을 기능/수정/균형/기타로 분류한다.
 * - conventional prefix(feat/fix/balance/docs/...)를 우선하되
 *   밸런스 키워드가 있으면 균형으로 분류한다(feat/fix 포함).
 * @param {string} subject
 * @returns {'features' | 'fixes' | 'balance' | 'other'}
 */
export function classifyCommit(subject) {
    const { type, body } = splitCommitSubject(subject);
    if (type === 'balance' || type === 'rebalance') return 'balance';
    if (BALANCE_PATTERN.test(body)) return 'balance';
    if (type === 'feat' || type === 'feature') return 'features';
    if (type === 'fix' || type === 'hotfix' || type === 'bugfix') return 'fixes';
    if (['docs', 'chore', 'test', 'tests', 'refactor', 'ci', 'build', 'style', 'release', 'perf'].includes(type)) {
        return 'other';
    }
    if (FIX_PATTERN.test(body)) return 'fixes';
    if (FEATURE_PATTERN.test(body)) return 'features';
    return 'other';
}

/** 표시용 제목 — conventional prefix 제거, 비어 있으면 원문 유지 */
export function formatCommitSubject(subject) {
    const { type, body, scopeText } = splitCommitSubject(subject);
    if (!type) return scopeText;
    return body || scopeText;
}

/**
 * git log 출력(줄 단위)을 카테고리별로 분류한다.
 * @param {string[]} subjects
 */
export function classifyCommits(subjects) {
    const grouped = { features: [], fixes: [], balance: [], other: [] };
    const seen = new Set();
    for (const raw of subjects) {
        const subject = String(raw ?? '').trim();
        if (!subject) continue;
        // 동일 제목 중복 커밋(체리픽/머지) 방지
        if (seen.has(subject)) continue;
        seen.add(subject);
        const category = classifyCommit(subject);
        grouped[category].push(formatCommitSubject(subject));
    }
    return grouped;
}

/**
 * 분류 결과를 마크다운 본문으로 조립한다.
 * @param {ReturnType<typeof classifyCommits>} grouped
 * @param {{ prevTag?: string | null, headTag?: string | null, totalCommits?: number }} [meta]
 */
export function formatReleaseNotes(grouped, meta = {}) {
    const lines = ['## 변경사항', ''];
    if (meta.prevTag && meta.headTag) {
        lines.push(`**${meta.prevTag} → ${meta.headTag}**`, '');
    }
    const total = meta.totalCommits ??
        (grouped.features.length + grouped.fixes.length + grouped.balance.length + grouped.other.length);
    if (total === 0) {
        lines.push('- 최초 정식 릴리즈');
    } else {
        for (const category of Object.values(CATEGORIES)) {
            const entries = grouped[category.key] ?? [];
            if (entries.length === 0) continue;
            lines.push(category.heading);
            for (const entry of entries) lines.push(`- ${entry}`);
            lines.push('');
        }
        // 마지막 빈 줄 정리 후 웹 버전 섹션과 구분
        if (lines[lines.length - 1] === '') lines.pop();
    }
    lines.push('');
    lines.push('### 웹 버전');
    lines.push('https://guikiman.github.io/samgukzi-return/ — PWA 오프라인 플레이 지원');
    lines.push('');
    return lines.join('\n');
}

/** git log 에서 커밋 제목 목록을 읽는다 (prevTag 없으면 빈 배열) */
export function getCommitSubjects({ prevTag, headTag, cwd = process.cwd() } = {}) {
    if (!prevTag) return [];
    const range = headTag ? `${prevTag}..${headTag}` : `${prevTag}..HEAD`;
    try {
        const out = execFileSync('git', ['log', '--format=%s', range], {
            cwd,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        return out.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    } catch {
        return [];
    }
}

/** 이전 릴리즈 태그를 자동 추정 — 최신 v 태그가 현재 태그면 그 다음, 아니면 최신 */
export function detectPrevTag({ headTag, cwd = process.cwd() } = {}) {
    try {
        const tags = execFileSync('git', ['tag', '--sort=-creatordate'], {
            cwd,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        })
            .split(/\r?\n/)
            .map(t => t.trim())
            .filter(t => t.startsWith('v'));
        const filtered = headTag ? tags.filter(t => t !== headTag) : tags;
        return filtered[0] ?? '';
    } catch {
        return '';
    }
}

function parseArgs(argv) {
    const args = { prev: undefined, head: '', output: '' };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--prev') args.prev = argv[++i] ?? '';
        else if (arg === '--head') args.head = argv[++i] ?? '';
        else if (arg === '--output' || arg === '-o') args.output = argv[++i] ?? '';
        else if (arg === '--help' || arg === '-h') {
            args.help = true;
        }
    }
    return args;
}

export function main(argv = process.argv.slice(2), cwd = process.cwd()) {
    const args = parseArgs(argv);
    if (args.help) {
        console.log('usage: node scripts/release_notes.mjs [--prev TAG] [--head TAG] [--output FILE]');
        return '';
    }
    const headTag = args.head || process.env.GITHUB_REF_NAME || '';
    const prevTag = args.prev !== undefined ? args.prev : detectPrevTag({ headTag, cwd });
    const subjects = getCommitSubjects({
        prevTag: prevTag && prevTag !== headTag ? prevTag : '',
        headTag: headTag || 'HEAD',
        cwd,
    });
    const grouped = classifyCommits(subjects);
    const notes = formatReleaseNotes(grouped, {
        prevTag: prevTag && prevTag !== headTag ? prevTag : null,
        headTag: headTag && prevTag && prevTag !== headTag ? headTag : null,
        totalCommits: subjects.length,
    });
    if (args.output) {
        writeFileSync(resolve(cwd, args.output), notes, 'utf8');
    } else {
        process.stdout.write(notes);
    }
    return notes;
}

const isEntry = process.argv[1] &&
    resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) {
    main();
}
