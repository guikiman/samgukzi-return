/**
 * [191-200] 턴 종료 수치 팝업 UI — DOM 계층
 * 순수 데이터(turn_end_popups)를 팝업 요소 HTML로 변환한다.
 */

import type { TurnEndPopup } from '../core/turn_end_popups.js';

export function escapePopupHtml(value: string): string {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function renderTurnEndPopupsHtml(popups: readonly TurnEndPopup[], limit = 12): string {
    return popups.slice(0, limit).map((popup, i) => {
        const side = popup.isFriendly ? 'friendly' : 'enemy';
        const left = 18 + ((i * 23) % 62);
        const top = 24 + ((i * 17) % 48);
        const delay = (i * 80);
        return `<div class="turn-popup turn-popup--${popup.kind} turn-popup--${side}" data-popup-id="${escapePopupHtml(popup.id)}" role="status" style="left:${left}%;top:${top}%;animation-delay:${delay}ms">
            <span class="turn-popup-unit">${escapePopupHtml(popup.officerName)}</span>
            <span class="turn-popup-value">${escapePopupHtml(popup.label)}</span>
        </div>`;
    }).join('');
}
