// 선택 번역 (텍스트를 드래그하면 근처에 번역 툴팁 표시)
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('selection')) return;
  H.loaded.add('selection');

  const {
    getTranslateSettings,
    transCache, loadCache, saveCache, cacheKey,
    translateTextGoogle, translateTextWithAI,
    ensureUiRoot, isInsideUi,
  } = H.imports;

  let selectionTooltip = null;
  let selectionAnchorRect = null;
  let selectionRequestId = 0;

  function closeSelectionTooltip() {
    if (selectionTooltip) {
      selectionTooltip.remove();
      selectionTooltip = null;
      selectionAnchorRect = null;
    }
  }

  function createSelectionTooltip(rangeRect) {
    closeSelectionTooltip();
    const tip = document.createElement('div');
    tip.className = 'hotdog-selection-tooltip';
    // agent 자동화(browser-relay) 수집 제외 — 선택 번역 팝업을 페이지 요소로 오해 방지.
    tip.setAttribute('data-agent-ignore', 'true');
    const body = document.createElement('div');
    body.className = 'hotdog-selection-body';
    const loader = document.createElement('span');
    loader.className = 'hotdog-selection-loading';
    loader.textContent = '번역 중…';
    body.appendChild(loader);
    tip.appendChild(body);
    ensureUiRoot().appendChild(tip);

    selectionTooltip = tip;
    selectionAnchorRect = rangeRect;
    positionSelectionTooltip();
  }

  function positionSelectionTooltip() {
    if (!selectionTooltip || !selectionAnchorRect) return;
    const margin = 8;
    const r = selectionAnchorRect;
    selectionTooltip.style.left = '0px';
    selectionTooltip.style.top = '0px';
    const tipRect = selectionTooltip.getBoundingClientRect();
    const tipW = tipRect.width;
    const tipH = tipRect.height;

    let top = r.bottom + margin;
    if (top + tipH > window.innerHeight - 10) {
      top = Math.max(10, r.top - tipH - margin);
    }
    let left = r.left;
    left = Math.max(10, Math.min(window.innerWidth - tipW - 10, left));

    selectionTooltip.style.left = (left + window.scrollX) + 'px';
    selectionTooltip.style.top = (top + window.scrollY) + 'px';
  }

  function updateSelectionTooltip(text, isError) {
    if (!selectionTooltip) return;
    const body = selectionTooltip.querySelector('.hotdog-selection-body');
    if (!body) return;
    body.textContent = '';
    const span = document.createElement('span');
    span.className = isError ? 'hotdog-selection-error' : 'hotdog-selection-text';
    span.textContent = text;
    body.appendChild(span);
    positionSelectionTooltip();
  }

  async function translateSelection(text) {
    await loadCache();
    const { targetLang, ai, engineKey } = await getTranslateSettings();

    const key = cacheKey(text, targetLang, engineKey);
    const cached = transCache.get(key);
    if (cached) return cached;

    let translated = '';
    if (ai) {
      const results = await translateTextWithAI([text], targetLang, ai);
      translated = (results[0] || '').trim();
    } else {
      translated = (await translateTextGoogle(text, targetLang) || '').trim();
    }

    if (translated) {
      transCache.set(key, translated);
      saveCache();
    }
    return translated;
  }

  function isEditableTarget(e) {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    for (const node of path) {
      if (!node || node.nodeType !== 1) continue;
      const tag = node.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (node.isContentEditable) return true;
    }
    const a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return true;
    return false;
  }

  function initSelectionTranslation() {
    document.addEventListener('mouseup', (e) => {
      // 자체 UI 내부는 제외
      if (isInsideUi(e)) return;
      if (isEditableTarget(e)) return;

      // selection은 mouseup 직후에도 이전 상태일 수 있어 약간 지연
      setTimeout(async () => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const text = sel.toString().trim();
        if (text.length < 2 || text.length > 2000) return;

        const range = sel.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;

        const reqId = ++selectionRequestId;
        createSelectionTooltip(rect);

        try {
          const translated = await translateSelection(text);
          if (reqId !== selectionRequestId) return;
          updateSelectionTooltip(translated || '번역 결과가 없습니다.', !translated);
        } catch (err) {
          if (reqId !== selectionRequestId) return;
          updateSelectionTooltip('번역 실패: ' + (err.message || '알 수 없는 오류'), true);
        }
      }, 10);
    });

    document.addEventListener('mousedown', (e) => {
      if (!selectionTooltip) return;
      if (selectionTooltip.contains(e.composedPath()[0])) return;
      selectionRequestId++;
      closeSelectionTooltip();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && selectionTooltip) {
        selectionRequestId++;
        closeSelectionTooltip();
      }
    });
  }

  Object.assign(H, {
    initSelectionTranslation, isEditableTarget,
  });
})();
