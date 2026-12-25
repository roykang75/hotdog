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
  // ①②는 플레이어를 건드리지 않는다. ③은 플레이어의 자막을 잠깐 켜므로 요청이 허락할 때만 쓴다.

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

  // 지금 보고 있는 영상에 자막 트랙이 하나도 없다고 확신할 수 있는지.
  // 플레이어 응답이 현재 주소의 영상 것일 때만 믿는다 (SPA 이동 직후에는 이전 영상 응답이 남아 있을 수 있다).
  function hasNoCaptionTracks(player) {
    const pr = player.getPlayerResponse?.();
    const videoId = new URLSearchParams(location.search).get('v');
    if (!pr || !videoId || pr.videoDetails?.videoId !== videoId) return false;
    return !(pr.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length > 0);
  }

  // ③ 자막 트랙을 켜서 플레이어가 자막을 요청하게 한 뒤, 인터셉트로 받는다.
  //    켜 둔 동안 YouTube 자막이 화면에 그려지지 않도록, 켜기 전에 플레이어에 표시를 달아
  //    CSS(content.css의 .hotdog-capturing)로 자막 창을 숨기고, 끝나면 반드시 원래대로 돌린다.
  let activating = null; // 진행 중인 ③ — 겹쳐 요청되면 같은 결과를 함께 기다린다
  function captureByActivatingTrack(player, tracks) {
    if (!activating) {
      activating = runTrackActivation(player, tracks).finally(() => { activating = null; });
    }
    return activating;
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // YouTube는 자막 트랙을 켜면 "자막 켬"과 언어를 사용자 설정으로 저장한다
  // (localStorage의 yt-player-caption-persistence 등). 우리가 잠깐 켠 것이 저장되면
  // 새로고침했을 때 YouTube 자막이 켜진 채로 뜨므로, 켜기 전 값을 떠 두었다가 그대로 되돌린다.
  const CAPTION_PREF_PREFIX = 'yt-player-caption';
  function snapshotCaptionPrefs() {
    return [localStorage, sessionStorage].map((storage) => {
      const saved = {};
      try {
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key.startsWith(CAPTION_PREF_PREFIX)) saved[key] = storage.getItem(key);
        }
      } catch { /* 저장소 접근이 막힌 경우 */ }
      return { storage, saved };
    });
  }

  function restoreCaptionPrefs(snapshot) {
    for (const { storage, saved } of snapshot) {
      try {
        const current = [];
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key.startsWith(CAPTION_PREF_PREFIX)) current.push(key);
        }
        for (const key of current) if (!(key in saved)) storage.removeItem(key); // 우리가 켜면서 새로 생긴 값
        for (const [key, value] of Object.entries(saved)) {
          if (storage.getItem(key) !== value) storage.setItem(key, value);
        }
      } catch { /* 되돌리지 못해도 자막 수신 결과에는 영향이 없다 */ }
    }
  }

  async function runTrackActivation(player, tracks) {
    if (!player.loadModule) return null;

    // 사용자가 이미 자막(CC)을 켜 두었다면 플레이어가 곧 자막을 받아 온다 — 아무것도 건드리지 않고 기다린다
    const ccButton = document.querySelector('.ytp-subtitles-button');
    if (ccButton?.getAttribute('aria-pressed') === 'true') {
      for (let attempt = 0; attempt < 8 && !capturedSubtitleData; attempt++) await wait(400);
      return capturedSubtitleData;
    }

    const captionPrefs = snapshotCaptionPrefs();
    player.classList.add('hotdog-capturing'); // 켜기 전에 먼저 숨긴다
    try {
      player.loadModule('captions');
      for (let attempt = 0; attempt < 8; attempt++) {
        await wait(attempt === 0 ? 300 : 800);
        if (capturedSubtitleData) return capturedSubtitleData;

        // 트랙 활성화 시도 (플레이어의 tracklist 우선, 없으면 playerResponse의 트랙)
        const tracklist = player.getOption?.('captions', 'tracklist');
        const trackToSet = tracklist?.[0] || (tracks[0] ? { languageCode: tracks[0].languageCode } : null);
        if (trackToSet) {
          try { player.setOption('captions', 'track', trackToSet); } catch {}
        }
      }
      return null;
    } finally {
      // 받았든 못 받았든, 켜 둔 자막을 끄고 숨김을 푼다 (사용자가 CC를 켠 것이 아니므로)
      try { player.unloadModule('captions'); } catch {}
      restoreCaptionPrefs(captionPrefs); // 사용자의 자막 설정은 켜기 전 그대로
      player.classList.remove('hotdog-capturing');
    }
  }

  // 반환: { text } 또는 { reason }
  //   'no-tracks'     영상에 자막이 없음
  //   'need-activate' 자막은 있지만 플레이어의 자막을 켜야 받을 수 있음 (activate 없이 요청한 경우)
  //   'load-failed'   자막을 받지 못함
  async function loadSubtitleText(activate) {
    if (capturedSubtitleData) return { text: capturedSubtitleData }; // ①
    const player = document.getElementById('movie_player');
    if (!player) return { reason: 'load-failed' };
    // 자막이 없는 영상은 트랙을 켜 보며 기다릴 이유가 없다 — 바로 알려 준다
    if (hasNoCaptionTracks(player)) return { reason: 'no-tracks' };
    const tracks = getCaptionTracks(player);
    const direct = await fetchTrackDirect(tracks); // ②
    if (direct) return { text: direct };
    if (!activate) return { reason: 'need-activate' };
    const text = await captureByActivatingTrack(player, tracks); // ③
    return text ? { text } : { reason: 'load-failed' };
  }

  // --- Content script 요청 처리 ---
  // 요청: detail = JSON { id, activate }
  //   activate가 false면 플레이어를 건드리지 않는 방법(①②)만 쓴다 (영상에 들어왔을 때의 사전 로딩).
  //   true(기본)면 필요할 때 ③까지 간다 (사용자가 번역 버튼에 다가왔거나 눌렀을 때).
  // 응답: detail = JSON { id, subs, reason } — 요청과 같은 id로 돌려준다
  document.addEventListener('hotdog-fetch-subs', async (e) => {
    let request = {};
    try { request = JSON.parse(e.detail) || {}; } catch { /* detail 없이 온 요청 */ }
    let subs = [];
    let reason = 'load-failed';
    try {
      const loaded = await loadSubtitleText(request.activate !== false);
      if (loaded.reason) reason = loaded.reason;
      else if (loaded.text.trim()) subs = parseSubtitleText(loaded.text);
    } catch { /* 실패하면 빈 목록으로 응답 */ }
    // 자막이 비었을 때는 이유를 함께 알려 준다 (content script가 사용자에게 안내)
    const result = subs.length > 0 ? { id: request.id, subs } : { id: request.id, subs, reason };
    document.dispatchEvent(new CustomEvent('hotdog-subs-result', { detail: JSON.stringify(result) }));
  });
})();
