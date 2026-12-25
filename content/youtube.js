// YouTube 자막 번역 오버레이 + 플레이어 컨트롤 바의 🌭 버튼
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('youtube')) return;
  H.loaded.add('youtube');

  const {
    isYouTubeWatch, getTranslateSettings,
    transCache, loadCache, saveCache, cacheKey, cacheGet,
    translateTextGoogle, translateTextWithAI,
  } = H.imports;

  let subtitleSyncHandler = null;
  let subtitleSyncVideo = null;
  let subtitleOverlay = null;
  let ytSubtitleBtn = null;
  let ytSubtitleActive = false;
  // 오버레이를 끌 때마다 증가 — 진행 중인 자막 번역이 자신이 취소됐는지 판별하는 데 쓴다
  let subtitleSession = 0;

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
  async function translateSubtitleBatch(batch, targetLang, ai, isCancelled, onResult) {
    if (ai) {
      const run = async (from, to) => {
        const results = await translateTextWithAI(batch.slice(from, to), targetLang, ai);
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
  async function translateSubtitlesInPlace(subtitles, { targetLang, ai, engineKey }, isCancelled, getTimeMs) {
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
        batchIdx.map((idx) => subtitles[idx].text), targetLang, ai, isCancelled,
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

  async function handleYouTubeSubtitles(settings) {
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
        subtitles, settings,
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

    const settings = await getTranslateSettings();

    setYtButtonState(btn, 'loading');

    let count = 0;
    try {
      count = await handleYouTubeSubtitles(settings);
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

  Object.assign(H, {
    mergeSubtitles,
  });
})();
