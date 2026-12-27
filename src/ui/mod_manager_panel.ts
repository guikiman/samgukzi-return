/**
 * [309] 모드 관리 패널 — 마운트된 모드 목록/제거 UI 렌더러
 *
 * DOM 을 직접 만지지 않고 HTML 문자열만 만든다(테스트 용이).
 * main.ts 의 화면 설정 패널(設定) 안에 붙이고, 제거 버튼 클릭은 main.ts 가
 * RuntimeModLoader.unloadMod() 와 연결한다.
 */

import type { ModMeta } from '../core/runtime_mod_loader.js';

/** 모드 메타/이름은 사용자 JSON 입력이므로 HTML 로 넣기 전에 반드시 이스케이프한다. */
export function escapeModHtml(value: string): string {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** 마운트된 모드 목록 HTML. 비어 있으면 드래그&드롭 안내를 보여준다. */
export function renderModManagerHtml(mods: readonly ModMeta[]): string {
    const header =
        `<div class="cdp-section-title mod-manager-title">MOD — 모드 관리 <span class="mod-count">${mods.length}</span></div>`;
    if (mods.length === 0) {
        return header +
            '<div class="mod-empty ss-hint">마운트된 모드가 없습니다 — JSON 모드 파일을 화면에 끌어다 놓으세요</div>';
    }
    const rows = mods.map((meta) => {
        const name = escapeModHtml(meta.name || meta.id);
        const version = escapeModHtml(meta.version || '0.0.0');
        const author = meta.author ? ` · ${escapeModHtml(meta.author)}` : '';
        const id = escapeModHtml(meta.id);
        const description = meta.description
            ? `<div class="mod-desc">${escapeModHtml(meta.description)}</div>`
            : '';
        return `<div class="mod-item" data-mod-id="${id}">
            <div class="mod-info">
                <div class="mod-name-row"><strong class="mod-name">${name}</strong><span class="mod-version">v${version}</span></div>
                <div class="mod-meta">id: ${id}${author}</div>
                ${description}
            </div>
            <button type="button" class="mod-remove-btn" data-mod-id="${id}" aria-label="${name} 모드 제거" title="모드 제거">제거</button>
        </div>`;
    }).join('');
    return header + `<div class="mod-list">${rows}</div>`;
}
