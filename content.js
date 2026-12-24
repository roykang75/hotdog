(() => {
  if (window.__hotdogLoaded) return;
  window.__hotdogLoaded = true;

  const BATCH_SIZE = 20;
  const CACHE_MAX = 5000;
  const SUMMARY_TTL_MS = 5 * 60 * 1000;

  // 번역 캐시 (메모리 + chrome.storage)
  const transCache = new Map();
  let cacheLoaded = false;

  async function loadCache() {
    if (cacheLoaded) return;
    try {
      const data = await new Promise((r) => chrome.storage.local.get('hotdogCache', r));
      if (data.hotdogCache) {
        for (const [k, v] of Object.entries(data.hotdogCache)) transCache.set(k, v);
      }
    } catch {}
    cacheLoaded = true;
  }

  // 팝업의 "캐시 삭제"가 이 탭에 전달될 때마다 증가 — 진행 중이던 저장이
  // 삭제 직전에 읽은 옛 캐시를 되살리지 않도록 세대를 구분한다.
  let cacheGen = 0;

  function clearMemoryCache() {
    cacheGen++;
    transCache.clear();
  }

  function readStoredCache() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get('hotdogCache', (data) => {
          resolve((!chrome.runtime.lastError && data && data.hotdogCache) || {});
        });
      } catch {
        resolve({});
      }
    });
  }

  // 오래된 항목부터 지워 max개 이하로 맞춘다
  function trimCache(max) {
    let over = transCache.size - max;
    if (over <= 0) return;
    for (const k of [...transCache.keys()]) {
      if (over-- <= 0) break;
      transCache.delete(k);
    }
  }

  function writeCache(retryOnFail) {
    try {
      chrome.storage.local.set({ hotdogCache: Object.fromEntries(transCache) }, () => {
        // 용량 초과 등으로 저장이 실패하면 오래된 절반을 버리고 한 번만 재시도
        if (chrome.runtime.lastError && retryOnFail) {
          trimCache(Math.floor(transCache.size / 2));
          writeCache(false);
        }
      });
    } catch {}
  }

  async function saveCache() {
    // 탭마다 메모리 캐시가 따로 있으므로, 통째로 덮어쓰면 다른 탭이 저장한 항목이 사라진다.
    // 저장 직전에 저장소를 다시 읽어 이 탭에 없는 항목을 (오래된 쪽으로) 병합한다.
    const gen = cacheGen;
    const stored = await readStoredCache();
    if (gen === cacheGen) {
      const mine = [...transCache];
      transCache.clear();
      for (const [k, v] of Object.entries(stored)) transCache.set(k, v);
      for (const [k, v] of mine) {
        transCache.delete(k);
        transCache.set(k, v);
      }
    }
    trimCache(CACHE_MAX);
    writeCache(true);
  }

  function stringHash(str) {
    // djb2 변형: 첫 200자 key 충돌을 줄이기 위해 전체 문자열 해시
    let h = 5381;
    for (let i = 0; i < str.length; i++) {
      h = (((h << 5) + h) ^ str.charCodeAt(i)) >>> 0;
    }
    return h.toString(16);
  }

  function cacheKey(text, targetLang, engine) {
    return `${targetLang}:${engine}:${text.length}:${stringHash(text)}`;
  }

  function cacheGet(key) {
    const v = transCache.get(key);
    if (v !== undefined) {
      // LRU 승격: 접근된 항목을 맨 뒤로
      transCache.delete(key);
      transCache.set(key, v);
    }
    return v;
  }

  // 번역 대상 블록 태그
  const BLOCK_TAGS = new Set([
    'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'LI', 'BLOCKQUOTE', 'FIGCAPTION',
    'TD', 'TH', 'DT', 'DD', 'SUMMARY', 'CAPTION',
    'CENTER'
  ]);

  // 내부 탐색 제외 태그
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE',
    'TEXTAREA', 'INPUT', 'SVG', 'MATH', 'KBD', 'VAR'
  ]);

  // 인라인 텍스트 태그 — 최신 SPA(Cloudflare 대시보드 등)는 본문을 <p> 대신
  // <span>으로 렌더링하고 그 span이 블록 형제(H1/DIV/svg) 옆에 놓이는 경우가 많다.
  // 이때 span 자신은 블록 태그가 아니고 부모 DIV는 "직접 텍스트 없음"으로 걸러져
  // 어느 규칙에도 걸리지 않으므로, 인라인 잎 요소도 수집 대상에 포함한다.
  const INLINE_TEXT_TAGS = new Set([
    'SPAN', 'A', 'LABEL', 'EM', 'STRONG', 'B', 'I',
    'SMALL', 'MARK', 'ABBR', 'CITE', 'Q', 'TIME'
  ]);

  // 콘텐츠 영역 셀렉터 — 구체적인 아티클 셀렉터 (우선)
  const CONTENT_AREA_SPECIFIC = [
    '.markdown-body',
    'article',
    '[role="article"]',
    '.post-content',
    '.entry-content',
    '.article-body',
    '.blog-post',
    '.prose',
    '.content-body'
  ].join(',');
  // 페이지 전체 컨테이너 (보조 fallback 전용 — GitHub 레포 파일 표 같은 UI 오수집 방지)
  const CONTENT_AREA_GENERIC = [
    'main',
    '#primary',
    '#content',
    '#main-content',
    '.main-content'
  ].join(',');

  // 요약용 수집 중에는 이미 번역문이 붙은 요소도 대상에 포함한다.
  // (번역 중복 방지용 "이미 번역됨" 건너뛰기가 요약 본문까지 비워 버리는 것을 막는다)
  let includeTranslated = false;
  function alreadyTranslated(el) {
    return !includeTranslated && !!el.querySelector('.hotdog-translation');
  }

  // 요소의 원문만 추출 — 내부에 삽입된 번역문/로딩 표시는 제외
  function getOriginalText(el) {
    if (!el.querySelector('.hotdog-translation, .hotdog-loading')) return el.textContent.trim();
    const clone = el.cloneNode(true);
    clone.querySelectorAll('.hotdog-translation, .hotdog-loading').forEach((n) => n.remove());
    return clone.textContent.trim();
  }

  const SUMMARY_MAX_CHARS = 12000;
  function collectSummaryText() {
    includeTranslated = true;
    let elements;
    try {
      elements = getTranslatableElements();
    } finally {
      includeTranslated = false;
    }
    let text = elements.map(getOriginalText).filter(Boolean).join('\n\n');
    if (text.length > SUMMARY_MAX_CHARS) text = text.slice(0, SUMMARY_MAX_CHARS) + '\n\n...[내용 축약됨]';
    return text;
  }

  // hasBlockChild 검사용 - 중첩된 블록 요소 감지 (UL/OL 래퍼 내부 LI 등)
  const BLOCK_DESCENDANT_SELECTOR = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,td,th,dt,dd,summary,caption';

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.action === 'translate') {
      handleTranslate(message.targetLang, message.engine, message.aiConfig)
        .then((result) => sendResponse({ success: true, count: result.count, subtitleCount: result.subtitleCount, busy: !!result.busy }))
        .catch((err) => {
          // 팝업이 닫혀 있어도 실패 원인이 보이도록 페이지에 토스트로 표시
          showErrorToast('번역 실패: ' + (err.message || '알 수 없는 오류'));
          sendResponse({ success: false, error: err.message });
        });
      return true;
    }
    if (message.action === 'remove') {
      removeTranslations();
      sendResponse({ success: true });
    }
    if (message.action === 'clearCache') {
      clearMemoryCache();
      sendResponse({ success: true });
    }
    if (message.action === 'setFabVisible') {
      fabVisible = message.visible !== false;
      applyFabVisibility();
      sendResponse({ success: true });
    }
    if (message.action === 'summarize') {
      const cached = summaryCacheGet(location.href);
      if (cached) {
        showSummaryCard(cached);
        sendResponse({ success: true, cached: true });
        return;
      }
      // 팝업에서 AI 호출 후 결과를 showSummaryCard로 표시
      sendResponse({ success: true, cached: false });
    }
    if (message.action === 'showSummaryCard') {
      summaryCacheSet(location.href, message.text);
      showSummaryCard(message.text);
      sendResponse({ success: true });
    }
    if (message.action === 'getSummaryText') {
      sendResponse({ success: true, text: collectSummaryText() });
    }
  });

  // 화면에서 보이지 않는 요소 감지 (sr-only/visually-hidden/clip-rect 등)
  function isVisuallyHidden(el) {
    if (el.hidden) return true;
    const cn = typeof el.className === 'string' ? el.className : '';
    if (/\b(sr-only|visually-hidden|visuallyhidden|screen-reader)\b/i.test(cn)) return true;
    if (/InternalVisuallyHidden|ScreenReaderHeading/.test(cn)) return true;
    // display:contents 래퍼는 자기 박스가 없어 rect가 0x0이지만 자식은 정상 렌더링된다.
    // 여기서 숨김으로 오판하면 하위 트리 전체가 REJECT되어 통째로 번역에서 빠진다.
    // (예: 반응형 레이아웃용 래퍼 — 모바일에서만 블록, PC에서는 display:contents)
    const view = el.ownerDocument.defaultView || window;
    if (el.getClientRects().length === 0 &&
        view.getComputedStyle(el).display === 'contents') return false;
    // 1x1 px 이하로 클리핑된 요소 (Primer/Bootstrap sr-only 패턴)
    const r = el.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1) return true;
    return false;
  }

  function collectBlockElements(root, elements, seen) {
    // root가 iframe 문서에 속할 수 있으므로 소유 문서 기준으로 워커를 만든다
    const walker = (root.ownerDocument || document).createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode(node) {
          if (SKIP_TAGS.has(node.tagName)) return NodeFilter.FILTER_REJECT;
          if (node.classList.contains('hotdog-translation')) return NodeFilter.FILTER_REJECT;
          // 내비게이션/푸터/버튼은 UI 크롬으로 간주하여 내부 탐색 중단
          if (node.closest?.('nav, footer, button, [role="navigation"], [role="button"]')) {
            return NodeFilter.FILTER_REJECT;
          }
          // 스크린리더 전용 숨김 요소는 번역하면 없던 텍스트가 나타나므로 제외
          if (isVisuallyHidden(node)) return NodeFilter.FILTER_REJECT;

          const isDiv = node.tagName === 'DIV';
          const isInline = INLINE_TEXT_TAGS.has(node.tagName);
          if (!BLOCK_TAGS.has(node.tagName) && !isDiv && !isInline) return NodeFilter.FILTER_SKIP;

          const text = node.textContent.trim();
          // DIV/인라인은 UI 파편 오수집 방지를 위해 더 엄격한 길이 기준
          const minLen = (isDiv || isInline) ? 15 : 2;
          if (text.length < minLen) return NodeFilter.FILTER_SKIP;

          // DIV는 자신의 직접 텍스트 노드가 있을 때만 수집 (버튼 그룹 등 자식 UI 래퍼 차단)
          if (isDiv) {
            let hasDirectText = false;
            for (const c of node.childNodes) {
              if (c.nodeType === 3 && c.textContent.trim().length >= 2) { hasDirectText = true; break; }
            }
            if (!hasDirectText) return NodeFilter.FILTER_SKIP;
          }

          // 인라인 요소는 조상이 이미 수집됐다면 중복 번역이 되므로 건너뛴다
          // (P 안의 SPAN, 직접 텍스트를 가진 DIV 안의 SPAN 등)
          if (isInline) {
            for (let p = node.parentElement; p; p = p.parentElement) {
              if (seen.has(p)) return NodeFilter.FILTER_SKIP;
            }
          }

          // 후손에 블록 요소가 있으면 건너뛰고 후손을 번역
          // DIV/인라인은 후손 DIV/버튼/폼 컨트롤까지 포함해서 검사 (UI 파편 오수집 방지)
          const descSelector = (isDiv || isInline)
            ? BLOCK_DESCENDANT_SELECTOR + ',div,button,[role="button"],form,select'
            : BLOCK_DESCENDANT_SELECTOR;
          if (node.querySelector(descSelector)) return NodeFilter.FILTER_SKIP;

          // 이미 번역된 요소 건너뛰기
          if (alreadyTranslated(node)) return NodeFilter.FILTER_SKIP;

          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    let node;
    while ((node = walker.nextNode())) {
      if (!seen.has(node)) {
        seen.add(node);
        elements.push(node);
      }
    }
  }

  // Gmail 전용: 이메일 제목, 본문 수집
  const GMAIL_SELECTORS = [
    'h2.hP',                    // 스레드 뷰 이메일 제목
    '.ha h2',                   // 스레드 뷰 이메일 제목 (대체)
    '.ii.gt',                   // 이메일 본문 컨테이너
    'span.bog',                 // 메일 목록 제목
    '.y2',                      // 메일 목록 미리보기 스니펫
  ];

  const GMAIL_BLOCK_TAGS = new Set([...BLOCK_TAGS, 'DIV']);

  function isGmail() {
    return location.hostname === 'mail.google.com';
  }

  function collectGmailElements(elements, seen) {
    for (const selector of GMAIL_SELECTORS) {
      for (const el of document.querySelectorAll(selector)) {
        if (seen.has(el)) continue;
        if (alreadyTranslated(el)) continue;
        const text = el.textContent.trim();
        if (text.length < 2) continue;

        // 이메일 본문 컨테이너는 내부 블록 요소를 개별 수집
        if (el.matches('.ii.gt')) {
          collectGmailBodyElements(el, elements, seen);
        } else if (el.matches('h2.hP') || el.matches('.ha h2')) {
          // Gmail 제목은 overflow:hidden으로 자식이 잘릴 수 있으므로
          // 래퍼 div를 형제로 삽입하고 래퍼를 번역 대상으로 등록
          const existingWrap = el.nextElementSibling;
          if (existingWrap && existingWrap.classList.contains('hotdog-gmail-subject-wrap')) {
            if (includeTranslated && !seen.has(existingWrap)) {
              seen.add(existingWrap);
              elements.push(existingWrap);
            }
            continue;
          }
          const wrap = document.createElement('div');
          wrap.className = 'hotdog-gmail-subject-wrap';
          const hiddenText = document.createElement('span');
          hiddenText.className = 'hotdog-gmail-subject-original';
          hiddenText.textContent = text;
          wrap.appendChild(hiddenText);
          el.parentNode.insertBefore(wrap, el.nextSibling);
          seen.add(wrap);
          elements.push(wrap);
        } else {
          seen.add(el);
          elements.push(el);
        }
      }
    }
  }

  function collectGmailBodyElements(root, elements, seen) {
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode(node) {
          if (SKIP_TAGS.has(node.tagName)) return NodeFilter.FILTER_REJECT;
          if (node.classList.contains('hotdog-translation')) return NodeFilter.FILTER_REJECT;
          if (!GMAIL_BLOCK_TAGS.has(node.tagName)) return NodeFilter.FILTER_SKIP;

          const text = node.textContent.trim();
          if (text.length < 2) return NodeFilter.FILTER_SKIP;

          const hasBlockChild = Array.from(node.children).some(
            (child) => GMAIL_BLOCK_TAGS.has(child.tagName)
          );
          if (hasBlockChild) return NodeFilter.FILTER_SKIP;

          if (alreadyTranslated(node)) return NodeFilter.FILTER_SKIP;

          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    let node;
    while ((node = walker.nextNode())) {
      if (!seen.has(node)) {
        seen.add(node);
        elements.push(node);
      }
    }
  }

  // YouTube 전용: 제목, 설명, 댓글, 답글 등 커스텀 요소 수집
  const YT_SELECTORS = [
    '#title h1 yt-formatted-string',              // 영상 제목
    'ytd-text-inline-expander .content',           // 영상 설명 (접힌/펼친)
    '#content-text',                               // 댓글 및 답글 본문
  ];

  function collectYouTubeElements(elements, seen) {
    for (const selector of YT_SELECTORS) {
      for (const el of document.querySelectorAll(selector)) {
        if (seen.has(el)) continue;
        if (alreadyTranslated(el)) continue;
        const text = el.textContent.trim();
        if (text.length < 2) continue;
        seen.add(el);
        elements.push(el);
      }
    }
  }

  function collectFromDocument(doc, elements, seen, bodyFallback) {
    const before = elements.length;

    // 1단계: 구체적인 아티클 영역(.markdown-body, article 등) 수집
    const specificAreas = doc.querySelectorAll(CONTENT_AREA_SPECIFIC);
    for (const area of specificAreas) {
      collectBlockElements(area, elements, seen);
    }

    const specificChars = elements.slice(before)
      .reduce((n, el) => n + el.textContent.trim().length, 0);
    const specificEnough = (elements.length - before) >= 5 && specificChars >= 500;

    // 2단계: 아티클 영역 밖의 독립 단락 및 제목 (GitHub About 설명, Reddit 게시글 제목 등)
    const mainEl = doc.querySelector('main, [role="main"]') || doc.body;
    if (!mainEl) return;
    const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
    for (const el of mainEl.querySelectorAll('p, h1, h2, h3, h4, h5, h6')) {
      if (seen.has(el)) continue;
      if (el.closest(CONTENT_AREA_SPECIFIC)) continue;
      if (el.closest('nav, footer, button, [role="navigation"]')) continue;
      if (isVisuallyHidden(el)) continue;
      const text = el.textContent.trim();
      const minLen = HEADING_TAGS.has(el.tagName) ? 2 : 20;
      if (text.length < minLen) continue;
      if (alreadyTranslated(el)) continue;
      seen.add(el);
      elements.push(el);
    }

    // 3단계: 구체 영역이 충분치 않으면 main/#content 등 일반 컨테이너까지 확장
    //         (GitHub 레포 파일 표 같은 UI는 specific이 충분할 때 건드리지 않음)
    if (!specificEnough) {
      for (const area of doc.querySelectorAll(CONTENT_AREA_GENERIC)) {
        collectBlockElements(area, elements, seen);
      }
      // main/#content 류 컨테이너가 없는 iframe 본문(srcdoc 상품설명 등)은 body 전체를 대상으로.
      // 최상위 문서에는 적용하지 않는다 — 기존 페이지 수집 결과를 그대로 유지하기 위함.
      if (bodyFallback && !doc.querySelector(CONTENT_AREA_GENERIC) && doc.body) {
        collectBlockElements(doc.body, elements, seen);
      }
    }
  }

  function getTranslatableElements() {
    const elements = [];
    const seen = new Set();

    // YouTube 페이지: 전용 셀렉터로 수집
    if (isYouTubeWatch()) {
      collectYouTubeElements(elements, seen);
      return elements;
    }

    // Gmail 페이지: 전용 셀렉터로 수집
    if (isGmail()) {
      collectGmailElements(elements, seen);
      return elements;
    }

    collectFromDocument(document, elements, seen, false);

    // 동일 출처 iframe 본문까지 확장.
    // 쇼핑몰 상품설명은 <iframe srcdoc>로 렌더링되는 경우가 많은데,
    // 콘텐츠 스크립트는 srcdoc/about:blank 프레임에 주입되지 않으므로
    // 상위 프레임에서 contentDocument를 직접 순회해야 한다.
    for (const doc of getSameOriginFrameDocs()) {
      injectFrameStyle(doc);
      collectFromDocument(doc, elements, seen, true);
    }

    return elements;
  }

  // 접근 가능한(동일 출처 · srcdoc · about:blank) iframe 문서 목록
  function getSameOriginFrameDocs() {
    const docs = [];
    for (const frame of document.querySelectorAll('iframe, frame')) {
      let doc = null;
      try {
        doc = frame.contentDocument;
      } catch {
        continue; // 교차 출처 — 접근 불가
      }
      if (!doc || !doc.body) continue;
      if (doc === document) continue;
      docs.push(doc);
    }
    return docs;
  }

  // content.css는 상위 문서에만 주입되므로 iframe 문서에는 최소 스타일을 직접 넣는다
  const FRAME_STYLE_ID = 'hotdog-frame-style';
  const FRAME_STYLE_CSS = [
    '.hotdog-translation{display:block;margin-top:.3em;font-style:normal;',
    'line-height:inherit;font-size:inherit;color:inherit;word-wrap:break-word;',
    'clear:both;grid-column:1/-1;}',
    '.hotdog-loading{display:block;margin-top:.3em;height:.9em;width:60%;',
    'border-radius:4px;background:#d0d0d0;overflow:hidden;}',
    '.hotdog-loading-shine{display:block;width:50%;height:100%;',
    'background:linear-gradient(90deg,transparent,rgba(255,255,255,.9),transparent);',
    'animation:hotdog-shimmer 1.2s ease-in-out infinite;}',
    '@keyframes hotdog-shimmer{0%{transform:translateX(-150%)}100%{transform:translateX(250%)}}'
  ].join('');

  function injectFrameStyle(doc) {
    if (doc.getElementById(FRAME_STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = FRAME_STYLE_ID;
    style.textContent = FRAME_STYLE_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }

  // 번역문이 추가되면 내용이 길어지므로, 높이가 고정된 iframe을 다시 맞춘다.
  // 원래 높이를 dataset에 남겨 번역 제거 시 그대로 되돌린다.
  function refitFrames() {
    for (const frame of document.querySelectorAll('iframe, frame')) {
      let doc = null;
      try {
        doc = frame.contentDocument;
      } catch {
        continue;
      }
      if (!doc || !doc.body) continue;

      const hasTranslation = !!doc.querySelector('.hotdog-translation, .hotdog-loading');
      if (hasTranslation) {
        // 인라인 height로 크기가 고정된 프레임만 조정 (레이아웃 개입 최소화)
        if (!frame.style.height && frame.dataset.hotdogOrigHeight === undefined) continue;
        if (frame.dataset.hotdogOrigHeight === undefined) {
          frame.dataset.hotdogOrigHeight = frame.style.height;
        }
        frame.style.height = doc.documentElement.scrollHeight + 'px';
      } else if (frame.dataset.hotdogOrigHeight !== undefined) {
        frame.style.height = frame.dataset.hotdogOrigHeight;
        delete frame.dataset.hotdogOrigHeight;
      }
    }
  }

  // 바이트 ~900자 기준으로 구두점/공백 경계에서 분할 위치 선택
  function findSplitIndex(text) {
    const mid = Math.floor(text.length / 2);
    const window = Math.floor(text.length / 4);
    // 중앙부에서 구두점 → 공백 순으로 근접 탐색
    for (const re of [/[.!?。！？]\s?/g, /[,、]\s?/g, /\s/g]) {
      let best = -1;
      let m;
      while ((m = re.exec(text))) {
        const end = m.index + m[0].length;
        if (Math.abs(end - mid) <= window && Math.abs(end - mid) < Math.abs(best - mid)) {
          best = end;
        }
      }
      if (best > 0) return best;
    }
    return mid;
  }

  async function translateTextGoogle(text, targetLang) {
    // 긴 텍스트는 분할 번역 (URL 길이 제한 ~2000자, 바이트 기준)
    if (encodeURIComponent(text).length > 1800) {
      const splitIdx = findSplitIndex(text);
      const part1 = text.slice(0, splitIdx);
      const part2 = text.slice(splitIdx);
      const [r1, r2] = await Promise.all([
        translateTextGoogle(part1, targetLang),
        translateTextGoogle(part2, targetLang),
      ]);
      return r1 + r2;
    }
    // Background service worker를 통해 CORS 우회
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ action: 'googleTranslate', text, targetLang }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else if (response?.success) {
          resolve(response.translated);
        } else {
          reject(new Error(response?.error || 'Translation failed'));
        }
      });
    });
  }

  const LANG_NAMES = {
    ko: 'Korean', en: 'English', ja: 'Japanese',
    'zh-CN': 'Simplified Chinese', 'zh-TW': 'Traditional Chinese',
    es: 'Spanish', fr: 'French', de: 'German',
    pt: 'Portuguese', vi: 'Vietnamese', th: 'Thai', ru: 'Russian',
  };

  async function translateTextWithAI(texts, targetLang, aiConfig) {
    const langName = LANG_NAMES[targetLang] || targetLang;
    const numbered = texts.map((t, i) => `[${i}] ${t}`).join('\n');

    // https 페이지 → http AI 서버 요청은 혼합 콘텐츠로 차단되므로
    // background 서비스워커를 경유해 호출한다.
    const resp = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({
        action: 'aiChat',
        endpoint: aiConfig.endpoint,
        model: aiConfig.model,
        apiKey: aiConfig.apiKey,
        messages: [
          {
            role: 'system',
            content: `You are a translator. Translate each numbered line to ${langName}. Output ONLY the translated lines in the same [N] format. Do not add any explanation.`,
          },
          { role: 'user', content: numbered },
        ],
      }, (r) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(r);
      });
    });

    if (!resp?.success) {
      const redacted = String(resp?.error || '알 수 없는 오류').slice(0, 200).replace(
        /sk-[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|gh[pous]_[A-Za-z0-9_]+|Bearer\s+\S+/gi,
        '[REDACTED]'
      );
      throw new Error(resp?.status ? `AI API error: ${resp.status} ${redacted}` : `AI 요청 실패: ${redacted}`);
    }

    const content = resp.content || '';

    const results = new Array(texts.length).fill('');
    // 모델이 [0], 0., (0), 0) 등 다양한 포맷으로 응답하더라도 파싱
    const numberedRe = /^\s*(?:\[(\d+)\]|\((\d+)\)|(\d+)[.)])\s*(.+)/;
    for (const line of content.split('\n')) {
      const match = line.match(numberedRe);
      if (match) {
        const idx = parseInt(match[1] || match[2] || match[3], 10);
        if (idx >= 0 && idx < texts.length) results[idx] = match[4].trim();
      }
    }
    return results;
  }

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
    loader.remove();
    if (el.tagName === 'LI') {
      // LI 내부 grid/flex 레이아웃을 무시하고 전체 너비로 표시
      translationEl.style.cssText = 'display:block!important;grid-column:1/-1!important;width:100%!important;';
      el.appendChild(translationEl);
    } else {
      // 원문 요소 내부에 삽입하여, 요소 자체의 margin-bottom이
      // 번역과 다음 단락 사이 간격을 자연스럽게 만들도록 한다.
      // (sibling으로 after() 삽입 시 margin collapsing으로 번역이 다음 단락에 붙어보임)
      el.appendChild(translationEl);
    }
    return true;
  }

  let isTranslating = false;
  async function handleTranslate(targetLang, engine, aiConfig) {
    // 번역이 진행 중일 때 다시 호출되면 중복 번역이 누적되므로 차단
    if (isTranslating) return { count: 0, subtitleCount: 0, busy: true };
    isTranslating = true;
    try {
    removeTranslations();
    syncFabUi();
    await loadCache();

    const elements = getTranslatableElements();
    const engineKey = engine === 'ai' && aiConfig ? `ai:${aiConfig.model}` : engine;

    const useAI = engine === 'ai' && aiConfig;
    // API Key는 선택 — Ollama/LM Studio 같은 로컬 서버는 키 없이 동작한다
    if (useAI && (!aiConfig.endpoint || !aiConfig.model)) {
      throw new Error('AI 설정(Endpoint, Model)을 입력해주세요.');
    }

    let translatedCount = 0;
    let cacheHits = 0;

    for (let i = 0; i < elements.length; i += BATCH_SIZE) {
      const batch = elements.slice(i, i + BATCH_SIZE);
      const texts = batch.map((el) => el.textContent.trim());
      const loaders = batch.map((el) => addLoading(el));

      // 캐시 히트 먼저 처리
      const uncachedIndices = [];
      for (let idx = 0; idx < batch.length; idx++) {
        const key = cacheKey(texts[idx], targetLang, engineKey);
        const cached = cacheGet(key);
        if (cached) {
          if (replaceWithTranslation(loaders[idx], batch[idx], cached, texts[idx])) translatedCount++;
          cacheHits++;
        } else {
          uncachedIndices.push(idx);
        }
      }

      if (uncachedIndices.length === 0) continue;

      if (useAI) {
        try {
          const uncachedTexts = uncachedIndices.map((idx) => texts[idx]);
          const results = await translateTextWithAI(uncachedTexts, targetLang, aiConfig);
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

    // 팝업·단축키·FAB 어느 경로로 번역했든 FAB이 "번역됨" 상태를 알도록 여기서 기록
    fabTranslated = true;
    return { count: translatedCount, subtitleCount: 0 };
    } finally {
      isTranslating = false;
      syncFabUi();
    }
  }

  let errorToastTimer = null;
  function showErrorToast(message) {
    document.querySelector('.hotdog-error-toast')?.remove();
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
    document.body.appendChild(toast);

    errorToastTimer = setTimeout(() => toast.remove(), 8000);
  }

  const TRANSLATION_NODE_SELECTOR =
    '.hotdog-translation, .hotdog-translation-wrap, .hotdog-loading, .hotdog-gmail-subject-wrap';

  function removeTranslations() {
    document.querySelector('.hotdog-error-toast')?.remove();
    document.querySelectorAll(TRANSLATION_NODE_SELECTOR).forEach((el) => el.remove());
    // iframe 본문에 삽입한 번역도 함께 제거하고 프레임 높이를 되돌린다
    for (const doc of getSameOriginFrameDocs()) {
      doc.querySelectorAll(TRANSLATION_NODE_SELECTOR).forEach((el) => el.remove());
    }
    refitFrames();
    // YouTube 자막 오버레이는 여기서 끄지 않는다 — 플레이어의 🌭 버튼이 따로 제어하며,
    // 페이지(댓글 등) 번역/제거가 보고 있던 자막까지 꺼 버리면 버튼 표시와도 어긋난다.
    if (translationHidden) {
      translationHidden = false;
      document.body.classList.remove('hotdog-hide-translation');
    }
    fabTranslated = false;
    syncFabUi();
  }

  // FAB의 모양·툴팁을 실제 상태(isTranslating / fabTranslated)에 맞춘다.
  // 상태를 바꾸는 곳이 FAB 클릭만이 아니라 팝업 메시지·단축키도 있으므로 한 곳에서 그린다.
  function syncFabUi() {
    if (!fabButton) return;
    fabButton.classList.toggle('hotdog-fab--loading', isTranslating);
    fabButton.classList.toggle('hotdog-fab--active', fabTranslated && !isTranslating);
    fabButton.title = isTranslating
      ? '번역 중...'
      : (fabTranslated ? '번역 제거 (Alt+Shift+T)' : '번역 (Alt+Shift+T)');
  }

  // ===== YouTube 자막 모듈 =====

  let subtitleSyncHandler = null;
  let subtitleSyncVideo = null;
  let subtitleOverlay = null;
  let ytSubtitleBtn = null;
  let ytSubtitleActive = false;
  // 오버레이를 끌 때마다 증가 — 진행 중인 자막 번역이 자신이 취소됐는지 판별하는 데 쓴다
  let subtitleSession = 0;

  function isYouTubeWatch() {
    return location.hostname.includes('youtube.com') && location.pathname === '/watch';
  }

  function getVideoId() {
    return new URLSearchParams(location.search).get('v');
  }

  /**
   * MAIN world의 youtube-main.js에 자막 데이터 요청.
   * CustomEvent로 통신하여 페이지 컨텍스트의 인증된 fetch를 활용.
   */
  function fetchSubtitlesFromMainWorld() {
    return new Promise((resolve) => {
      let settled = false;

      const handler = (e) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('hotdog-subs-result', handler);
        try { resolve(JSON.parse(e.detail)); }
        catch { resolve([]); }
      };
      document.addEventListener('hotdog-subs-result', handler);

      // MAIN world의 youtube-main.js에 요청 전송
      document.dispatchEvent(new CustomEvent('hotdog-fetch-subs'));

      setTimeout(() => {
        if (settled) return;
        settled = true;
        document.removeEventListener('hotdog-subs-result', handler);
        resolve([]);
      }, 15000);
    });
  }

  const SUB_BATCH = 30;
  const SUB_GOOGLE_CONCURRENCY = 5;

  // Google 자막 한 줄 번역 — 실패하면 잠시 뒤 한 번 더 시도하고, 끝내 실패하면 ''(미번역)
  async function translateSubtitleGoogle(text, targetLang) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return ((await translateTextGoogle(text, targetLang)) || '').trim();
      } catch {
        if (attempt === 0) await new Promise((r) => setTimeout(r, 500));
      }
    }
    return '';
  }

  // 자막 한 배치를 번역하고, 결과가 나오는 대로 onResult(배치 내 위치, 번역문)을 부른다.
  // 실패한 줄은 부르지 않는다.
  async function translateSubtitleBatch(batch, targetLang, useAI, aiConfig, isCancelled, onResult) {
    if (useAI) {
      const run = async (from, to) => {
        const results = await translateTextWithAI(batch.slice(from, to), targetLang, aiConfig);
        results.forEach((r, k) => { if (r) onResult(from + k, r); });
      };
      // 실패 시 배치를 절반으로 줄여 재시도
      try {
        await run(0, batch.length);
      } catch {
        const mid = Math.ceil(batch.length / 2);
        await run(0, mid).catch(() => {});
        if (!isCancelled()) await run(mid, batch.length).catch(() => {});
      }
      return;
    }
    // Google: 페이지 번역과 같이 동시 요청 수를 제한해 rate limit 회피.
    // 한 줄이 재시도로 늦어져도 나머지 줄은 먼저 화면에 반영되도록 줄 단위로 알린다.
    for (let j = 0; j < batch.length; j += SUB_GOOGLE_CONCURRENCY) {
      if (isCancelled()) break;
      await Promise.all(batch.slice(j, j + SUB_GOOGLE_CONCURRENCY).map(async (t, k) => {
        const r = await translateSubtitleGoogle(t, targetLang);
        if (r) onResult(j + k, r);
      }));
    }
  }

  // 자막 배열을 in-place로 점진적 번역 (오버레이는 이미 표시 중)
  // - isCancelled(): 자막을 끄거나 다른 영상으로 이동하면 true → 남은 요청을 보내지 않는다
  // - getTimeMs(): 현재 재생 위치. 매 배치마다 다시 읽어 "지금 보고 있는 곳"부터 번역한다
  //   (탐색하면 다음 배치부터 새 위치를 따라가고, 끝까지 가면 앞부분으로 돌아온다)
  async function translateSubtitlesInPlace(subtitles, targetLang, engine, aiConfig, isCancelled, getTimeMs) {
    const useAI = engine === 'ai' && aiConfig;
    const engineKey = useAI ? `ai:${aiConfig.model}` : engine;
    const keyOf = (idx) => cacheKey(subtitles[idx].text, targetLang, engineKey);
    const apply = (idx, translated) => {
      if (translated && translated !== subtitles[idx].text) {
        subtitles[idx].translatedText = translated;
        subtitles[idx]._translated = true;
      }
    };
    // 번역 결과가 도착하면 timeupdate를 기다리지 않고 바로 다시 그린다 (일시정지 중에도 갱신)
    const refresh = () => { if (!isCancelled() && subtitleSyncHandler) subtitleSyncHandler(); };

    // 캐시에 있는 줄은 즉시 반영 — 껐다 켜거나 같은 영상을 다시 볼 때 재요청하지 않는다
    await loadCache();
    const pending = new Set();
    for (let i = 0; i < subtitles.length; i++) {
      const cached = cacheGet(keyOf(i));
      if (cached) apply(i, cached);
      else pending.add(i);
    }
    refresh();

    const n = subtitles.length;
    let added = false;
    while (pending.size > 0 && !isCancelled()) {
      const timeMs = getTimeMs();
      let start = subtitles.findIndex((s) => s.endMs > timeMs);
      if (start < 0) start = 0;

      const batchIdx = [];
      for (let k = 0; k < n && batchIdx.length < SUB_BATCH; k++) {
        const idx = (start + k) % n;
        if (pending.has(idx)) batchIdx.push(idx);
      }

      // 실패한 줄도 pending에서 빼서 같은 줄을 무한 재시도하지 않는다
      for (const idx of batchIdx) pending.delete(idx);

      await translateSubtitleBatch(
        batchIdx.map((idx) => subtitles[idx].text), targetLang, useAI, aiConfig, isCancelled,
        (j, translated) => {
          const idx = batchIdx[j];
          transCache.set(keyOf(idx), translated);
          added = true;
          apply(idx, translated);
          refresh();
        }
      );
    }

    if (added) saveCache();
  }

  function createSubtitleOverlay() {
    stopSubtitleSync();

    const player = document.querySelector('.html5-video-player');
    if (!player) return null;

    const overlay = document.createElement('div');
    overlay.className = 'hotdog-subtitle-overlay';
    player.appendChild(overlay);
    subtitleOverlay = overlay;
    return overlay;
  }

  function startSubtitleSync(subtitles) {
    const video = document.querySelector('video');
    if (!video || !subtitleOverlay) return;

    subtitleSyncHandler = () => {
      const timeMs = video.currentTime * 1000;

      // 이진 탐색으로 현재 시간대 자막 검색
      let lo = 0, hi = subtitles.length - 1;
      let found = null;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (subtitles[mid].startMs <= timeMs && timeMs < subtitles[mid].endMs) {
          found = subtitles[mid];
          break;
        } else if (subtitles[mid].startMs > timeMs) {
          hi = mid - 1;
        } else {
          lo = mid + 1;
        }
      }

      if (found) {
        // startMs + 번역 여부로 키 생성 → 번역 완료 시 자동 갱신
        const key = found.startMs + (found._translated ? ':t' : '');
        if (subtitleOverlay.dataset.current !== key) {
          subtitleOverlay.innerHTML = '';
          const span = document.createElement('span');
          span.className = 'hotdog-subtitle-text';
          span.textContent = found.translatedText;
          subtitleOverlay.appendChild(span);
          subtitleOverlay.dataset.current = key;
        }
      } else if (subtitleOverlay.dataset.current) {
        subtitleOverlay.innerHTML = '';
        subtitleOverlay.dataset.current = '';
      }
    };

    video.addEventListener('timeupdate', subtitleSyncHandler);
    subtitleSyncVideo = video;
  }

  function stopSubtitleSync() {
    subtitleSession++;
    if (subtitleSyncHandler && subtitleSyncVideo) {
      subtitleSyncVideo.removeEventListener('timeupdate', subtitleSyncHandler);
    }
    subtitleSyncHandler = null;
    subtitleSyncVideo = null;
    if (subtitleOverlay) {
      subtitleOverlay.remove();
      subtitleOverlay = null;
    }
  }

  // 인접한 짧은 자막을 병합하여 번역 횟수 줄이기
  // (자동생성 자막은 1-3단어 세그먼트가 1000개 이상 될 수 있음)
  function mergeSubtitles(subs, maxGapMs = 2000, maxDurationMs = 10000) {
    if (subs.length === 0) return subs;
    const merged = [];
    let cur = { startMs: subs[0].startMs, endMs: subs[0].endMs, text: subs[0].text };

    for (let i = 1; i < subs.length; i++) {
      const gap = subs[i].startMs - cur.endMs;
      const duration = subs[i].endMs - cur.startMs;

      if (gap <= maxGapMs && duration <= maxDurationMs) {
        cur.text += ' ' + subs[i].text;
        cur.endMs = subs[i].endMs;
      } else {
        merged.push(cur);
        cur = { startMs: subs[i].startMs, endMs: subs[i].endMs, text: subs[i].text };
      }
    }
    merged.push(cur);
    return merged;
  }

  // 자막 사전 로딩 캐시
  let prefetchedSubs = null;
  let prefetchVideoId = null;

  async function prefetchSubtitles() {
    if (!isYouTubeWatch()) return;
    const vid = getVideoId();
    if (!vid || vid === prefetchVideoId) return;
    prefetchVideoId = vid;
    prefetchedSubs = null;

    try {
      const rawSubs = await fetchSubtitlesFromMainWorld();
      if (rawSubs.length > 0) {
        prefetchedSubs = rawSubs;
      }
    } catch {}
  }

  async function handleYouTubeSubtitles(targetLang, engine, aiConfig) {
    if (!isYouTubeWatch()) return 0;

    try {
      const videoId = getVideoId();
      let rawSubs;
      if (prefetchedSubs && prefetchVideoId === videoId) {
        rawSubs = prefetchedSubs;
      } else {
        rawSubs = await fetchSubtitlesFromMainWorld();
      }
      // 자막을 기다리는 동안 다른 영상으로 이동했다면 이전 영상 자막을 띄우지 않는다
      if (getVideoId() !== videoId) { return 0; }
      if (rawSubs.length === 0) { return 0; }

      const subtitles = mergeSubtitles(rawSubs);

      // 원본 텍스트로 초기화 → 즉시 표시
      for (const s of subtitles) s.translatedText = s.text;

      const overlay = createSubtitleOverlay();
      if (!overlay) { return 0; }

      // 오버레이 즉시 시작 (원본 영어 자막 먼저 표시)
      startSubtitleSync(subtitles);

      // 백그라운드에서 점진적 번역 (in-place 업데이트 → sync 핸들러가 자동 반영)
      // 이 오버레이가 꺼지면(세션 번호 변경) 번역도 멈춘다
      const session = subtitleSession;
      const video = subtitleSyncVideo;
      translateSubtitlesInPlace(
        subtitles, targetLang, engine, aiConfig,
        () => session !== subtitleSession,
        () => (video ? video.currentTime * 1000 : 0)
      ).catch(() => {});

      return subtitles.length;
    } catch {
      return 0;
    }
  }

  // ===== YouTube 플레이어 번역 버튼 =====

  const YT_ICON_DEFAULT = '<svg viewBox="0 0 36 36" width="36" height="36"><text x="14" y="18" text-anchor="middle" font-size="18">🌭</text></svg>';
  const YT_ICON_ACTIVE = '<svg viewBox="0 0 36 36" width="36" height="36"><text x="14" y="18" text-anchor="middle" font-size="18">🌭</text><circle cx="26" cy="8" r="4" fill="#ef4444"/></svg>';
  const YT_ICON_LOADING = '<svg viewBox="0 0 36 36" width="36" height="36"><text x="14" y="18" text-anchor="middle" font-size="18">🌭</text><g transform-origin="14 6"><animateTransform attributeName="transform" type="rotate" from="0 14 6" to="360 14 6" dur="1s" repeatCount="indefinite"/><text x="14" y="9" text-anchor="middle" font-size="8">♨️</text></g></svg>';

  // 컨트롤 바에서 hotdog 버튼 중복 제거 — 첫 번째만 남기고 나머지 삭제
  function dedupeYouTubeButtons() {
    const all = document.querySelectorAll('.hotdog-yt-btn');
    if (all.length <= 1) return;
    for (let i = 1; i < all.length; i++) all[i].remove();
    ytSubtitleBtn = all[0];
  }

  let ytButtonObserver = null;
  function ensureYouTubeButtonObserver() {
    if (ytButtonObserver || !document.body) return;
    ytButtonObserver = new MutationObserver((mutations) => {
      // hotdog 버튼 관련 변경일 때만 dedupe 실행 (영상 진행바 등 빈번한 갱신 비용 최소화)
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.classList?.contains('hotdog-yt-btn') || node.querySelector?.('.hotdog-yt-btn')) {
            dedupeYouTubeButtons();
            return;
          }
        }
      }
    });
    ytButtonObserver.observe(document.body, { childList: true, subtree: true });
  }

  function initYouTubeButton() {
    // SPA 라우팅 중 DOM 재구성으로 레퍼런스가 어긋나 중복 버튼이 남는 경우가 있어
    // 모든 인스턴스를 전체 쿼리로 제거한 뒤 새로 삽입
    document.querySelectorAll('.hotdog-yt-btn').forEach((el) => el.remove());
    ytSubtitleBtn = null;
    ytSubtitleActive = false;

    if (!isYouTubeWatch()) return;

    // YouTube는 레이아웃 변형에 따라 .ytp-right-controls / .ytp-right-controls-left 등을 사용
    const rightControls =
      document.querySelector('.ytp-right-controls-left') ||
      document.querySelector('.ytp-right-controls');
    if (!rightControls) return;

    // 동일 컨테이너에 이미 버튼이 있다면 재사용 (race guard)
    const existing = rightControls.querySelector('.hotdog-yt-btn');
    if (existing) {
      ytSubtitleBtn = existing;
      return;
    }

    const btn = document.createElement('button');
    btn.className = 'hotdog-yt-btn ytp-button';
    btn.innerHTML = YT_ICON_DEFAULT;
    btn.title = '자막 번역';
    btn.addEventListener('click', onYtBtnClick);
    rightControls.insertBefore(btn, rightControls.firstChild);
    ytSubtitleBtn = btn;

    ensureYouTubeButtonObserver();
  }

  function setYtButtonState(btn, state) {
    if (!btn) return;
    btn.innerHTML = state === 'active' ? YT_ICON_ACTIVE : (state === 'loading' ? YT_ICON_LOADING : YT_ICON_DEFAULT);
    btn.title = state === 'active' ? '자막 제거' : (state === 'loading' ? '번역 중...' : '자막 번역');
    btn.classList.toggle('hotdog-yt-btn--active', state === 'active');
    btn.disabled = state === 'loading';
  }

  async function onYtBtnClick() {
    // 기다리는 동안 SPA 이동으로 ytSubtitleBtn이 교체/제거될 수 있으므로 클릭된 버튼을 붙잡아 둔다
    const btn = ytSubtitleBtn;
    if (!btn) return;

    if (ytSubtitleActive) {
      stopSubtitleSync();
      ytSubtitleActive = false;
      setYtButtonState(btn, 'idle');
      return;
    }

    const settings = await getStoredSettings();
    const targetLang = settings.targetLang || 'ko';
    const { engine, aiConfig } = parseEngine(settings);

    setYtButtonState(btn, 'loading');

    let count = 0;
    try {
      count = await handleYouTubeSubtitles(targetLang, engine, aiConfig);
    } catch {}

    // 그 사이 다른 영상으로 이동해 버튼이 새로 만들어졌다면 새 버튼 상태는 건드리지 않는다
    if (btn !== ytSubtitleBtn) return;

    if (count > 0) {
      ytSubtitleActive = true;
      setYtButtonState(btn, 'active');
    } else {
      setYtButtonState(btn, 'idle');
      btn.title = '자막 없음';
      setTimeout(() => {
        if (btn === ytSubtitleBtn && !ytSubtitleActive) btn.title = '자막 번역';
      }, 2000);
    }
  }

  // YouTube SPA 네비게이션 시 자막 오버레이 자동 제거 + 버튼 재생성 + 사전 로딩
  document.addEventListener('yt-navigate-finish', () => {
    stopSubtitleSync();
    prefetchedSubs = null;
    prefetchVideoId = null;
    setTimeout(() => {
      initYouTubeButton();
      prefetchSubtitles();
    }, 1000);
  });

  // 최초 로드 시 버튼 생성 + 사전 로딩
  if (isYouTubeWatch()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => setTimeout(() => {
        initYouTubeButton();
        prefetchSubtitles();
      }, 1000));
    } else {
      setTimeout(() => {
        initYouTubeButton();
        prefetchSubtitles();
      }, 1000);
    }
  }

  // ===== 플로팅 번역 버튼 (FAB) =====

  let fabTranslated = false;
  let fabButton = null;
  let translationHidden = false;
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

  function getStoredSettings() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['targetLang', 'engine', 'aiServers'], resolve);
    });
  }

  function parseEngine(settings) {
    let engine = settings.engine || 'google';
    let aiConfig = null;

    if (engine.startsWith('ai:')) {
      const serverId = engine.slice(3);
      const server = (settings.aiServers || []).find((s) => s.id === serverId);
      if (server) {
        engine = 'ai';
        aiConfig = {
          endpoint: server.endpoint.replace(/\/+$/, ''),
          model: server.model,
          apiKey: server.apiKey,
        };
      } else {
        engine = 'google';
      }
    }

    return { engine, aiConfig };
  }

  // 캡처용: FAB을 잠시 숨겼다가 다시 보이게 한다
  let captureHideTimer = null;
  function hideFabForCapture(durationMs = 3000) {
    const container = document.querySelector('.hotdog-fab-container');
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
  function applyFabVisibility() {
    const container = document.querySelector('.hotdog-fab-container');
    if (!container) return;
    container.classList.toggle('hotdog-fab-hidden', !fabVisible || isFabHiddenSite());
  }

  function initFab() {
    if (document.querySelector('.hotdog-fab-container')) return;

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
          try {
            chrome.storage.local.set({
              fabBottomRatio: bottomPx / window.innerHeight,
              fabRightRatio: rightPx / window.innerWidth,
            });
          } catch {}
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
      if (isTranslating) return;

      // 상태 표시(로딩/활성/툴팁)는 handleTranslate·removeTranslations가 syncFabUi로 갱신한다
      if (fabTranslated) {
        removeTranslations();
        return;
      }

      try {
        const settings = await getStoredSettings();
        const targetLang = settings.targetLang || 'ko';
        const { engine, aiConfig } = parseEngine(settings);

        await handleTranslate(targetLang, engine, aiConfig);
      } catch (err) {
        // title만 바꾸면 원인이 보이지 않으므로 팝업 경로와 동일하게 토스트로 표시
        showErrorToast('번역 실패: ' + (err.message || '알 수 없는 오류'));
        fab.title = err.message || '번역 실패';
        setTimeout(() => { if (!isTranslating && !fabTranslated) syncFabUi(); }, 3000);
      }
    });

    // summaryCache는 모듈 스코프에서 선언됨

    // 요약 버튼
    const fabSummary = document.createElement('button');
    fabSummary.className = 'hotdog-fab hotdog-fab-summary';
    fabSummary.innerHTML = '📋';
    fabSummary.title = '페이지 요약';
    fabSummary.addEventListener('click', async () => {
      const card = document.querySelector('.hotdog-summary-card');
      if (card) { card.remove(); return; }

      // 캐시 히트 시 즉시 표시
      const cacheUrl = location.href;
      const cached = summaryCacheGet(cacheUrl);
      if (cached) {
        showSummaryCard(cached);
        return;
      }

      const settings = await getStoredSettings();
      const { engine, aiConfig } = parseEngine(settings);

      if (engine !== 'ai' || !aiConfig) {
        showSummaryCard('AI 서버를 설정해야 요약 기능을 사용할 수 있습니다.');
        return;
      }

      fabSummary.classList.add('hotdog-fab--loading');
      fabSummary.title = '요약 중...';

      try {
        const text = collectSummaryText();

        if (text.trim().length < 10) throw new Error('요약할 텍스트가 부족합니다.');

        const targetLang = settings.targetLang || 'ko';
        const langName = LANG_NAMES[targetLang] || targetLang;

        const resp = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({
            action: 'aiChat',
            endpoint: aiConfig.endpoint,
            model: aiConfig.model,
            apiKey: aiConfig.apiKey,
            messages: [
              { role: 'system', content: `You are a summarizer. Summarize the following page content concisely in ${langName}. Format your response in markdown: use "- " for bullet points, "**bold**" for emphasis, and "## " for section headers if needed. Be specific, not generic.` },
              { role: 'user', content: text },
            ],
          }, (r) => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else resolve(r);
          });
        });

        if (!resp?.success) throw new Error(resp?.status ? `AI API error: ${resp.status}` : (resp?.error || 'AI 요청 실패'));
        const summary = resp.content || '요약 결과 없음';
        summaryCacheSet(cacheUrl, summary);
        showSummaryCard(summary);
      } catch (err) {
        showSummaryCard('요약 실패: ' + (err.message || '알 수 없는 오류'));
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
      chrome.storage.local.get('captureHideSec', (data) => {
        const sec = typeof data.captureHideSec === 'number' ? data.captureHideSec : 3;
        hideFabForCapture(sec * 1000);
      });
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
    document.body.appendChild(fabContainer);

    // 저장된 표시 여부·위치 복원 (위치는 뷰포트 크기 대비 비율로 저장되어 있음)
    try {
      chrome.storage.local.get(['fabBottomRatio', 'fabRightRatio', 'fabVisible'], (data) => {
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
      });
    } catch {}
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
    let card = document.querySelector('.hotdog-summary-card');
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
      document.body.appendChild(tooltip);
      setTimeout(() => tooltip.remove(), 1200);
    });
    document.body.appendChild(card);
  }

  // ===== 선택 번역 (드래그 → 툴팁) =====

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
    document.body.appendChild(tip);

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
    const settings = await getStoredSettings();
    const targetLang = settings.targetLang || 'ko';
    const { engine, aiConfig } = parseEngine(settings);
    const engineKey = engine === 'ai' && aiConfig ? `ai:${aiConfig.model}` : engine;

    const key = cacheKey(text, targetLang, engineKey);
    const cached = transCache.get(key);
    if (cached) return cached;

    let translated = '';
    if (engine === 'ai' && aiConfig) {
      if (!aiConfig.endpoint || !aiConfig.model) {
        throw new Error('AI 설정이 완료되지 않았습니다.');
      }
      const results = await translateTextWithAI([text], targetLang, aiConfig);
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
      const t = e.target;
      if (t && t.closest && t.closest(
        '.hotdog-fab-container, .hotdog-summary-card, .hotdog-selection-tooltip'
      )) return;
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
      if (e.target && e.target.closest && e.target.closest('.hotdog-selection-tooltip')) return;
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

  // ===== 단축키 =====

  function toggleTranslationVisibility() {
    translationHidden = !translationHidden;
    document.body.classList.toggle('hotdog-hide-translation', translationHidden);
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

  function initExtras() {
    initFab();
    initSelectionTranslation();
    initKeyboardShortcuts();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initExtras);
  } else {
    initExtras();
  }
})();
