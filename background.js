// Background service worker — 네트워크 요청 담당.
// content script(페이지 문맥)에서 직접 호출하면 CORS와 혼합 콘텐츠(https 페이지 → http 서버)에
// 막히므로 번역/AI 요청은 여기서 대신 보낸다.
// AI 서버 주소와 API 키도 여기서 저장소에서 읽어 쓴다 — content script는 서버 id만 넘긴다.

// chrome.storage.local을 확장 자체 문맥(서비스워커·팝업)에서만 쓸 수 있게 제한한다.
// content script는 아래 storageGet/storageSet으로 허용된 키만 요청할 수 있어,
// aiServers(주소·API 키)는 페이지 쪽 프로세스로 나가지 않는다.
// 서비스워커가 깨어날 때마다 다시 지정한다 (지원하지 않는 환경이면 건너뜀).
try {
  chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })?.catch(() => {});
} catch { /* 무시 */ }

// content script가 읽을 수 있는 키 / 쓸 수 있는 키
const CONTENT_READABLE_KEYS = new Set([
  'targetLang', 'engine', 'captureHideSec', 'fabVisible',
  'fabBottomRatio', 'fabRightRatio', 'hotdogCache',
]);
const CONTENT_WRITABLE_KEYS = new Set(['fabBottomRatio', 'fabRightRatio', 'hotdogCache']);

// 에러 본문에 섞여 올 수 있는 토큰이 화면(토스트·상태줄)에 노출되지 않도록 가린다
function redactSecrets(text) {
  return String(text).replace(
    /sk-[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|gh[pous]_[A-Za-z0-9_]+|Bearer\s+\S+/gi,
    '[REDACTED]'
  );
}

// --- 번역 시 thinking 끄기 (서버별 설정 disableThinkingForTranslation) ---
// thinking을 끄는 방법은 표준이 없고 서버마다 다르다. 그래서 서버 종류에 따라 보낼 값을 고르고,
// 서버가 그 값을 거절하면(400/422) 한 단계씩 덜어 내며 다시 보낸다. 마지막 단계는 "아무것도 넣지 않음"
// (= 스위치를 끈 것과 같은 요청)이라, thinking을 지원하지 않는 서버·모델에서도 번역은 그대로 된다.
//
//   OpenAI · GitHub Models (모델 이름으로 판단)
//     gpt-5 / gpt-5-mini / gpt-5-nano   reasoning_effort: "minimal"  (끌 수는 없고 최소로)
//     그 밖의 gpt-5.1 이상              reasoning_effort: "none"
//     o1 · o3 · o4 계열                 reasoning_effort: "low"      (끌 수는 없고 최소로)
//     gpt-4o-mini 등 thinking 없는 모델  아무것도 넣지 않음
//   그 밖의 서버 (LM Studio · Ollama · vLLM · llama.cpp 등 직접 띄운 서버)
//     1단계  reasoning_effort: "none" + chat_template_kwargs.enable_thinking: false
//     2단계  reasoning_effort: "none"
function thinkingOffAttempts(server) {
  let host = '';
  try { host = new URL(server.endpoint).hostname.toLowerCase(); } catch { /* 주소 형식 오류 */ }
  const model = String(server.model).toLowerCase().replace(/^.*\//, ''); // "openai/gpt-5-mini" → "gpt-5-mini"
  const openAiHosted = host === 'api.openai.com' || host === 'models.github.ai'
    || host === 'models.inference.ai.azure.com' || host.endsWith('.openai.azure.com');
  if (openAiHosted) {
    if (/^gpt-5(-mini|-nano)?(-\d{4}-\d{2}-\d{2})?$/.test(model)) return [{ reasoning_effort: 'minimal' }];
    if (/^gpt-([5-9]|\d{2,})/.test(model)) return [{ reasoning_effort: 'none' }];
    if (/^o\d/.test(model)) return [{ reasoning_effort: 'low' }];
    return [];
  }
  return [
    { reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } },
    { reasoning_effort: 'none' },
  ];
}

// 서버·모델별로 통한 단계를 기억해, 거절당하는 요청을 매번 되풀이하지 않는다.
// (서비스워커가 잠들었다 깨도 이어지도록 session 저장소에도 둔다 — 브라우저를 닫으면 지워진다)
const thinkingLevelMemo = new Map();
const THINKING_LEVEL_KEY = 'thinkingOffLevels';
async function loadThinkingLevel(key) {
  if (thinkingLevelMemo.has(key)) return thinkingLevelMemo.get(key);
  try {
    const saved = (await chrome.storage.session?.get(THINKING_LEVEL_KEY))?.[THINKING_LEVEL_KEY] || {};
    for (const [k, v] of Object.entries(saved)) if (!thinkingLevelMemo.has(k)) thinkingLevelMemo.set(k, v);
  } catch { /* session 저장소가 없는 환경 */ }
  return thinkingLevelMemo.get(key) ?? 0;
}
function saveThinkingLevel(key, level) {
  thinkingLevelMemo.set(key, level);
  try {
    chrome.storage.session?.set({ [THINKING_LEVEL_KEY]: Object.fromEntries(thinkingLevelMemo) })?.catch(() => {});
  } catch { /* 무시 */ }
}

const handlers = {
  // { text, targetLang } → { success, translated }
  async googleTranslate({ text, targetLang }) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
    const data = await (await fetch(url)).json();
    if (!data?.[0] || !Array.isArray(data[0])) {
      return { success: false, error: 'Unexpected API response' };
    }
    return { success: true, translated: data[0].map((seg) => seg[0]).join('') };
  },

  // content script 대신 저장소를 읽는다. 허용되지 않은 키는 조용히 빼고 돌려준다.
  async storageGet({ keys }) {
    const allowed = [].concat(keys || []).filter((k) => CONTENT_READABLE_KEYS.has(k));
    const items = allowed.length ? await chrome.storage.local.get(allowed) : {};
    return { success: true, items };
  },

  // content script 대신 저장소에 쓴다. 허용되지 않은 키는 쓰지 않는다.
  async storageSet({ items }) {
    const allowed = {};
    for (const [k, v] of Object.entries(items || {})) {
      if (CONTENT_WRITABLE_KEYS.has(k)) allowed[k] = v;
    }
    if (Object.keys(allowed).length) await chrome.storage.local.set(allowed);
    return { success: true };
  },

  // content script가 캐시 키에 쓸 모델명만 알려 준다. { serverId } → { success, model }
  async aiServerInfo({ serverId }) {
    const { aiServers = [] } = await chrome.storage.local.get('aiServers');
    const server = aiServers.find((s) => s.id === serverId);
    return server ? { success: true, model: server.model } : { success: false };
  },

  // OpenAI 호환 chat/completions. { serverId, messages, purpose } → { success, content }
  //   purpose: 'translate' | 'summarize' — 요청의 목적. 서버의 "번역 시 thinking 끄기"는
  //   'translate'일 때만 적용한다. 목적을 밝히지 않은 요청에는 적용하지 않는다.
  async aiChat({ serverId, messages, purpose }) {
    const { aiServers = [] } = await chrome.storage.local.get('aiServers');
    const server = aiServers.find((s) => s.id === serverId);
    if (!server) return { success: false, error: 'AI 서버 설정을 찾을 수 없습니다.' };
    if (!server.endpoint || !server.model) {
      return { success: false, error: 'AI 설정(Endpoint, Model)을 입력해주세요.' };
    }

    // API Key가 없는 로컬 서버(Ollama/LM Studio 등)에는 Authorization 헤더를 보내지 않는다
    const headers = { 'Content-Type': 'application/json' };
    if (server.apiKey) headers['Authorization'] = `Bearer ${server.apiKey}`;

    const endpoint = String(server.endpoint).replace(/\/+$/, '');
    const post = (extra) => fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: server.model, messages, ...extra }),
    });

    // 스위치가 꺼져 있거나 번역이 아니면 attempts가 비어, 기존과 똑같은 요청 한 번만 보낸다
    const wantsThinkingOff = purpose === 'translate' && server.disableThinkingForTranslation === true;
    const attempts = wantsThinkingOff ? thinkingOffAttempts(server) : [];
    const memoKey = `${endpoint}|${server.model}`;
    let level = attempts.length ? Math.min(await loadThinkingLevel(memoKey), attempts.length) : 0;

    let res = await post(attempts[level]);
    // 서버가 thinking 관련 값을 거절하면 한 단계씩 덜어 내고 다시 보낸다
    while (!res.ok && (res.status === 400 || res.status === 422) && level < attempts.length) {
      level++;
      res = await post(attempts[level]);
    }
    if (res.ok && attempts.length) saveThinkingLevel(memoKey, level);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { success: false, error: `AI API error: ${res.status} ${redactSecrets(body.slice(0, 200))}`.trim() };
    }
    const data = await res.json();
    return { success: true, content: data.choices?.[0]?.message?.content || '' };
  },
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = handlers[message?.action];
  if (!handler) return; // 다른 대상에게 가는 메시지
  handler(message).then(
    sendResponse,
    (err) => sendResponse({ success: false, error: redactSecrets(err?.message || '요청 실패') })
  );
  return true; // 비동기 응답
});
