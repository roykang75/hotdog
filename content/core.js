// 공용 네임스페이스, 중복 주입 가드, 설정·저장소·background 호출 헬퍼.
// content/ 의 파일들은 매니페스트에 적힌 순서대로 같은 격리 월드에서 실행되며,
// window.__hotdog (H) 에 함수를 내보내고 가져다 쓴다. 빌드 도구는 없다.
(() => {
  if (window.__hotdogLoaded) return;
  window.__hotdogLoaded = true;

  const H = (window.__hotdog = {
    // 모듈별 중복 실행 방지 (팝업이 executeScript로 다시 주입하는 경우)
    loaded: new Set(),
    // 여러 모듈이 함께 읽고 쓰는 상태
    state: {
      isTranslating: false,     // 페이지 번역 진행 중
      pageTranslated: false,    // 페이지에 번역문이 삽입된 상태
      translationHidden: false, // Alt+Shift+H 로 번역문 숨김
    },
  });

  // 다른 모듈의 것을 꺼낼 때 쓴다:  const { a, b } = H.imports;
  // 아직 로드되지 않은 이름을 꺼내면(= manifest.json의 파일 순서가 어긋남) 조용히 undefined가
  // 되는 대신 바로 예외가 나서 원인을 알 수 있다.
  H.imports = new Proxy(H, {
    get(target, name) {
      if (typeof name === 'string' && !(name in target)) {
        throw new Error(`[hotdog] '${name}' is not loaded yet — check the content_scripts order in manifest.json`);
      }
      return target[name];
    },
  });

  // state를 바꾼 쪽이 stateChanged()를 부르면 구독자(FAB 표시 등)가 다시 그린다.
  // 덕분에 page.js가 뒤에 로드되는 fab.js를 직접 알 필요가 없다.
  const stateListeners = [];
  function onStateChange(listener) {
    stateListeners.push(listener);
  }
  function stateChanged() {
    for (const listener of stateListeners) listener(H.state);
  }

  function isYouTubeWatch() {
    return location.hostname.includes('youtube.com') && location.pathname === '/watch';
  }

  // async로 감싸 두면 확장 컨텍스트가 무효화돼 동기 예외가 나도 호출부는 reject만 처리하면 된다
  async function callBackground(message) {
    return chrome.runtime.sendMessage(message);
  }

  // content script는 chrome.storage를 직접 쓰지 않는다. background가 저장소 접근 수준을
  // TRUSTED_CONTEXTS로 제한하고, 허용된 키만 대신 읽고 써 준다 — AI 서버 주소·키(aiServers)는
  // 그 목록에 없어 페이지 쪽 프로세스로 넘어오지 않는다.
  async function storageGet(keys) {
    const res = await callBackground({ action: 'storageGet', keys: [].concat(keys) });
    if (!res?.success) throw new Error(res?.error || 'storage read failed');
    return res.items;
  }

  async function storageSet(items) {
    const res = await callBackground({ action: 'storageSet', items });
    if (!res?.success) throw new Error(res?.error || 'storage write failed');
  }

  // 번역 설정을 읽는다. overrides(팝업이 방금 고른 값)가 있으면 저장된 값보다 우선한다.
  // AI 서버는 id와 모델명만 다룬다 — 주소와 API 키가 든 aiServers는 읽을 수 없고,
  // 모델명만 background에 물어본다.
  //   반환: { targetLang, ai: { serverId, model } | null, engineKey }
  async function getTranslateSettings(overrides = {}) {
    const stored = await storageGet(['targetLang', 'engine']);
    const targetLang = overrides.targetLang || stored.targetLang || 'ko';
    const engineId = overrides.engine || stored.engine || 'google';

    let ai = null;
    if (engineId.startsWith('ai:')) {
      const serverId = engineId.slice(3);
      const info = await callBackground({ action: 'aiServerInfo', serverId });
      // 선택된 서버가 삭제됐다면 Google 번역으로 폴백
      if (info?.success) ai = { serverId, model: info.model };
    }

    // engineKey는 번역 캐시 키에 들어간다 (같은 문장도 엔진/모델이 다르면 따로 캐시)
    return { targetLang, ai, engineKey: ai ? `ai:${ai.model}` : 'google' };
  }

  Object.assign(H, {
    onStateChange, stateChanged,
    isYouTubeWatch, callBackground, storageGet, storageSet, getTranslateSettings,
  });
})();
