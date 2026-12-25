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

  function isYouTubeWatch() {
    return location.hostname.includes('youtube.com') && location.pathname === '/watch';
  }

  // async로 감싸 두면 확장 컨텍스트가 무효화돼 동기 예외가 나도 호출부는 reject만 처리하면 된다
  async function callBackground(message) {
    return chrome.runtime.sendMessage(message);
  }

  async function storageGet(keys) {
    return chrome.storage.local.get(keys);
  }

  async function storageSet(items) {
    return chrome.storage.local.set(items);
  }

  // 번역 설정을 읽는다. overrides(팝업이 방금 고른 값)가 있으면 저장된 값보다 우선한다.
  // AI 서버는 id와 모델명만 다룬다 — 주소와 API 키가 든 aiServers는 여기서 읽지 않고,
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
    isYouTubeWatch, callBackground, storageGet, storageSet, getTranslateSettings,
  });
})();
