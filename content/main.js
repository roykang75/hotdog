// 진입점: 팝업에서 오는 메시지 처리 + UI 초기화.
// 팝업은 "무엇을 할지"만 보내고, 실제 번역·요약은 FAB을 눌렀을 때와 같은 함수가 수행한다.
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('main')) return;
  H.loaded.add('main');

  const {
    getTranslateSettings, clearMemoryCache,
    state, handleTranslate, removeTranslations, summarizePage, isSummarizing, isSubtitleActive, uiQuery, syncTranslatedState,
    showErrorToast, setFabVisible,
    initFab, initSelectionTranslation, initKeyboardShortcuts,
  } = H.imports;

  // action → 처리 함수. 반환값이 그대로 팝업에 응답으로 간다.
  const handlers = {
    // message.targetLang / message.engine: 팝업에서 방금 고른 값 (없으면 저장된 설정)
    async translate(message) {
      try {
        const result = await handleTranslate(await getTranslateSettings(message));
        return { success: true, count: result.count, cachedCount: result.cachedCount, busy: !!result.busy };
      } catch (err) {
        // 팝업이 닫혀 있어도 실패 원인이 보이도록 페이지에 토스트로 표시
        showErrorToast('번역 실패: ' + (err.message || '알 수 없는 오류'));
        throw err;
      }
    },

    // 읽기 전용: 팝업이 기본 버튼(번역 ↔ 번역 제거)을 이 탭의 실제 상태에 맞추는 데 쓴다.
    // 숨김(Alt+Shift+H)은 번역이 남아 있는 상태이고, YouTube 자막은 플레이어 버튼이 따로 관리한다.
    async getState() {
      syncTranslatedState();
      return {
        success: true,
        isTranslating: state.isTranslating,
        pageTranslated: state.pageTranslated,
        translationHidden: state.translationHidden,
        summarizing: isSummarizing(),
        summaryOpen: !!uiQuery('.hotdog-summary-card'),
        subtitleActive: isSubtitleActive(),
      };
    },

    async remove() {
      removeTranslations();
      return { success: true };
    },

    async summarize(message) {
      try {
        const result = await summarizePage(message);
        return { success: true, cached: !!result.cached, busy: !!result.busy };
      } catch (err) {
        // 요약은 팝업이 닫혀도 계속 진행되므로, 실패도 페이지에서 알 수 있어야 한다
        showErrorToast((err.isConfigError ? '' : '요약 실패: ') + (err.message || '알 수 없는 오류'));
        throw err;
      }
    },

    async clearCache() {
      clearMemoryCache();
      return { success: true };
    },

    async setFabVisible(message) {
      setFabVisible(message.visible);
      return { success: true };
    },
  };

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const handler = handlers[message?.action];
    if (!handler) return;
    handler(message).then(
      sendResponse,
      (err) => sendResponse({ success: false, error: err?.message || '알 수 없는 오류' })
    );
    return true; // 비동기 응답
  });

  function init() {
    initFab();
    initSelectionTranslation();
    initKeyboardShortcuts();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
