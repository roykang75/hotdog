// 플로팅 버튼(FAB): 위 = 캡처용 숨김 · 가운데 = 번역/제거 · 아래 = 요약 열기/닫기, 그리고 단축키
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('fab')) return;
  H.loaded.add('fab');

  const {
    state, onStateChange, storageGet, storageSet, getTranslateSettings,
    handleTranslate, removeTranslations, syncTranslatedState,
    summarizePage, showSummaryCard, isSummarizing, placeSummaryCard,
    showErrorToast, ensureUiRoot, uiQuery, icon, hotdogImageUrl,
    isEditableTarget,
  } = H.imports;

  // 크기 (CSS와 같은 값): 가운데 36px, 보조 30px, 버튼 사이 7px → 중심 간격 40px
  const FAB_WIDTH = 36;
  const FAB_HEIGHT = 30 + 7 + 36 + 7 + 30;
  const EDGE = 10; // 화면 끝에서 띄우는 최소 거리

  let fabButton = null;
  let fabSummary = null;
  let fabCapture = null;
  let captureHideSec = 3;

  const setTip = (btn, text) => {
    btn.querySelector('.hotdog-fab-tip').textContent = text;
    btn.setAttribute('aria-label', text);
  };

  // FAB의 모양·툴팁을 실제 상태에 맞춘다.
  // 상태를 바꾸는 곳이 FAB 클릭만이 아니라 팝업 메시지·단축키도 있으므로 한 곳에서 그린다.
  // (상태를 바꾼 쪽이 stateChanged()를 부르면 여기가 불린다)
  onStateChange(syncFabUi);
  function syncFabUi() {
    if (!fabButton) return;
    const translated = state.pageTranslated && !state.isTranslating;
    fabButton.classList.toggle('hotdog-fab--loading', state.isTranslating);
    fabButton.classList.toggle('hotdog-fab--active', translated);
    fabButton.setAttribute('aria-busy', String(state.isTranslating));
    setTip(fabButton, state.isTranslating ? '번역 중…' : (translated ? '번역 제거' : '번역 · Alt + Shift + T'));

    const summarizing = isSummarizing();
    fabSummary.classList.toggle('hotdog-fab--loading', summarizing);
    fabSummary.setAttribute('aria-busy', String(summarizing));
    fabSummary.querySelector('.hotdog-fab-glyph').innerHTML = summarizing
      ? icon('loader-circle', 18, 'hotdog-spin')
      : icon('sparkles', 16);
    setTip(fabSummary, summarizing ? '요약 중…' : (uiQuery('.hotdog-summary-card') ? '요약 닫기' : '페이지 요약'));

    setTip(fabCapture, `${captureHideSec}초간 숨기기`);
  }

  // 캡처용: FAB을 잠시 숨겼다가 다시 보이게 한다 (화면을 촬영하지는 않는다).
  // 숨김이 끝나도 사용자가 끈 상태(hotdog-fab-hidden)는 건드리지 않는다.
  let captureHideTimer = null;
  function hideFabForCapture(durationMs = 3000) {
    const container = uiQuery('.hotdog-fab-container');
    if (!container) return;
    if (captureHideTimer) clearTimeout(captureHideTimer);
    container.classList.add('hotdog-fab-hidden-capture');
    // 숨은 버튼에 포커스가 남아 있으면 메뉴가 펼쳐진 채로 돌아오므로 포커스를 푼다
    container.querySelectorAll('.hotdog-fab').forEach((b) => b.blur());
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
    // 숨어 있는 동안 창 크기가 바뀌었을 수 있으므로, 다시 보일 때 화면 안으로 맞춘다
    if (container.style.right && getComputedStyle(container).display !== 'none') {
      applyPosition(container, parseFloat(container.style.right) || 0, parseFloat(container.style.bottom) || 0);
    }
  }

  // 화면 안에 머물도록 위치를 맞추고, 툴팁이 페이지 안쪽으로 나오도록 좌우를 정한다
  function clampPosition(rightPx, bottomPx) {
    return {
      right: Math.max(EDGE, Math.min(window.innerWidth - FAB_WIDTH - EDGE, rightPx)),
      bottom: Math.max(EDGE, Math.min(window.innerHeight - FAB_HEIGHT - EDGE, bottomPx)),
    };
  }

  function applyPosition(container, rightPx, bottomPx) {
    const pos = clampPosition(rightPx, bottomPx);
    container.style.right = pos.right + 'px';
    container.style.bottom = pos.bottom + 'px';
    const centerX = window.innerWidth - pos.right - FAB_WIDTH / 2;
    container.dataset.side = centerX < window.innerWidth / 2 ? 'left' : 'right';
  }

  function makeButton(className, innerHtml) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.innerHTML = innerHtml + '<span class="hotdog-fab-tip" aria-hidden="true"></span>';
    return btn;
  }

  const STEAM = '<svg viewBox="0 0 6 12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3 11c-2.6-1.7 2.6-3.3 0-5s2.6-3.3 0-5"/></svg>';

  function initFab() {
    if (uiQuery('.hotdog-fab-container')) return;

    const fab = makeButton('hotdog-fab hotdog-fab-main',
      `<span class="hotdog-fab-steam">${STEAM}${STEAM}${STEAM}</span>`
      + `<img class="hotdog-fab-img" src="${hotdogImageUrl()}" alt="" draggable="false">`
      + `<span class="hotdog-fab-check">${icon('check', 11)}</span>`);
    fabButton = fab;

    // 드래그 지원 (가로/세로 자유 이동) — 5px 넘게 움직이면 드래그로 보고, 직후의 click은 1회 억제
    fab.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      let dragged = false;
      const container = fab.closest('.hotdog-fab-container');
      const rect = container.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const startRight = window.innerWidth - rect.right;
      const startBottom = window.innerHeight - rect.bottom;

      const onMove = (e2) => {
        const dx = e2.clientX - startX;
        const dy = e2.clientY - startY;
        if (!dragged && Math.hypot(dx, dy) > 5) dragged = true;
        if (dragged) {
          container.classList.add('hotdog-fab-dragging');
          applyPosition(container, startRight - dx, startBottom - dy);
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
          // 열려 있는 요약창 위에 내려놓았으면 요약창을 옆으로 비킨다
          const card = uiQuery('.hotdog-summary-card');
          if (card) {
            const a = container.getBoundingClientRect();
            const b = card.getBoundingClientRect();
            if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) placeSummaryCard(card);
          }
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

      // 페이지가 본문을 갈아 끼워 번역문이 사라졌으면 '제거'가 아니라 번역을 한다
      syncTranslatedState();
      // 상태 표시(로딩/완료/툴팁)는 handleTranslate·removeTranslations가 syncFabUi로 갱신한다
      if (state.pageTranslated) {
        removeTranslations();
        return;
      }

      try {
        await handleTranslate(await getTranslateSettings());
      } catch (err) {
        // 팝업 경로와 동일하게 토스트로 원인을 보여 준다
        showErrorToast('번역 실패: ' + (err.message || '알 수 없는 오류'));
      }
    });

    // 요약 버튼 (아래): 요약창 열기 ↔ 닫기
    fabSummary = makeButton('hotdog-fab hotdog-fab-aux hotdog-fab-summary', '<span class="hotdog-fab-glyph"></span>');
    fabSummary.addEventListener('click', async () => {
      const card = uiQuery('.hotdog-summary-card');
      if (card) {
        card.remove();
        syncFabUi();
        fabSummary.focus({ preventScroll: true });
        return;
      }
      // 요약이 진행 중이면 다시 눌러도 그대로 둔다
      if (isSummarizing()) return;

      try {
        // 진행 표시는 summarizePage가 상태를 바꾸면서 syncFabUi로 갱신된다
        await summarizePage();
      } catch (err) {
        // 팝업이 닫혀 있어도 원인이 보이도록 요약창에 그대로 표시
        showSummaryCard(err.message || '요약에 실패했습니다.', err.isConfigError ? 'info' : 'error');
      }
    });

    // 캡처 버튼 (위): 설정한 시간 동안 FAB을 숨겨 화면 캡처를 돕는다
    fabCapture = makeButton('hotdog-fab hotdog-fab-aux hotdog-fab-capture', icon('eye-off', 16));
    fabCapture.addEventListener('click', (e) => {
      e.stopPropagation();
      storageGet('captureHideSec').then((data) => {
        if (typeof data.captureHideSec === 'number') captureHideSec = data.captureHideSec;
        hideFabForCapture(captureHideSec * 1000);
      }).catch(() => hideFabForCapture(captureHideSec * 1000));
    });

    const fabContainer = document.createElement('div');
    fabContainer.className = 'hotdog-fab-container';
    fabContainer.dataset.side = 'right';
    // 저장된 스위치 값을 읽기 전에 잠깐 보였다 사라지지 않도록 숨긴 채로 붙이고,
    // 값을 읽은 뒤 표시 여부를 정한다.
    fabContainer.classList.add('hotdog-fab-hidden');
    // agent 자동화(browser-relay)가 이 속성 요소를 수집에서 제외 — 확장의 플로팅
    // 버튼을 페이지 콘텐츠로 오해해 오클릭하는 것을 막는 협약 (자손 버튼은
    // browser-relay 의 closest() 조상 탐색으로 함께 제외됨).
    fabContainer.setAttribute('data-agent-ignore', 'true');
    fabContainer.append(fabCapture, fab, fabSummary);
    ensureUiRoot().appendChild(fabContainer);
    syncFabUi();

    // 툴팁의 숨김 시간이 팝업 설정과 어긋나지 않도록, 메뉴를 펼칠 때마다 다시 읽는다
    const refreshCaptureSec = () => storageGet('captureHideSec').then((data) => {
      if (typeof data.captureHideSec === 'number' && data.captureHideSec !== captureHideSec) {
        captureHideSec = data.captureHideSec;
        syncFabUi();
      }
    }).catch(() => {});
    fabContainer.addEventListener('mouseenter', refreshCaptureSec);
    fabContainer.addEventListener('focusin', refreshCaptureSec);

    // 저장된 표시 여부·위치 복원 (위치는 뷰포트 크기 대비 비율로 저장되어 있음)
    let ratio = null;
    storageGet(['fabBottomRatio', 'fabRightRatio', 'fabVisible', 'captureHideSec']).then((data) => {
      fabVisible = data.fabVisible !== false;
      applyFabVisibility();
      if (typeof data.captureHideSec === 'number') captureHideSec = data.captureHideSec;
      if (typeof data.fabBottomRatio === 'number' && typeof data.fabRightRatio === 'number') {
        ratio = { bottom: data.fabBottomRatio, right: data.fabRightRatio };
        applyPosition(fabContainer, ratio.right * window.innerWidth, ratio.bottom * window.innerHeight);
      }
      syncFabUi();
    }).catch(() => applyFabVisibility()); // 설정을 못 읽어도 기본값(표시)으로 보이게

    // 창 크기가 바뀌면 화면 밖으로 밀려나지 않게 다시 맞춘다
    window.addEventListener('resize', refitFab);
  }

  // 지금 창 크기에 맞춰 FAB을 화면 안으로 (여러 번 불러도 결과가 같다).
  // 요약창이 FAB과의 겹침을 보기 전에도 부른다.
  function refitFab() {
    const container = uiQuery('.hotdog-fab-container');
    if (!container) return;
    const style = getComputedStyle(container);
    if (style.display === 'none') return;
    applyPosition(container, parseFloat(style.right) || 0, parseFloat(style.bottom) || 0);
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
    initFab, setFabVisible, isFabHiddenSite, initKeyboardShortcuts, refitFab,
  });
})();
