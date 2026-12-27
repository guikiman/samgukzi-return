/**
 * [309] 모드 관리 패널 렌더러 + main.ts 템플릿 리터럴 회귀 가드
 *
 * - 목록/빈 상태/제거 버튼/HTML 이스케이프 검증
 * - main.ts 의 깨진 모드 토스트 템플릿(`$result.meta.name}`) 재발 방지
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderModManagerHtml, escapeModHtml, renderModWorkshopHtml } from '../src/ui/mod_manager_panel.js';
import type { ModMeta } from '../src/core/runtime_mod_loader.js';

const meta = (overrides: Partial<ModMeta> = {}): ModMeta => ({
    id: 'mod_test',
    name: '테스트 모드',
    version: '1.2.3',
    author: '작성자',
    description: '설명',
    createdAt: '2026-12-27',
    ...overrides,
});

describe('renderModManagerHtml [309]', () => {
    it('마운트된 모드가 없으면 개수 0 과 드래그&드롭 안내를 보여준다', () => {
        const html = renderModManagerHtml([]);
        expect(html).toContain('MOD — 모드 관리');
        expect(html).toMatch(/mod-count">0</);
        expect(html).toContain('마운트된 모드가 없습니다');
        expect(html).not.toContain('mod-remove-btn');
    });

    it('각 모드의 이름·버전·id·작성자·설명과 제거 버튼을 렌더링한다', () => {
        const html = renderModManagerHtml([meta(), meta({ id: 'mod_two', name: '둘째', version: '0.1.0', author: '', description: '' })]);
        expect(html).toMatch(/mod-count">2</);
        expect(html).toContain('테스트 모드');
        expect(html).toContain('v1.2.3');
        expect(html).toContain('id: mod_test');
        expect(html).toContain('작성자');
        expect(html).toContain('설명');
        expect(html).toContain('data-mod-id="mod_test"');
        expect(html).toContain('class="mod-remove-btn"');
        expect(html).toContain('aria-label="테스트 모드 모드 제거"');
        expect(html).toContain('data-mod-id="mod_two"');
    });

    it('사용자 입력(모드 이름/설명 등)의 HTML 을 이스케이프한다', () => {
        const evil = meta({
            id: 'evil"<x>',
            name: '<img src=x onerror=alert(1)>',
            author: '<b>a</b>',
            description: '<script>boom()</script>',
        });
        const html = renderModManagerHtml([evil]);
        expect(html).not.toContain('<img src=x');
        expect(html).not.toContain('<script>boom()');
        expect(html).not.toContain('<b>a</b>');
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(html).toContain('&lt;script&gt;boom()&lt;/script&gt;');
        expect(escapeModHtml(`"'&<>`)).toBe('&quot;&#39;&amp;&lt;&gt;');
    });
});

describe('main.ts 모드 템플릿 리터럴 회귀 가드 [309]', () => {
    const mainSrc = readFileSync(join(process.cwd(), 'src', 'main.ts'), 'utf8');

    it('깨진 보간(`$result....}`)이 남아 있지 않다', () => {
        expect(mainSrc).not.toMatch(/\$result\./);
    });

    it('모드 마운트 성공/실패 결과를 정상 보간한다', () => {
        expect(mainSrc).toContain('${result.meta.name} v${result.meta.version}');
        expect(mainSrc).toContain("${result.errors[0] ?? '알 수 없는 오류'}");
        expect(mainSrc).toContain('${result.errors.join(\' / \')}');
    });
});

describe('renderModWorkshopHtml [309]', () => {
    it('편집 textarea 와 검증/로드/지우기 버튼, 결과 영역을 렌더링한다', () => {
        const html = renderModWorkshopHtml();
        expect(html).toContain('mod-workshop-section');
        expect(html).toContain('mod-workshop-textarea');
        expect(html).toContain('mod-validate-btn');
        expect(html).toContain('mod-load-btn');
        expect(html).toContain('mod-clear-btn');
        expect(html).toContain('mod-workshop-result');
    });
});

describe('main.ts 모드 워크숍 배선 회귀 가드 [309]', () => {
    const mainSrc = readFileSync(join(process.cwd(), 'src', 'main.ts'), 'utf8');
    it('워크숍 렌더/바인딩이 연결되어 있다', () => {
        expect(mainSrc).toContain('renderModWorkshopHtml(');
        expect(mainSrc).toContain('bindModWorkshop();');
        expect(mainSrc).toContain('modLoader.loadModFromFile(raw)');
    });
});

describe('main.ts 모드 패널 회귀 가드 [309]', () => {
    const mainSrc = readFileSync(join(process.cwd(), 'src', 'main.ts'), 'utf8');

    it('화면 설정 패널이 모드 관리 섹션과 언로드 버튼을 연결한다', () => {
        expect(mainSrc).toContain("id=\"mod-manager-section\"");
        expect(mainSrc).toContain('renderModManagerHtml(');
        expect(mainSrc).toContain('modLoader.unloadMod(');
    });
});
