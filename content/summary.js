// 페이지 요약 (AI 호출 + 마크다운 렌더링 + 요약 카드)
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('summary')) return;
  H.loaded.add('summary');

  const {
    LANG_NAMES, chatWithAI, getTranslateSettings,
    collectSummaryText,
    ensureUiRoot, uiQuery,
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

      if (/^\s*$/.test(raw)) { html += '<br>'; continue; }
      let m;
      if ((m = raw.match(/^###\s+(.+)/))) { html += `<h4>${inline(m[1])}</h4>`; continue; }
      if ((m = raw.match(/^##\s+(.+)/))) { html += `<h3>${inline(m[1])}</h3>`; continue; }
      if ((m = raw.match(/^#\s+(.+)/))) { html += `<h2>${inline(m[1])}</h2>`; continue; }
      html += `<p>${inline(raw)}</p>`;
    }
    closeListsTo(0);
    return html;
  }

  function showSummaryCard(text) {
    let card = uiQuery('.hotdog-summary-card');
    if (card) card.remove();

    card = document.createElement('div');
    card.className = 'hotdog-summary-card';
    // agent 자동화(browser-relay) 수집 제외 — 요약 패널의 버튼류를 오클릭하지 않도록.
    card.setAttribute('data-agent-ignore', 'true');
    card.innerHTML = `
      <div class="hotdog-summary-header">
        <span>📋 페이지 요약</span>
        <div class="hotdog-summary-actions">
          <button class="hotdog-summary-copy" data-tooltip="복사">⧉</button>
          <button class="hotdog-summary-close" data-tooltip="닫기">&times;</button>
        </div>
      </div>
      <div class="hotdog-summary-body"></div>
    `;
    card.querySelector('.hotdog-summary-body').innerHTML = renderMarkdown(text);
    card.querySelector('.hotdog-summary-close').addEventListener('click', () => card.remove());

    // 드래그 이동
    const header = card.querySelector('.hotdog-summary-header');
    let dragX, dragY, cardX, cardY;
    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      dragX = e.clientX; dragY = e.clientY;
      const rect = card.getBoundingClientRect();
      cardX = rect.left; cardY = rect.top;
      const onMove = (e2) => {
        card.style.left = (cardX + e2.clientX - dragX) + 'px';
        card.style.top = (cardY + e2.clientY - dragY) + 'px';
        card.style.right = 'auto';
        card.style.bottom = 'auto';
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
    card.querySelector('.hotdog-summary-copy').addEventListener('click', async function () {
      const btn = this;
      const rect = btn.getBoundingClientRect();
      await navigator.clipboard.writeText(text);
      const tooltip = document.createElement('span');
      tooltip.className = 'hotdog-copy-tooltip';
      tooltip.textContent = 'Copied!';
      tooltip.style.top = (rect.bottom + 6) + 'px';
      tooltip.style.left = (rect.left + rect.width / 2) + 'px';
      tooltip.style.transform = 'translateX(-50%)';
      ensureUiRoot().appendChild(tooltip);
      setTimeout(() => tooltip.remove(), 1200);
    });
    ensureUiRoot().appendChild(card);
  }

  // 페이지 요약 — FAB(📋)과 팝업이 같은 경로를 쓴다.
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

    const { targetLang, ai } = await getTranslateSettings(overrides);
    if (!ai) {
      const err = new Error('AI 서버를 설정해야 요약 기능을 사용할 수 있습니다.');
      err.isConfigError = true;
      throw err;
    }

    summarizing = true;
    try {
      const text = collectSummaryText();
      if (text.trim().length < 10) throw new Error('요약할 텍스트가 부족합니다.');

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
    }
  }

  Object.assign(H, {
    summarizePage, showSummaryCard, renderMarkdown,
  });
})();
