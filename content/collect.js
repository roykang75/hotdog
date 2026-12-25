// 번역·요약 대상 요소 수집 (일반 페이지 / 사이트 전용 수집기 / 동일 출처 iframe)
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('collect')) return;
  H.loaded.add('collect');

  const {
    isYouTubeWatch,
  } = H.imports;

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

  // 화면에서 보이지 않는 요소 감지 (sr-only/visually-hidden/clip-rect 등)
  function isVisuallyHidden(el) {
    if (el.hidden) return true;
    const cn = typeof el.className === 'string' ? el.className : '';
    if (/\b(sr-only|visually-hidden|visuallyhidden|screen-reader)\b/i.test(cn)) return true;
    if (/InternalVisuallyHidden|ScreenReaderHeading/.test(cn)) return true;
    // 스크린리더 전용 커스텀 엘리먼트 (Reddit의 <faceplate-screen-reader-content> 등 —
    // 숨김 스타일이 Shadow DOM 안에 있어 클래스로는 알 수 없다)
    if (/SCREEN-READER|VISUALLY-HIDDEN|SR-ONLY/.test(el.tagName)) return true;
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

  const HAS_LETTER = /\p{L}/u;

  // 문장이 아니라 식별자인 한 덩어리 글자 (u/someone, @handle, example.com/path, snake_case_name)
  // — 번역할 것이 없고, 번역기가 억지로 옮기면 이름이 바뀐다
  function isIdentifierLike(text) {
    return /^[\x21-\x7E]+$/.test(text) && /[\/@_:#\\]|\w\.\w/.test(text);
  }

  const TAG_LABEL_SELECTOR = '.tags, .tag, .tag-list, .taglist, [rel~="tag"]';

  // 띄어쓰기로 낱말을 나누는 글은 글자 있는 낱말이 셋 이상이어야 문장으로 본다.
  // 띄어쓰기 없이 쓰는 글(일본어·중국어·태국어 등)은 길이 기준만으로 충분하다.
  const UNSPACED_SCRIPT = /[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff]/;
  function looksLikeSentence(text) {
    if (UNSPACED_SCRIPT.test(text)) return true;
    return text.split(/\s+/).filter((word) => HAS_LETTER.test(word)).length >= 3;
  }

  // 글자가 전부 링크 안에 있는 요소라면 그 링크 수, 아니면 0.
  // 링크만 늘어선 묶음(상단 메뉴, 태그 목록, 이동 경로)을 가려내는 데 쓴다.
  const countLetters = (text) => (text.match(/\p{L}/gu) || []).length;
  function linkOnlyCount(el) {
    if (el.tagName === 'A') return 0;
    const links = el.querySelectorAll('a');
    if (links.length === 0) return 0;
    let linkLetters = 0;
    for (const link of links) linkLetters += countLetters(link.textContent);
    return linkLetters >= countLetters(el.textContent) ? links.length : 0;
  }

  // 요소에서 화면에 보이는 본문 글자만 모은다.
  // 스크린리더 전용 후손, 버튼, 툴팁 안의 글자는 뺀다 — 사용자가 읽는 본문이 아니다.
  const NON_CONTENT_SELECTOR = 'button, [role="button"], [role="tooltip"], .hotdog-translation, .hotdog-loading';
  function visibleText(el) {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let out = '';
    let textNode;
    while ((textNode = walker.nextNode())) {
      if (!textNode.nodeValue.trim()) continue;
      let skip = false;
      for (let p = textNode.parentElement; p && p !== el; p = p.parentElement) {
        if (p.matches(NON_CONTENT_SELECTOR) || isVisuallyHidden(p)) { skip = true; break; }
      }
      if (!skip) out += textNode.nodeValue + ' ';
    }
    return out.trim();
  }

  // wholePage: 컨테이너를 찾지 못해 본문 전체를 훑는 경우 — 메뉴·로그인 같은 UI 조각이
  //            함께 들어오므로 조금 더 엄격하게 거른다.
  function collectBlockElements(root, elements, seen, { wholePage = false } = {}) {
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
          // 태그·분류 표시도 UI다 (글 목록의 "security", "programming" 같은 꼬리표)
          if (node.matches(TAG_LABEL_SELECTOR)) return NodeFilter.FILTER_REJECT;
          // 스크린리더 전용 숨김 요소는 번역하면 없던 텍스트가 나타나므로 제외
          if (isVisuallyHidden(node)) return NodeFilter.FILTER_REJECT;

          const isDiv = node.tagName === 'DIV';
          const isInline = INLINE_TEXT_TAGS.has(node.tagName);
          if (!BLOCK_TAGS.has(node.tagName) && !isDiv && !isInline) return NodeFilter.FILTER_SKIP;

          const text = node.textContent.trim();
          // DIV/인라인은 UI 파편 오수집 방지를 위해 더 엄격한 길이 기준
          // 접기 제목(SUMMARY)도 짧으면 문장이 아니라 여닫는 버튼의 이름이다 ("caches", "more")
          const minLen = (isDiv || isInline || node.tagName === 'SUMMARY') ? 15 : 2;
          if (text.length < minLen) return NodeFilter.FILTER_SKIP;
          // 인라인 요소는 문장일 때만 번역한다. 번역문은 블록으로 붙기 때문에, 한 줄에 나란히 놓인
          // 조각("| 18 comments", "via someone")을 번역하면 그 줄이 중간에서 끊어진다.
          if (isInline && !looksLikeSentence(text)) return NodeFilter.FILTER_SKIP;
          // 글자가 하나도 없는 조각(순번 "1.", 숫자·기호뿐인 칸)은 번역할 것이 없다
          if (!HAS_LETTER.test(text)) return NodeFilter.FILTER_SKIP;
          if (isIdentifierLike(text)) return NodeFilter.FILTER_SKIP;

          // DIV는 자신의 직접 텍스트 노드가 있을 때만 수집 (버튼 그룹 등 자식 UI 래퍼 차단)
          if (isDiv) {
            let hasDirectText = false;
            for (const c of node.childNodes) {
              if (c.nodeType === 3 && c.textContent.trim().length >= 2) { hasDirectText = true; break; }
            }
            if (!hasDirectText) return NodeFilter.FILTER_SKIP;
          }

          // 인라인 요소와 DIV는 조상이 이미 수집됐다면 중복 번역이 되므로 건너뛴다
          // (P 안의 SPAN, 직접 텍스트를 가진 DIV 안의 SPAN, 표 칸(TD) 안의 글자 있는 DIV 등.
          //  블록 태그는 후손에 블록이 있으면 스스로 건너뛰지만 DIV는 그 검사 대상이 아니라서,
          //  TD를 수집한 뒤 그 안의 DIV를 또 수집하면 같은 번역문이 두 번 붙는다)
          if (isInline || isDiv) {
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

          // 보이는 본문 글자가 없거나(카드 전체를 덮는 링크 — 번역문만 엉뚱한 자리에 나타난다),
          // 보이는 것이 식별자뿐인 요소(주소 옆에 숨은 안내 글자가 딸린 칸)는 번역하지 않는다.
          // (비용이 있어 마지막에 검사)
          const shown = visibleText(node);
          if (!HAS_LETTER.test(shown) || isIdentifierLike(shown)) return NodeFilter.FILTER_SKIP;

          // 링크만 셋 이상 늘어선 묶음은 본문이 아니라 메뉴다 (new | past | comments …)
          const linkOnly = linkOnlyCount(node);
          if (linkOnly >= 3) return NodeFilter.FILTER_SKIP;
          // 본문 전체를 훑을 때는 짧은 링크 하나뿐인 칸(login 등)도 UI로 본다
          if (wholePage && linkOnly >= 1 && text.length < 15) return NodeFilter.FILTER_SKIP;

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

  // 사이트 전용 수집기 — 새 사이트를 지원하려면 { name, match, collect }를 추가한다.
  // 어느 것도 해당하지 않으면 일반 페이지 수집(collectFromDocument)을 쓴다.
  const SITE_COLLECTORS = [
    { name: 'youtube', match: isYouTubeWatch, collect: collectYouTubeElements },
    { name: 'gmail', match: isGmail, collect: collectGmailElements },
  ];

  function getTranslatableElements() {
    const elements = [];
    const seen = new Set();

    // 전용 수집기가 있는 사이트는 그것만 사용한다
    const site = SITE_COLLECTORS.find((s) => s.match());
    if (site) {
      site.collect(elements, seen);
      return elements;
    }

    collectFromDocument(document, elements, seen, false);

    // article·main·#content 같은 컨테이너도, 문단·제목 태그도 없는 페이지(표로만 짠 옛 레이아웃 등)는
    // 위에서 아무것도 잡히지 않는다. 그때만 본문 전체를 대상으로 넓힌다 — 하나라도 잡힌 페이지의
    // 수집 결과는 그대로다.
    if (elements.length === 0 && document.body) {
      collectBlockElements(document.body, elements, seen, { wholePage: true });
    }

    // 화면에 놓인 순서대로 번역한다. 위 수집은 "아티클 영역 → 그 밖의 문단" 순이라, 그대로 두면
    // 글 본문이 댓글 수백 개 뒤로 밀려 맨 나중에 번역된다 (Reddit: 댓글은 article, 본문은 그 밖의 <p>).
    elements.sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });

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

  Object.assign(H, {
    getTranslatableElements, getSameOriginFrameDocs, refitFrames,
    collectSummaryText, getOriginalText, isVisuallyHidden,
  });
})();
