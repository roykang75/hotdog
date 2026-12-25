// Background service worker — 네트워크 요청 담당.
// content script(페이지 문맥)에서 직접 호출하면 CORS와 혼합 콘텐츠(https 페이지 → http 서버)에
// 막히므로 번역/AI 요청은 여기서 대신 보낸다.
// AI 서버 주소와 API 키도 여기서 저장소에서 읽어 쓴다 — content script는 서버 id만 넘기고
// aiServers를 읽지 않는다. (저장소 접근 자체를 막은 것은 아니고, 코드가 읽지 않는다는 뜻)

// 에러 본문에 섞여 올 수 있는 토큰이 화면(토스트·상태줄)에 노출되지 않도록 가린다
function redactSecrets(text) {
  return String(text).replace(
    /sk-[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|gh[pous]_[A-Za-z0-9_]+|Bearer\s+\S+/gi,
    '[REDACTED]'
  );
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

  // content script가 캐시 키에 쓸 모델명만 알려 준다. { serverId } → { success, model }
  async aiServerInfo({ serverId }) {
    const { aiServers = [] } = await chrome.storage.local.get('aiServers');
    const server = aiServers.find((s) => s.id === serverId);
    return server ? { success: true, model: server.model } : { success: false };
  },

  // OpenAI 호환 chat/completions. { serverId, messages } → { success, content }
  async aiChat({ serverId, messages }) {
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
    const res = await fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: server.model, messages }),
    });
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
