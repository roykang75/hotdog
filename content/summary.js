// 페이지 요약 (AI 호출 + 마크다운 렌더링 + 요약 카드)
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('summary')) return;
  H.loaded.add('summary');

  const {
    LANG_NAMES, chatWithAI, getTranslateSettings,
    collectSummaryText,
    ensureUiRoot, uiQuery, icon, stateChanged,
  } = H.imports;

  const SUMMARY_TTL_MS = 5 * 60 * 1000;
  const summaryCache = new Map(); // url -> { text, ts }

  function summaryCacheGet(url) {
    const entry = summaryCache.get(url);
    if (!entry) return null;
    if (Date.now() - entry.ts > SUMMARY_TTL_MS) {
      summaryCache.delete(url);
      return null;
    }
    return entry.text;
  }

  function summaryCacheSet(url, text) {
    summaryCache.set(url, { text, ts: Date.now() });
  }

  function renderMarkdown(md) {
    const lines = md.split('\n');
    let html = '';
    let listDepth = 0;

    // 먼저 HTML escape → 인라인 패턴 치환 (탐욕 매칭/라인 걸침 방지)
    const inline = (s) => s
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/`([^`\n]+)`/g, '<code>$1</code>');

    const closeListsTo = (depth) => {
      while (listDepth > depth) { html += '</ul>'; listDepth--; }
    };

    for (const raw of lines) {
      const listMatch = raw.match(/^(\s*)[-*]\s+(.+)/);
      if (listMatch) {
        const spaces = listMatch[1].length;
        const indent = spaces === 0 ? 1 : Math.floor((spaces - 1) / 2) + 2;
        while (listDepth < indent) { html += '<ul>'; listDepth++; }
        while (listDepth > indent) { html += '</ul>'; listDepth--; }
        html += `<li>${inline(listMatch[2])}</li>`;
        continue;
      }

      closeListsTo(0);

      if (/^\s*$/.test(raw)) continue; // 문단 사이 간격은 CSS 여백이 맡는다
      let m;
      if ((m = raw.match(/^###\s+(.+)/))) { html += `<h4>${inline(m[1])}</h4>`; continue; }
      if ((m = raw.match(/^##\s+(.+)/))) { html += `<h3>${inline(m[1])}</h3>`; continue; }
      if ((m = raw.match(/^#\s+(.+)/))) { html += `<h2>${inline(m[1])}</h2>`; continue; }
      html += `<p>${inline(raw)}</p>`;
    }
    closeListsTo(0);
    return html;
  }

  // 요약창을 FAB과 겹치지 않는 자리에 둔다: FAB 옆(페이지 안쪽), 아래쪽을 FAB에 맞춘다.
  // FAB이 꺼져 있으면 오른쪽 아래 기본 자리를 쓴다 (CSS 기본값).
  function placeSummaryCard(card) {
    const fab = uiQuery('.hotdog-fab-container');
    const fabRect = fab && getComputedStyle(fab).display !== 'none' ? fab.getBoundingClientRect() : null;
    if (!fabRect || fabRect.width === 0) return;

    const margin = 10;
    const gap = 20;
    const { width, height } = card.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = fabRect.left - gap - width;               // FAB 왼쪽
    if (left < margin) left = fabRect.right + gap;        // 자리가 없으면 오른쪽
    let top = Math.min(fabRect.bottom, vh - margin) - height;
    if (left + width > vw - margin) {
      // 좁은 화면: 양옆에 둘 수 없으면 FAB 위쪽(없으면 아래쪽)에 둔다
      left = Math.max(margin, vw - margin - width);
      top = fabRect.top - gap - height;
      if (top < margin) top = fabRect.bottom + gap;
    }
    top = Math.max(margin, Math.min(vh - margin - height, top));

    card.style.left = Math.round(left) + 'px';
    card.style.top = Math.round(top) + 'px';
    card.style.right = 'auto';
    card.style.bottom = 'auto';
  }

  // 창이 작아져도 열려 있는 요약창이 화면 밖에 남지 않게 한다
  window.addEventListener('resize', () => {
    const card = uiQuery('.hotdog-summary-card');
    if (!card || !card.style.left) return; // CSS 기본 자리(오른쪽 아래)는 스스로 따라온다
    const rect = card.getBoundingClientRect();
    card.style.left = Math.max(0, Math.min(window.innerWidth - rect.width, rect.left)) + 'px';
    card.style.top = Math.max(0, Math.min(window.innerHeight - rect.height, rect.top)) + 'px';
  });

  // kind: 'result'(마크다운 요약) | 'info'(AI 미설정 안내) | 'error'(실패)
  function showSummaryCard(text, kind = 'result') {
    let card = uiQuery('.hotdog-summary-card');
    if (card) card.remove();

    card = document.createElement('div');
    card.className = 'hotdog-summary-card';
    card.dataset.kind = kind;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '페이지 요약');
    // agent 자동화(browser-relay) 수집 제외 — 요약 패널의 버튼류를 오클릭하지 않도록.
    card.setAttribute('data-agent-ignore', 'true');
    card.innerHTML = `
      <div class="hotdog-checker" aria-hidden="true"></div>
      <div class="hotdog-summary-header">
        <span class="hotdog-summary-grip">${icon('grip-vertical', 16)}</span>
        <span class="hotdog-summary-mark">${icon('sparkles', 18)}</span>
        <span class="hotdog-summary-title">페이지 요약</span>
        <div class="hotdog-summary-actions">
          <button type="button" class="hotdog-summary-copy" aria-label="요약 복사" title="복사">${icon('copy', 17)}</button>
          <button type="button" class="hotdog-summary-close" aria-label="요약 닫기" title="닫기">${icon('x', 19)}</button>
        </div>
      </div>
      <div class="hotdog-summary-body" tabindex="0"></div>
    `;

    const body = card.querySelector('.hotdog-summary-body');
    if (kind === 'result') {
      // renderMarkdown이 먼저 HTML을 이스케이프하므로 모델이 낸 문자열이 마크업으로 해석되지 않는다
      body.innerHTML = renderMarkdown(text);
    } else {
      const notice = document.createElement('p');
      notice.className = 'hotdog-summary-notice';
      notice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
      notice.innerHTML = icon(kind === 'error' ? 'circle-alert' : 'info', 17);
      const span = document.createElement('span');
      span.textContent = text;
      notice.appendChild(span);
      body.appendChild(notice);
    }

    const close = () => {
      // 키보드로 닫았으면 포커스를 요약 버튼으로 돌려준다
      const hadFocus = card.contains(card.getRootNode().activeElement);
      card.remove();
      if (hadFocus) uiQuery('.hotdog-fab-summary')?.focus({ preventScroll: true });
      stateChanged(); // FAB의 요약 버튼 문구(열기 ↔ 닫기) 갱신
    };
    card.querySelector('.hotdog-summary-close').addEventListener('click', close);
    card.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

    // 헤더를 잡고 이동 (화면 밖으로 나가지 않게)
    const header = card.querySelector('.hotdog-summary-header');
    header.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      const rect = card.getBoundingClientRect();
      const dragX = e.clientX;
      const dragY = e.clientY;
      card.classList.add('hotdog-dragging');
      const onMove = (e2) => {
        const left = Math.max(0, Math.min(window.innerWidth - rect.width, rect.left + e2.clientX - dragX));
        const top = Math.max(0, Math.min(window.innerHeight - rect.height, rect.top + e2.clientY - dragY));
        card.style.left = left + 'px';
        card.style.top = top + 'px';
        card.style.right = 'auto';
        card.style.bottom = 'auto';
      };
      const onUp = () => {
        card.classList.remove('hotdog-dragging');
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    // 복사: 1.2초 동안 완료 표시
    const copyBtn = card.querySelector('.hotdog-summary-copy');
    let copyTimer = null;
    copyBtn.addEventListener('click', async () => {
      let ok = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        ok = false;
      }
      clearTimeout(copyTimer);
      card.querySelector('.hotdog-copy-tooltip')?.remove();
      const tooltip = document.createElement('span');
      tooltip.className = 'hotdog-copy-tooltip';
      tooltip.setAttribute('role', 'status');
      tooltip.textContent = ok ? '복사 완료' : '복사 실패';
      card.appendChild(tooltip);
      if (ok) {
        copyBtn.classList.add('hotdog-copied');
        copyBtn.innerHTML = icon('check', 17);
      }
      copyTimer = setTimeout(() => {
        tooltip.remove();
        copyBtn.classList.remove('hotdog-copied');
        copyBtn.innerHTML = icon('copy', 17);
      }, 1200);
    });

    ensureUiRoot().appendChild(card);
    placeSummaryCard(card);
    stateChanged(); // FAB의 요약 버튼 문구(열기 ↔ 닫기) 갱신
  }

  // 페이지 요약 — FAB의 요약 버튼과 팝업이 같은 경로를 쓴다.
  // 결과는 요약 카드로 띄우고, 실패하면 예외를 던져 호출한 쪽이 알맞게 안내한다.
  let summarizing = false;
  async function summarizePage(overrides) {
    const url = location.href;
    const cached = summaryCacheGet(url);
    if (cached) {
      showSummaryCard(cached);
      return { cached: true };
    }
    if (summarizing) return { busy: true };

    // 설정을 읽는 동안 다시 눌러도 요청이 두 번 나가지 않도록, 기다리기 전에 먼저 표시한다
    summarizing = true;
    stateChanged(); // FAB의 요약 버튼이 진행 상태를 보이도록
    try {
      const { targetLang, ai } = await getTranslateSettings(overrides);
      if (!ai) {
        const err = new Error('팝업 설정에서 AI 서버를 등록하고\n번역 엔진으로 선택해 주세요.');
        err.isConfigError = true;
        throw err;
      }

      const text = collectSummaryText();
      if (text.trim().length < 10) throw new Error('요약할 텍스트가 부족합니다.\n본문이 있는 페이지에서 다시 시도하세요.');

      const langName = LANG_NAMES[targetLang] || targetLang;
      const summary = (await chatWithAI(ai, [
        { role: 'system', content: `You are a summarizer. Summarize the following page content concisely in ${langName}. Format your response in markdown: use "- " for bullet points, "**bold**" for emphasis, and "## " for section headers if needed. Be specific, not generic.` },
        { role: 'user', content: text },
      ])) || '요약 결과 없음';

      summaryCacheSet(url, summary);
      showSummaryCard(summary);
      return { cached: false };
    } finally {
      summarizing = false;
      stateChanged();
    }
  }

  Object.assign(H, {
    summarizePage, showSummaryCard, placeSummaryCard, renderMarkdown,
    isSummarizing: () => summarizing,
  });
})();
