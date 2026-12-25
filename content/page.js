// 페이지 번역 실행·제거 (원문 아래에 번역문 삽입)
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('page')) return;
  H.loaded.add('page');

  const {
    state, stateChanged,
    transCache, loadCache, saveCache, cacheKey, cacheGet,
    translateTextGoogle, translateTextWithAI,
    getTranslatableElements, getSameOriginFrameDocs, refitFrames,
    showErrorToast, hideErrorToast,
  } = H.imports;

  const BATCH_SIZE = 20;

  function addLoading(el) {
    // el이 iframe 문서 소속일 수 있으므로 소유 문서로 노드를 만든다
    const doc = el.ownerDocument;
    const loader = doc.createElement('span');
    loader.className = 'hotdog-loading';
    const shine = doc.createElement('span');
    shine.className = 'hotdog-loading-shine';
    loader.appendChild(shine);
    el.appendChild(loader);
    return loader;
  }

  function replaceWithTranslation(loader, el, translated, originalText) {
    if (!translated || translated.toLowerCase() === originalText.toLowerCase()) {
      loader.remove();
      return false;
    }
    const translationEl = el.ownerDocument.createElement('span');
    translationEl.className = 'hotdog-translation';
    translationEl.textContent = translated;
    // 줄바꿈이 금지된 한 줄짜리 영역에서는 번역문이 옆 요소 위로 넘쳐 겹친다 — 번역문만 줄바꿈을 허용한다.
    // (pre-wrap 등 줄바꿈을 살리는 영역은 건드리지 않는다)
    const view = el.ownerDocument.defaultView || window;
    if (view.getComputedStyle(el).whiteSpace === 'nowrap') translationEl.style.whiteSpace = 'normal';
    loader.remove();
    if (el.tagName === 'LI') {
      // LI 내부 grid/flex 레이아웃을 무시하고 전체 너비로 표시
      translationEl.style.cssText += 'display:block!important;grid-column:1/-1!important;width:100%!important;';
      el.appendChild(translationEl);
    } else {
      // 원문 요소 내부에 삽입하여, 요소 자체의 margin-bottom이
      // 번역과 다음 단락 사이 간격을 자연스럽게 만들도록 한다.
      // (sibling으로 after() 삽입 시 margin collapsing으로 번역이 다음 단락에 붙어보임)
      el.appendChild(translationEl);
    }
    return true;
  }

  async function handleTranslate({ targetLang, ai, engineKey }) {
    // 번역이 진행 중일 때 다시 호출되면 중복 번역이 누적되므로 차단
    if (state.isTranslating) return { count: 0, cachedCount: 0, subtitleCount: 0, busy: true };
    state.isTranslating = true;
    try {
    removeTranslations();
    stateChanged();
    await loadCache();

    const elements = getTranslatableElements();
    const useAI = !!ai;

    let translatedCount = 0;
    let cachedCount = 0; // 그중 저장된 번역(캐시)으로 채운 수

    // 번역할 문단 모두에 처음부터 "번역 중" 막대를 붙인다. 묶음(20개)을 시작할 때만 붙이면,
    // 차례가 뒤인 문단은 한참 동안 아무 표시가 없어 번역이 안 되는 것처럼 보인다.
    const allTexts = elements.map((el) => el.textContent.trim());
    const allLoaders = elements.map((el) => addLoading(el));

    try {
    for (let i = 0; i < elements.length; i += BATCH_SIZE) {
      const batch = elements.slice(i, i + BATCH_SIZE);
      const texts = allTexts.slice(i, i + BATCH_SIZE);
      const loaders = allLoaders.slice(i, i + BATCH_SIZE);

      // 캐시 히트 먼저 처리
      const uncachedIndices = [];
      for (let idx = 0; idx < batch.length; idx++) {
        const key = cacheKey(texts[idx], targetLang, engineKey);
        const cached = cacheGet(key);
        if (cached) {
          if (replaceWithTranslation(loaders[idx], batch[idx], cached, texts[idx])) { translatedCount++; cachedCount++; }
        } else {
          uncachedIndices.push(idx);
        }
      }

      if (uncachedIndices.length === 0) continue;

      if (useAI) {
        try {
          const uncachedTexts = uncachedIndices.map((idx) => texts[idx]);
          const results = await translateTextWithAI(uncachedTexts, targetLang, ai);
          uncachedIndices.forEach((idx, ri) => {
            const translated = results[ri];
            if (translated) transCache.set(cacheKey(texts[idx], targetLang, engineKey), translated);
            if (replaceWithTranslation(loaders[idx], batch[idx], translated, texts[idx])) translatedCount++;
          });
        } catch (err) {
          uncachedIndices.forEach((idx) => loaders[idx]?.remove());
          throw err;
        }
      } else {
        // Google Translate: 동시 요청 5개로 제한하여 rate limit 회피
        for (let j = 0; j < uncachedIndices.length; j += 5) {
          const chunk = uncachedIndices.slice(j, j + 5);
          const promises = chunk.map(async (idx) => {
            try {
              const translated = await translateTextGoogle(texts[idx], targetLang);
              const trimmed = translated.trim();
              if (trimmed) transCache.set(cacheKey(texts[idx], targetLang, engineKey), trimmed);
              if (replaceWithTranslation(loaders[idx], batch[idx], trimmed, texts[idx])) translatedCount++;
            } catch {
              loaders[idx].remove();
            }
          });
          await Promise.all(promises);
        }
      }
    }

    } finally {
      // 도중에 실패하면 아직 차례가 오지 않은 문단의 막대도 치운다 (성공했다면 남은 것이 없다)
      for (const loader of allLoaders) loader.remove();
    }

    saveCache();
    // 번역문 삽입으로 늘어난 iframe 본문 높이 반영
    refitFrames();

    if (elements.length === 0) {
      throw new Error('번역할 텍스트를 찾을 수 없습니다.');
    }

    // 대상 블록은 찾았지만 한 개도 번역되지 않은 경우(요청 실패/이미 대상 언어 등)
    if (translatedCount === 0) {
      showErrorToast('번역된 내용이 없습니다. 번역 요청이 실패했거나 이미 대상 언어일 수 있습니다.');
    }

    return { count: translatedCount, cachedCount, subtitleCount: 0 };
    } finally {
      state.isTranslating = false;
      // 팝업·단축키·FAB 어느 경로로 번역했든 "번역됨" 상태를 알도록 여기서 기록한다.
      // 기준은 화면에 실제로 붙은 번역문이다: 도중에 실패해도 일부가 붙었으면 제거할 수 있어야 하고,
      // 하나도 붙지 않았으면 번역된 것으로 치지 않는다.
      state.pageTranslated = hasTranslations();
      stateChanged();
    }
  }

  // 화면(같은 출처 iframe 포함)에 번역문이 실제로 남아 있는지
  function hasTranslations() {
    if (document.querySelector('.hotdog-translation')) return true;
    return getSameOriginFrameDocs().some((doc) => doc.querySelector('.hotdog-translation'));
  }

  // 페이지가 스스로 본문을 갈아 끼워(새로고침 없는 이동) 번역문이 사라졌으면 상태를 내린다.
  // 번역 여부를 보고 동작을 고르는 쪽(팝업 상태 조회, FAB 클릭)이 판단 직전에 부른다.
  function syncTranslatedState() {
    if (state.isTranslating || !state.pageTranslated || hasTranslations()) return;
    state.pageTranslated = false;
    if (state.translationHidden) {
      state.translationHidden = false;
      document.body.classList.remove('hotdog-hide-translation');
    }
    stateChanged();
  }

  const TRANSLATION_NODE_SELECTOR =
    '.hotdog-translation, .hotdog-loading, .hotdog-gmail-subject-wrap';

  function removeTranslations() {
    hideErrorToast();
    document.querySelectorAll(TRANSLATION_NODE_SELECTOR).forEach((el) => el.remove());
    // iframe 본문에 삽입한 번역도 함께 제거하고 프레임 높이를 되돌린다
    for (const doc of getSameOriginFrameDocs()) {
      doc.querySelectorAll(TRANSLATION_NODE_SELECTOR).forEach((el) => el.remove());
    }
    refitFrames();
    // YouTube 자막 오버레이는 여기서 끄지 않는다 — 플레이어의 🌭 버튼이 따로 제어하며,
    // 페이지(댓글 등) 번역/제거가 보고 있던 자막까지 꺼 버리면 버튼 표시와도 어긋난다.
    if (state.translationHidden) {
      state.translationHidden = false;
      document.body.classList.remove('hotdog-hide-translation');
    }
    state.pageTranslated = false;
    stateChanged();
  }

  Object.assign(H, {
    handleTranslate, removeTranslations, syncTranslatedState,
  });
})();
