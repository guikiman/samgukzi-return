/**
 * [309] 모드 관리 패널 — 마운트된 모드 목록/제거/우선순위/커뮤니티 UI 렌더러
 *
 * DOM 을 직접 만지지 않고 HTML 문자열만 만든다(테스트 용이).
 * main.ts 의 화면 설정 패널(設定) 안에 붙이고, 제거/우선순위 버튼 클릭은
 * main.ts 가 RuntimeModLoader.unloadMod()/moveModPriority()와 연결한다.
 */

import type { ModConflict, ModMeta } from '../core/runtime_mod_loader.js';
import { buildModShareUrl, type CommunityModEntry } from '../core/community_mod_gallery.js';

/** 모드 메타/이름은 사용자 JSON 입력이므로 HTML 로 넣기 전에 반드시 이스케이프한다. */
export function escapeModHtml(value: string): string {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** [301] 중복 ID 충돌 목록 — 현재 우선순위(승자)를 함께 보여준다. */
export function renderModConflictsHtml(conflicts: readonly ModConflict[]): string {
    if (conflicts.length === 0) return '';
    const rows = conflicts.map((c) => {
        const kindLabel = c.kind === 'officer' ? '무장' : c.kind === 'faction' ? '세력' : '도시';
        const chain = c.modIds.map(escapeModHtml).join(' → ');
        return `<li class="mod-conflict-item" data-conflict-kind="${c.kind}" data-conflict-id="${escapeModHtml(c.id)}">
            <span class="mod-conflict-target">${kindLabel} <code>${escapeModHtml(c.id)}</code></span>
            <span class="mod-conflict-order">${chain}</span>
            <span class="mod-conflict-winner">우선: ${escapeModHtml(c.winnerId)}</span>
        </li>`;
    }).join('');
    return `<div class="mod-conflicts" role="region" aria-label="모드 충돌 목록">
        <div class="mod-conflicts-title">중복 ID 충돌 <span class="mod-conflict-count">${conflicts.length}</span></div>
        <p class="mod-conflicts-hint">뒤에 로드된 모드가 우선합니다. ▲/▼ 로 순서를 바꾸면 충돌이 즉시 재적용됩니다.</p>
        <ul class="mod-conflict-list">${rows}</ul>
    </div>`;
}

/** 마운트된 모드 목록 HTML. 비어 있으면 드래그&드롭 안내를 보여준다. */
/** [309] 모드 창작 워크숍 — JSON 직접 편집·검증·로드 UI */
export function renderModWorkshopHtml(): string {
    return `<div class="mod-workshop" id="mod-workshop-section">
        <div class="cdp-section-title mod-workshop-title">MOD 워크숍 — JSON 편집·검증·로드</div>
        <p class="mod-workshop-hint ss-hint">모드 JSON 을 아래에 붙여넣고 검증 후 로드하세요. 드래그&드롭과 동일한 검증 파이프라인을 사용합니다.</p>
        <textarea id="mod-workshop-textarea" class="mod-workshop-textarea" rows="8" placeholder='{ "meta": { "id": "my_mod", "name": "...", "version": "1.0.0" }, "officers": [], "factions": [], "cities": [], "scenarios": [] }'></textarea>
        <div class="mod-workshop-actions">
            <button type="button" class="mod-validate-btn" id="mod-validate-btn">검증</button>
            <button type="button" class="mod-load-btn" id="mod-load-btn">로드</button>
            <button type="button" class="mod-clear-btn" id="mod-clear-btn">지우기</button>
        </div>
        <div id="mod-workshop-result" class="mod-workshop-result ss-hint" aria-live="polite"></div>
    </div>`;
}

export function renderModManagerHtml(
    mods: readonly ModMeta[],
    conflicts: readonly ModConflict[] = [],
): string {
    const header =
        `<div class="cdp-section-title mod-manager-title">MOD — 모드 관리 <span class="mod-count">${mods.length}</span></div>`;
    if (mods.length === 0) {
        return header +
            '<div class="mod-empty ss-hint">마운트된 모드가 없습니다 — JSON 모드 파일을 화면에 끌어다 놓으세요</div>';
    }
    const rows = mods.map((meta, index) => {
        const name = escapeModHtml(meta.name || meta.id);
        const version = escapeModHtml(meta.version || '0.0.0');
        const author = meta.author ? ` · ${escapeModHtml(meta.author)}` : '';
        const id = escapeModHtml(meta.id);
        const description = meta.description
            ? `<div class="mod-desc">${escapeModHtml(meta.description)}</div>`
            : '';
        const priorityButtons = mods.length > 1
            ? `<button type="button" class="mod-priority-down" data-mod-id="${id}" ${index === 0 ? 'disabled' : ''} aria-label="${name} 우선순위 낮춤" title="우선순위 낮춤 (먼저 적용)">▼</button>
               <button type="button" class="mod-priority-up" data-mod-id="${id}" ${index === mods.length - 1 ? 'disabled' : ''} aria-label="${name} 우선순위 높임" title="우선순위 높임 (나중에 적용)">▲</button>`
            : '';
        const shareUrl = escapeModHtml(buildModShareUrl(meta));
        return `<div class="mod-item" data-mod-id="${id}" data-priority="${index}">
            <div class="mod-info">
                <div class="mod-name-row"><strong class="mod-name">${name}</strong><span class="mod-version">v${version}</span><span class="mod-priority-index">#${index + 1}</span></div>
                <div class="mod-meta">id: ${id}${author}</div>
                ${description}
            </div>
            <div class="mod-actions">
                ${priorityButtons}
                <a class="mod-share-link" href="${shareUrl}" target="_blank" rel="noopener" title="GitHub Discussions에 공유">공유</a>
                <button type="button" class="mod-remove-btn" data-mod-id="${id}" aria-label="${name} 모드 제거" title="모드 제거">제거</button>
            </div>
        </div>`;
    }).join('');
    return header + `<div class="mod-list">${rows}</div>` + renderModConflictsHtml(conflicts);
}

/** [309][520] 커뮤니티 모드 갤러리 섹션 — GitHub Discussions 공유 페이지 링크/목록 */
export function renderCommunityGalleryHtml(
    entries: readonly CommunityModEntry[],
    galleryUrl: string,
): string {
    const safeUrl = escapeModHtml(galleryUrl);
    const list = entries.length === 0
        ? '<div class="mod-gallery-empty ss-hint">아직 불러온 공유 모드가 없습니다 — GitHub Discussions에서 모드를 둘러보거나 첫 모드를 공유해 보세요.</div>'
        : `<div class="mod-gallery-list">${entries.map((entry) => `<a class="mod-gallery-card" href="${escapeModHtml(entry.url)}" target="_blank" rel="noopener">
                <span class="mod-gallery-title">${escapeModHtml(entry.title)}</span>
                <span class="mod-gallery-meta">${escapeModHtml(entry.author)} · ${escapeModHtml(entry.category)}</span>
                <span class="mod-gallery-desc">${escapeModHtml(entry.description)}</span>
            </a>`).join('')}</div>`;
    return `<div class="mod-gallery" id="mod-gallery-section">
        <div class="cdp-section-title mod-gallery-title">커뮤니티 모드 갤러리 <span class="mod-gallery-count">${entries.length}</span></div>
        <p class="mod-gallery-hint">GitHub Discussions에서 모드를 공유하고 다른 유저의 모드를 받아보세요.</p>
        <div class="mod-gallery-actions">
            <a class="mod-gallery-open" href="${safeUrl}" target="_blank" rel="noopener">GitHub Discussions 열기</a>
        </div>
        ${list}
    </div>`;
}
