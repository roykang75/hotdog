// 확장 UI(FAB·요약 카드·선택 번역 툴팁·에러 토스트)를 담는 Shadow DOM 루트.
// 페이지 CSS와 서로 영향을 주지 않도록 확장 UI는 모두 이 안에 넣는다.
// (번역문·자막 오버레이·YouTube 버튼은 페이지 레이아웃을 따라야 하므로 페이지 DOM에 둔다)
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('ui')) return;
  H.loaded.add('ui');

  let host = null;
  let layer = null;

  const STALE_UI_SELECTOR = [
    '#hotdog-ui-root',
    '.hotdog-fab-container', '.hotdog-summary-card', '.hotdog-selection-tooltip',
    '.hotdog-error-toast', '.hotdog-copy-tooltip',
  ].join(',');

  // UI를 붙일 컨테이너를 돌려준다 (없으면 만든다)
  function ensureUiRoot() {
    if (!host) {
      // 확장이 갱신·재로드되면 이전 content script는 연결이 끊긴 채 UI만 남긴다.
      // 그대로 두면 FAB이 두 개 겹치므로 새로 만들기 전에 치운다.
      // (#hotdog-ui-root: 현재 구조 / 나머지: body에 직접 붙이던 1.0.3 이하)
      document.querySelectorAll(STALE_UI_SELECTOR).forEach((el) => el.remove());

      host = document.createElement('div');
      host.id = 'hotdog-ui-root';
      // agent 자동화(browser-relay)가 확장 UI를 페이지 콘텐츠로 오해해 오클릭하지 않도록 하는 협약
      host.setAttribute('data-agent-ignore', 'true');
      // 호스트 자체는 페이지 CSS의 대상이 될 수 있으므로 인라인으로 초기화
      host.style.cssText = 'all: initial !important;';

      const root = host.attachShadow({ mode: 'open' });
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(H.UI_CSS);
        root.adoptedStyleSheets = [sheet];
      } catch {
        const style = document.createElement('style');
        style.textContent = H.UI_CSS;
        root.appendChild(style);
      }

      layer = document.createElement('div');
      layer.className = 'hotdog-ui';
      root.appendChild(layer);
    }
    // SPA가 body를 통째로 갈아치워도 남도록 <html> 바로 아래에 붙이고, 떨어져 나갔으면 다시 붙인다
    if (!host.isConnected) document.documentElement.appendChild(host);
    return layer;
  }

  function uiQuery(selector) {
    return layer ? layer.querySelector(selector) : null;
  }

  // 이벤트가 확장 UI 안에서 발생했는지 (Shadow DOM 밖에서는 target이 호스트로 바뀌어 보인다)
  function isInsideUi(event) {
    return !!host && event.composedPath().includes(host);
  }

  function hideErrorToast() {
    uiQuery('.hotdog-error-toast')?.remove();
  }

  let errorToastTimer = null;
  function showErrorToast(message) {
    hideErrorToast();
    if (errorToastTimer) clearTimeout(errorToastTimer);

    const toast = document.createElement('div');
    toast.className = 'hotdog-error-toast';
    // 호스트 페이지 테마/CSS에 영향받지 않도록 인라인으로 스타일 격리
    toast.style.cssText = [
      'all: revert',
      'position: fixed',
      'left: 50%',
      'bottom: 24px',
      'transform: translateX(-50%)',
      'z-index: 2147483647',
      'max-width: 360px',
      'box-sizing: border-box',
      'padding: 12px 16px',
      'background: #1f2328',
      'color: #ffd7d5',
      'font: 500 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      'border: 1px solid #f85149',
      'border-radius: 10px',
      'box-shadow: 0 6px 24px rgba(0,0,0,0.35)',
      'cursor: pointer',
      'white-space: pre-wrap',
      'word-break: break-word',
    ].join(';');
    toast.textContent = message;
    toast.addEventListener('click', () => toast.remove());
    ensureUiRoot().appendChild(toast);

    errorToastTimer = setTimeout(() => toast.remove(), 8000);
  }

  Object.assign(H, {
    ensureUiRoot, uiQuery, isInsideUi, showErrorToast, hideErrorToast,
  });
})();
