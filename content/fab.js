// 플로팅 버튼(FAB): 번역 🌭 · 요약 📋 · 캡처용 숨김 📸, 그리고 단축키
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('fab')) return;
  H.loaded.add('fab');

  const {
    state, onStateChange, storageGet, storageSet, getTranslateSettings,
    handleTranslate, removeTranslations,
    summarizePage, showSummaryCard,
    showErrorToast, ensureUiRoot, uiQuery,
    isEditableTarget,
  } = H.imports;

  let fabButton = null;

  // FAB의 모양·툴팁을 실제 상태(state.isTranslating / state.pageTranslated)에 맞춘다.
  // 상태를 바꾸는 곳이 FAB 클릭만이 아니라 팝업 메시지·단축키도 있으므로 한 곳에서 그린다.
  // (page.js가 상태를 바꾸고 stateChanged()를 부르면 여기가 불린다)
  onStateChange(syncFabUi);
  function syncFabUi() {
    if (!fabButton) return;
    fabButton.classList.toggle('hotdog-fab--loading', state.isTranslating);
    fabButton.classList.toggle('hotdog-fab--active', state.pageTranslated && !state.isTranslating);
    fabButton.title = state.isTranslating
      ? '번역 중...'
      : (state.pageTranslated ? '번역 제거 (Alt+Shift+T)' : '번역 (Alt+Shift+T)');
  }

  // 캡처용: FAB을 잠시 숨겼다가 다시 보이게 한다
  let captureHideTimer = null;
  function hideFabForCapture(durationMs = 3000) {
    const container = uiQuery('.hotdog-fab-container');
    if (!container) return;
    if (captureHideTimer) clearTimeout(captureHideTimer);
    container.classList.add('hotdog-fab-hidden-capture');
    captureHideTimer = setTimeout(() => {
      container.classList.remove('hotdog-fab-hidden-capture');
      captureHideTimer = null;
    }, durationMs);
  }

  // 영상 감상을 가리지 않도록 FAB을 숨기는 OTT 사이트 (하위 도메인 포함).
  // YouTube는 자막 번역 기능이 있어 제외하지 않는다.
  const FAB_HIDDEN_HOSTS = [
    'netflix.com', 'tving.com', 'disneyplus.com', 'wavve.com',
    'coupangplay.com', 'watcha.com', 'laftel.net',
    'primevideo.com', 'tv.apple.com', 'max.com', 'hulu.com',
  ];

  function isFabHiddenSite(hostname = location.hostname) {
    return FAB_HIDDEN_HOSTS.some((d) => hostname === d || hostname.endsWith('.' + d));
  }

  // 팝업의 "플로팅 버튼 표시" 스위치 값 (chrome.storage의 fabVisible, 기본 켜짐)
  let fabVisible = true;

  // FAB은 화면에서만 숨긴다 — 버튼 자체는 남겨 단축키(Alt+Shift+T)와
  // 팝업 번역은 그대로 동작하게 한다.
  function setFabVisible(visible) {
    fabVisible = visible !== false;
    applyFabVisibility();
  }

  function applyFabVisibility() {
    const container = uiQuery('.hotdog-fab-container');
    if (!container) return;
    container.classList.toggle('hotdog-fab-hidden', !fabVisible || isFabHiddenSite());
  }

  function initFab() {
    if (uiQuery('.hotdog-fab-container')) return;

    const fab = document.createElement('button');
    fab.className = 'hotdog-fab';
    fab.innerHTML = '<span class="hotdog-fab-emoji">🌭</span>';
    fab.title = '번역 (Alt+Shift+T)';
    fabButton = fab;

    // 드래그 지원 (가로/세로 자유 이동) — 드래그 이후 click은 capture 단계에서 1회 억제
    fab.addEventListener('mousedown', (e) => {
      let dragged = false;
      const container = fab.closest('.hotdog-fab-container');
      const rect = container.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const startRight = window.innerWidth - rect.right;
      const startBottom = window.innerHeight - rect.bottom;
      const w = rect.width;
      const h = rect.height;

      const onMove = (e2) => {
        const dx = e2.clientX - startX;
        const dy = e2.clientY - startY;
        if (!dragged && Math.hypot(dx, dy) > 5) dragged = true;
        if (dragged) {
          container.classList.add('hotdog-fab-dragging');
          const newRight = Math.max(10, Math.min(window.innerWidth - w - 10, startRight - dx));
          const newBottom = Math.max(10, Math.min(window.innerHeight - h - 10, startBottom - dy));
          container.style.right = newRight + 'px';
          container.style.bottom = newBottom + 'px';
        }
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        container.classList.remove('hotdog-fab-dragging');
        if (dragged) {
          const bottomPx = parseFloat(container.style.bottom) || 0;
          const rightPx = parseFloat(container.style.right) || 0;
          storageSet({
            fabBottomRatio: bottomPx / window.innerHeight,
            fabRightRatio: rightPx / window.innerWidth,
          }).catch(() => {});
          // 드래그 직후 자동 발사되는 click 1회 억제 (미발사 시 다음 진짜 click엔 영향 없음)
          const suppress = (ev) => {
            ev.stopImmediatePropagation();
            ev.preventDefault();
            fab.removeEventListener('click', suppress, true);
          };
          fab.addEventListener('click', suppress, { capture: true, once: true });
          // 안전망: click이 fire되지 않는 브라우저에서도 다음 tick에 리스너 자동 제거
          setTimeout(() => fab.removeEventListener('click', suppress, true), 0);
        }
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    fab.addEventListener('click', async () => {
      // 번역이 진행 중이면 클릭 무시 (완료 전 재클릭 시 중복 번역 방지)
      if (state.isTranslating) return;

      // 상태 표시(로딩/활성/툴팁)는 handleTranslate·removeTranslations가 syncFabUi로 갱신한다
      if (state.pageTranslated) {
        removeTranslations();
        return;
      }

      try {
        await handleTranslate(await getTranslateSettings());
      } catch (err) {
        // title만 바꾸면 원인이 보이지 않으므로 팝업 경로와 동일하게 토스트로 표시
        showErrorToast('번역 실패: ' + (err.message || '알 수 없는 오류'));
        fab.title = err.message || '번역 실패';
        setTimeout(() => { if (!state.isTranslating && !state.pageTranslated) syncFabUi(); }, 3000);
      }
    });

    // 요약 버튼
    const fabSummary = document.createElement('button');
    fabSummary.className = 'hotdog-fab hotdog-fab-summary';
    fabSummary.innerHTML = '📋';
    fabSummary.title = '페이지 요약';
    fabSummary.addEventListener('click', async () => {
      const card = uiQuery('.hotdog-summary-card');
      if (card) { card.remove(); return; }
      // 요약이 진행 중이면 다시 눌러도 그대로 둔다 (로딩 표시가 꺼져 멈춘 것처럼 보이지 않게)
      if (fabSummary.classList.contains('hotdog-fab--loading')) return;

      fabSummary.classList.add('hotdog-fab--loading');
      fabSummary.title = '요약 중...';
      try {
        await summarizePage();
      } catch (err) {
        // 팝업이 닫혀 있어도 원인이 보이도록 요약 카드에 그대로 표시
        showSummaryCard(err.isConfigError ? err.message : '요약 실패: ' + (err.message || '알 수 없는 오류'));
      }
      fabSummary.classList.remove('hotdog-fab--loading');
      fabSummary.title = '페이지 요약';
    });

    // 캡처 버튼 (상단) — 클릭 시 FAB을 몇 초간 숨겨 화면 캡처를 돕는다
    const fabCapture = document.createElement('button');
    fabCapture.className = 'hotdog-fab hotdog-fab-capture';
    fabCapture.innerHTML = '📸';
    fabCapture.title = '캡처를 위해 잠시 숨기기';
    fabCapture.addEventListener('click', (e) => {
      e.stopPropagation();
      storageGet('captureHideSec').then((data) => {
        const sec = typeof data.captureHideSec === 'number' ? data.captureHideSec : 3;
        hideFabForCapture(sec * 1000);
      }).catch(() => hideFabForCapture());
    });

    const fabContainer = document.createElement('div');
    fabContainer.className = 'hotdog-fab-container';
    // 저장된 스위치 값을 읽기 전에 잠깐 보였다 사라지지 않도록 숨긴 채로 붙이고,
    // 값을 읽은 뒤 표시 여부를 정한다.
    fabContainer.classList.add('hotdog-fab-hidden');
    // agent 자동화(browser-relay)가 이 속성 요소를 수집에서 제외 — 확장의 플로팅
    // 버튼(📸 캡처 등)을 페이지 콘텐츠로 오해해 오클릭하는 것을 막는 협약 (자손 버튼은
    // browser-relay 의 closest() 조상 탐색으로 함께 제외됨).
    fabContainer.setAttribute('data-agent-ignore', 'true');
    fabContainer.appendChild(fabSummary);
    fabContainer.appendChild(fab);
    fabContainer.appendChild(fabCapture);
    ensureUiRoot().appendChild(fabContainer);

    // 저장된 표시 여부·위치 복원 (위치는 뷰포트 크기 대비 비율로 저장되어 있음)
    storageGet(['fabBottomRatio', 'fabRightRatio', 'fabVisible']).then((data) => {
      fabVisible = data.fabVisible !== false;
      applyFabVisibility();
      if (typeof data.fabBottomRatio === 'number') {
        const bottomPx = data.fabBottomRatio * window.innerHeight;
        fabContainer.style.bottom = Math.max(10, Math.min(window.innerHeight - 50, bottomPx)) + 'px';
      }
      if (typeof data.fabRightRatio === 'number') {
        const rightPx = data.fabRightRatio * window.innerWidth;
        fabContainer.style.right = Math.max(10, Math.min(window.innerWidth - 50, rightPx)) + 'px';
      }
    }).catch(() => applyFabVisibility()); // 설정을 못 읽어도 기본값(표시)으로 보이게
  }

  function toggleTranslationVisibility() {
    state.translationHidden = !state.translationHidden;
    document.body.classList.toggle('hotdog-hide-translation', state.translationHidden);
  }

  function initKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
      if (isEditableTarget(e)) return;

      if (e.code === 'KeyT') {
        e.preventDefault();
        if (fabButton) fabButton.click();
      } else if (e.code === 'KeyH') {
        e.preventDefault();
        toggleTranslationVisibility();
      }
    });
  }

  Object.assign(H, {
    initFab, setFabVisible, isFabHiddenSite, initKeyboardShortcuts,
  });
})();
