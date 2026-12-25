// content script 테스트용 chrome API 대역.
// 저장소는 메모리 객체, background 서비스워커는 아래 background() 함수가 흉내 낸다.
// 테스트는 window.__test (T) 로 동작을 바꾸고 기록을 확인한다.
(() => {
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

  const T = (window.__test = {
    store: { targetLang: 'ko', engine: 'google' }, // chrome.storage.local 내용
    sent: [],          // background로 보낸 메시지 기록
    storageReads: [],  // content script가 chrome.storage에서 읽은 키 기록
    listeners: [],     // content script가 등록한 onMessage 리스너
    delayMs: 5,        // background 응답 지연
    inflight: 0,
    maxInflight: 0,    // 동시에 진행된 Google 요청 수의 최댓값
    failOnce: new Set(), // 이 텍스트의 Google 번역은 한 번 실패한다
    aiFail: false,     // true면 AI 요청이 401로 실패한다

    // 팝업이 content script에 메시지를 보내는 것을 흉내 낸다
    send: (message) => new Promise((resolve) => T.listeners[0](message, null, resolve)),
    google: () => T.sent.filter((m) => m.action === 'googleTranslate'),
    ai: () => T.sent.filter((m) => m.action === 'aiChat'),
  });

  async function background(message) {
    await new Promise((r) => setTimeout(r, T.delayMs));
    if (message.action === 'googleTranslate') {
      if (T.failOnce.has(message.text)) {
        T.failOnce.delete(message.text);
        return { success: false, error: '429' };
      }
      return { success: true, translated: '번역:' + message.text };
    }
    if (message.action === 'aiServerInfo') {
      const server = (T.store.aiServers || []).find((s) => s.id === message.serverId);
      return server ? { success: true, model: server.model } : { success: false };
    }
    if (message.action === 'aiChat') {
      const server = (T.store.aiServers || []).find((s) => s.id === message.serverId);
      if (!server) return { success: false, error: 'AI 서버 설정을 찾을 수 없습니다.' };
      if (T.aiFail) return { success: false, error: 'AI API error: 401 bad key' };
      const user = message.messages[message.messages.length - 1].content;
      const isTranslation = message.messages[0].content.startsWith('You are a translator');
      return {
        success: true,
        content: isTranslation
          ? user.split('\n').map((line) => line.replace(/^\[(\d+)\] /, '[$1] AI:')).join('\n')
          : '## 요약\n- **핵심** 내용 <b>태그</b>',
      };
    }
    return undefined;
  }

  // 콜백을 주면 콜백으로, 안 주면 Promise로 — 실제 MV3 API와 같은 규칙
  const answer = (promise, callback) => (callback ? void promise.then(callback) : promise);

  window.chrome = {
    runtime: {
      lastError: null,
      onMessage: { addListener: (fn) => T.listeners.push(fn) },
      sendMessage(message, callback) {
        T.sent.push(clone(message));
        const isGoogle = message.action === 'googleTranslate';
        if (isGoogle) {
          T.inflight++;
          T.maxInflight = Math.max(T.maxInflight, T.inflight);
        }
        const p = background(message).finally(() => { if (isGoogle) T.inflight--; });
        return answer(p, callback);
      },
    },
    storage: {
      local: {
        get(keys, callback) {
          const out = {};
          const list = keys == null ? Object.keys(T.store) : [].concat(keys);
          T.storageReads.push(...list);
          for (const k of list) if (k in T.store) out[k] = clone(T.store[k]);
          return answer(Promise.resolve(out), callback);
        },
        set(items, callback) {
          Object.assign(T.store, clone(items));
          return answer(Promise.resolve(), callback);
        },
        remove(keys, callback) {
          for (const k of [].concat(keys)) delete T.store[k];
          return answer(Promise.resolve(), callback);
        },
      },
    },
  };

  // 매니페스트에 선언된 content script를 선언된 순서대로 로드한다 (실제 주입과 같은 파일·같은 순서)
  window.loadContentScripts = async () => {
    const manifest = await (await fetch('/manifest.json')).json();
    const declared = manifest.content_scripts[0];
    for (const href of declared.css) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/' + href;
      document.head.appendChild(link);
    }
    for (const src of declared.js) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/' + src;
        script.onload = resolve;
        script.onerror = () => reject(new Error('load failed: ' + src));
        document.head.appendChild(script);
      });
    }
    return window.__hotdog;
  };
})();
