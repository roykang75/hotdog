// YouTube MAIN world 스크립트 (document_start)
// YouTube 플레이어의 자막 네트워크 요청을 인터셉트하여 데이터 캡처

(() => {
  if (window.__hotdogMainLoaded) return;
  window.__hotdogMainLoaded = true;

  let capturedSubtitleData = null;

  // SPA 네비게이션 시 캡처 초기화 + ytInitialPlayerResponse 갱신 대기
  document.addEventListener('yt-navigate-finish', () => {
    capturedSubtitleData = null;
    setTimeout(() => {
      const player = document.getElementById('movie_player');
      if (player?.getPlayerResponse) {
        window.__hotdogPlayerResponse = player.getPlayerResponse();
      }
    }, 2000);
  });

  // timedtext URL 중 JSON/SRV3 파서블 포맷만 캡처하도록 제한
  // (type=list 는 트랙 목록이고, fmt 미지정/vtt 는 파서블하지 않은 경우가 있어 덮어쓰기 방지)
  function isCaptureableSubtitleUrl(url) {
    if (!url || !url.includes('timedtext')) return false;
    if (url.includes('type=list')) return false;
    return url.includes('fmt=json3') || url.includes('fmt=srv3');
  }

  // --- fetch 인터셉트 --- URL 필터를 먼저 평가해 non-timedtext 요청 비용 최소화
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const url = (typeof args[0] === 'string' ? args[0] : args[0]?.url) || '';
    const capture = isCaptureableSubtitleUrl(url);
    const response = await originalFetch.apply(this, args);
    if (!capture) return response;
    try {
      const text = await response.clone().text();
      if (text && text.length > 0) capturedSubtitleData = text;
    } catch { /* clone/read 실패는 무시 */ }
    return response;
  };

  // --- XMLHttpRequest 인터셉트 --- 동일 XHR 재사용 시 listener 중복 등록 방지
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__hotdogUrl = typeof url === 'string' ? url : '';
    this.__hotdogListenerAttached = false;
    return origOpen.call(this, method, url, ...rest);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    if (!this.__hotdogListenerAttached && isCaptureableSubtitleUrl(this.__hotdogUrl)) {
      this.__hotdogListenerAttached = true;
      this.addEventListener('load', function () {
        if (this.responseText && this.responseText.length > 0) {
          capturedSubtitleData = this.responseText;
        }
      });
    }
    return origSend.call(this, ...args);
  };

  function decodeEntities(s) {
    return s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&amp;/g, '&');
  }

  // 자막 응답 본문 → [{ startMs, endMs, text }]
  // json3(JSON) 우선, 실패하면 XML 두 형식을 regex로 읽는다.
  // (DOMParser는 YouTube의 Trusted Types 정책에 의해 차단되므로 regex 사용.
  //  한계: 속성 값에 escape되지 않은 '<'/'>' 가 있으면 매칭이 깨져 데이터가 누락될 수 있으나 XSS 위험은 없음)
  function parseSubtitleText(text) {
    const subs = [];
    try {
      const data = JSON.parse(text);
      for (const ev of data.events || []) {
        if (!ev.segs) continue;
        const t = ev.segs
          .map((s) => s.utf8 || '')
          .join('')
          .trim();
        if (!t || t === '\n') continue;
        subs.push({ startMs: ev.tStartMs, endMs: ev.tStartMs + (ev.dDurationMs || 0), text: t });
      }
      return subs;
    } catch { /* JSON이 아니면 XML로 시도 */ }

    // srv1: <text start="초" dur="초">…</text>
    const srv1 = /<text[^>]*start="([\d.]+)"[^>]*dur="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
    let match;
    while ((match = srv1.exec(text)) !== null) {
      const s = parseFloat(match[1]) * 1000;
      const d = parseFloat(match[2]) * 1000;
      const t = decodeEntities(match[3]).trim();
      if (t) subs.push({ startMs: s, endMs: s + d, text: t });
    }
    if (subs.length > 0) return subs;

    // srv3: <p t="밀리초" d="밀리초">…<s>단어</s>…</p> (속성 순서 무관, 내부 <s> 태그 제거)
    const srv3 = /<p\b([^>]*)>([\s\S]*?)<\/p>/g;
    while ((match = srv3.exec(text)) !== null) {
      const tAttr = match[1].match(/\bt="(\d+)"/);
      if (!tAttr) continue;
      const dAttr = match[1].match(/\bd="(\d+)"/);
      const s = parseInt(tAttr[1], 10);
      const d = dAttr ? parseInt(dAttr[1], 10) : 0;
      const t = decodeEntities(match[2].replace(/<[^>]+>/g, '')).trim();
      if (t) subs.push({ startMs: s, endMs: s + d, text: t });
    }
    return subs;
  }

  // --- 자막 본문 확보 ---
  // 순서: ① 플레이어가 이미 받아 간 자막(인터셉트로 캡처) → ② 트랙 URL 직접 fetch
  //       → ③ 자막 트랙을 켜서 플레이어가 요청하게 만든 뒤 캡처

  // 여러 소스에서 캡션 트랙 목록을 찾는다 (SPA 이동 직후에는 소스마다 갱신 시점이 다르다)
  function getCaptionTracks(player) {
    const sources = [
      player.getPlayerResponse?.(),
      window.__hotdogPlayerResponse,
      window.ytInitialPlayerResponse,
    ];
    for (const pr of sources) {
      const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (tracks?.length > 0) return tracks;
    }
    return [];
  }

  // ② 트랙 URL을 직접 fetch. ASR(자동생성) 자막은 직접 fetch 시 빈 응답이라 건너뛴다.
  async function fetchTrackDirect(tracks) {
    try {
      if (tracks.length === 0) return null;
      const track = tracks.find((t) => t.kind !== 'asr') || tracks[0];
      if (track.kind === 'asr') return null;

      const url = track.baseUrl + (track.baseUrl.includes('?') ? '&' : '?') + 'fmt=json3';
      const resp = await originalFetch(url);
      if (!resp.ok) return null;
      return (await resp.text()) || null;
    } catch {
      return null;
    }
  }

  // ③ captions 모듈을 로드하고 트랙을 켜서 플레이어가 자막을 요청하게 한 뒤, 인터셉트로 받는다.
  async function captureByActivatingTrack(player, tracks) {
    if (!player.loadModule) return null;
    player.loadModule('captions');

    for (let attempt = 0; attempt < 8; attempt++) {
      await new Promise((r) => setTimeout(r, attempt === 0 ? 300 : 800));

      if (capturedSubtitleData) {
        // 켜 둔 자막을 다시 끈다 (사용자가 CC를 켠 것이 아니므로)
        try { player.unloadModule('captions'); } catch {}
        return capturedSubtitleData;
      }

      // 트랙 활성화 시도 (플레이어의 tracklist 우선, 없으면 playerResponse의 트랙)
      const tracklist = player.getOption?.('captions', 'tracklist');
      const trackToSet = tracklist?.[0] || (tracks[0] ? { languageCode: tracks[0].languageCode } : null);
      if (trackToSet) {
        try {
          player.setOption('captions', 'track', trackToSet);
          // YouTube 자체 자막 표시 즉시 숨김
          const captionWindow = document.querySelector('.ytp-caption-window-container');
          if (captionWindow) captionWindow.style.display = 'none';
        } catch {}
      }
    }
    return null;
  }

  async function loadSubtitleText() {
    if (capturedSubtitleData) return capturedSubtitleData; // ①
    const player = document.getElementById('movie_player');
    if (!player) return null;
    const tracks = getCaptionTracks(player);
    return (await fetchTrackDirect(tracks)) || (await captureByActivatingTrack(player, tracks));
  }

  // --- Content script 요청 처리 ---
  document.addEventListener('hotdog-fetch-subs', async () => {
    let subs = [];
    try {
      const text = await loadSubtitleText();
      if (text && text.trim()) subs = parseSubtitleText(text);
    } catch { /* 실패하면 빈 목록으로 응답 */ }
    document.dispatchEvent(new CustomEvent('hotdog-subs-result', { detail: JSON.stringify(subs) }));
  });
})();
