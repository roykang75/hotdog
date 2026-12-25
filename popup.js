const $ = (id) => document.getElementById(id);

const translateBtn = $('translateBtn');
const summarizeBtn = $('summarizeBtn');
const summarizeHint = $('summarizeHint');
const manageBtn = $('manageBtn');
const settingsBtn = $('settingsBtn');
const targetLangSelect = $('targetLang');
const engineSelect = $('engine');
const captureHideSelect = $('captureHide');
const fabVisibleToggle = $('fabVisible');
const status = $('status');
const settingsStatus = $('settingsStatus');

const serverList = $('serverList');
const addServerBtn = $('addServerBtn');
const saveServerBtn = $('saveServerBtn');
const formTitle = $('formTitle');
const serverNameInput = $('serverName');
const serverEndpointInput = $('serverEndpoint');
const serverModelInput = $('serverModel');
const serverApiKeyInput = $('serverApiKey');
const formStatus = $('formStatus');
const patGuide = $('patGuide');

const icon = (name, size, className) => window.HotdogIcons.svg(name, size, className);

// 마크업의 data-icon 자리를 실제 아이콘으로 채운다
document.querySelectorAll('[data-icon]').forEach((el) => {
  el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 18);
});

let aiServers = [];
let editingServerId = null;

// --- 상태 문구 ---

const STATUS_ICONS = { success: 'circle-check', error: 'circle-alert', info: 'info' };

// type: 'success' | 'error' | 'info'. 빈 문자열이면 숨긴다.
function showStatus(el, message, type = 'info') {
  el.textContent = '';
  el.className = 'status';
  if (!message) return;
  el.classList.add('show', type);
  el.innerHTML = icon(STATUS_ICONS[type] || 'info', 16);
  const text = document.createElement('span');
  text.textContent = message; // 페이지·서버에서 온 문자열일 수 있으므로 텍스트로만 넣는다
  el.appendChild(text);
}

const setStatus = (message, type) => showStatus(status, message, type);

// --- 뷰 전환 ---

function showView(id) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  const view = $(id);
  view.classList.add('active');
  view.scrollTop = 0;
}

document.querySelectorAll('.btn-back').forEach((btn) => {
  btn.addEventListener('click', () => showView(btn.dataset.target));
});

settingsBtn.addEventListener('click', () => {
  showStatus(settingsStatus, '');
  showView('viewSettings');
});

manageBtn.addEventListener('click', () => {
  renderServerList();
  showView('viewServers');
});

$('clearCacheBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove('hotdogCache');
  // 열려 있는 탭의 메모리 캐시도 비운다 — 그대로 두면 그 탭의 다음 번역이
  // 옛 캐시를 저장소에 다시 써서 삭제가 되돌려진다.
  await broadcastToTabs({ action: 'clearCache' });
  showStatus(settingsStatus, '번역 캐시를 삭제했습니다.', 'success');
});

// 열려 있는 모든 탭의 content script에 알린다 (content script가 없는 탭의 오류는 무시)
async function broadcastToTabs(message) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id == null) continue;
    chrome.tabs.sendMessage(tab.id, message).catch(() => {});
  }
}

// --- 플로팅 버튼(FAB) 표시 스위치 ---

fabVisibleToggle.addEventListener('change', () => {
  const visible = fabVisibleToggle.checked;
  // 저장해 두면 새로 여는 탭이 따르고, 이미 열린 탭에는 바로 알린다
  chrome.storage.local.set({ fabVisible: visible });
  broadcastToTabs({ action: 'setFabVisible', visible });
});

// 활성 탭의 content script에 요청을 보낸다.
// 번역·요약은 팝업이 직접 하지 않고 "무엇을 할지"만 보낸다 — 실행은 FAB을 눌렀을 때와 같은
// content script 경로가 맡는다. (AI 서버 주소·키는 background가 쓰므로 여기서 넘기지 않는다)
//   inject: 탭에 content script가 없으면 주입한 뒤 다시 보낼지 여부
const NO_ACCESS = '이 페이지에 접근할 수 없습니다.';

async function sendToActiveTab(message, { inject = true } = {}) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error(NO_ACCESS);
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (err) {
    // "받는 쪽 없음"(확장 설치/갱신 전에 열려 있던 탭)일 때만 주입 후 다시 보낸다.
    // 응답을 기다리던 중 탭이 이동해 채널이 닫힌 경우까지 재전송하면,
    // 사용자가 누르지 않은 새 페이지에서 번역·요약이 한 번 더 실행된다.
    const noReceiver = /Receiving end does not exist/i.test(err?.message || '');
    if (!inject || !noReceiver) throw new Error(NO_ACCESS);
    // 매니페스트에 선언된 것과 같은 파일을 같은 순서로 주입한다.
    const [declared] = chrome.runtime.getManifest().content_scripts;
    try {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: declared.css });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: declared.js });
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      throw new Error(NO_ACCESS);
    }
  }
}

// --- 기본 버튼 (번역 ↔ 번역 제거) ---
// 버튼 모양은 저장소가 아니라 "지금 이 탭의 실제 상태"를 따른다:
// 팝업을 다시 열거나, FAB·단축키로 번역/제거한 뒤에도 content script에 물어 맞춘다.

const tab = {
  translated: false,   // 현재 탭에 번역문이 있는가
  translating: false,  // 번역 진행 중
  summarizing: false,  // 요약 진행 중
};

function setButton(btn, { iconName, label, busy = false }) {
  btn.querySelector('.btn-icon').innerHTML = icon(busy ? 'loader-circle' : iconName, 18, busy ? 'hd-spin' : '');
  btn.querySelector('.btn-label').textContent = label;
  if (busy) btn.setAttribute('aria-busy', 'true');
  else btn.removeAttribute('aria-busy');
}

function renderButtons() {
  if (tab.translating) setButton(translateBtn, { label: '번역 중…', busy: true });
  else if (tab.translated) setButton(translateBtn, { iconName: 'undo-2', label: '번역 제거' });
  else setButton(translateBtn, { iconName: 'languages', label: '페이지 번역' });

  const aiSelected = engineSelect.value.startsWith('ai:');
  if (tab.summarizing) setButton(summarizeBtn, { label: '요약 중…', busy: true });
  else setButton(summarizeBtn, { iconName: 'sparkles', label: 'AI 요약' });

  // disabled 대신 aria-disabled: 포커스가 가능해야 "왜 못 쓰는지"를 읽어 줄 수 있다
  if (aiSelected) {
    summarizeBtn.removeAttribute('aria-disabled');
    summarizeBtn.removeAttribute('title');
    summarizeHint.textContent = '';
  } else {
    const reason = 'AI 서버를 번역 엔진으로 선택하면 요약을 사용할 수 있습니다.';
    summarizeBtn.setAttribute('aria-disabled', 'true');
    summarizeBtn.title = reason;
    summarizeHint.textContent = reason;
  }
}

// 현재 탭의 실제 상태를 읽는다. content script가 없거나 접근할 수 없는 페이지면
// 번역이 없는 것으로 본다 (오류는 버튼을 눌렀을 때 안내한다).
let pollTimer = null;
async function refreshTabState() {
  clearTimeout(pollTimer);
  let res = null;
  try {
    res = await sendToActiveTab({ action: 'getState' }, { inject: false });
  } catch { /* 접근 불가 */ }
  // 팝업이 직접 시작한 작업은 응답을 기다리는 쪽이 상태를 관리한다
  if (!busyHere.translate) {
    tab.translated = !!res?.pageTranslated;
    tab.translating = !!res?.isTranslating;
  }
  if (!busyHere.summarize) tab.summarizing = !!res?.summarizing;
  renderButtons();
  // 다른 경로(FAB·단축키)로 시작된 작업이 끝날 때까지 지켜본다
  if (res && (res.isTranslating || res.summarizing)) pollTimer = setTimeout(refreshTabState, 400);
  return res;
}

const busyHere = { translate: false, summarize: false };

translateBtn.addEventListener('click', async () => {
  if (tab.translating) return; // 진행 중 중복 요청 방지

  if (tab.translated) {
    try {
      // 제거는 content script가 있을 때만 의미가 있으므로 주입하지 않는다
      const res = await sendToActiveTab({ action: 'remove' }, { inject: false });
      if (res?.success) {
        tab.translated = false;
        setStatus('번역을 제거했습니다.', 'info');
      }
    } catch (err) {
      setStatus(err.message || NO_ACCESS, 'error');
    }
    await refreshTabState();
    return;
  }

  busyHere.translate = true;
  tab.translating = true;
  renderButtons();
  setStatus('');

  try {
    const res = await sendToActiveTab({
      action: 'translate',
      targetLang: targetLangSelect.value,
      engine: engineSelect.value,
    });
    if (res?.busy) {
      setStatus('이미 번역이 진행 중입니다.', 'info');
    } else if (!res?.success) {
      setStatus(res?.error || '번역에 실패했습니다.', 'error');
    } else if (!(res.count > 0)) {
      // 대상은 있었지만 한 건도 번역되지 않았다 — 성공으로 표시하지 않는다
      setStatus('번역된 내용이 없습니다. 이미 대상 언어이거나 요청이 실패했습니다.', 'error');
    } else if (res.cachedCount === res.count) {
      setStatus(`저장된 번역 ${res.count}개 블록을 불러왔습니다.`, 'success');
    } else {
      setStatus(`${res.count}개 블록을 번역했습니다.`, 'success');
    }
  } catch (err) {
    setStatus(err.message || '오류가 발생했습니다.', 'error');
  } finally {
    busyHere.translate = false;
    tab.translating = false;
    await refreshTabState();
  }
});

// --- 요약 ---

engineSelect.addEventListener('change', renderButtons);

summarizeBtn.addEventListener('click', async () => {
  const engine = engineSelect.value;
  if (!engine.startsWith('ai:') || tab.summarizing) return;

  busyHere.summarize = true;
  tab.summarizing = true;
  renderButtons();
  setStatus('');

  try {
    // 결과는 페이지의 요약창으로 표시된다 (팝업이 닫혀도 계속 진행)
    const res = await sendToActiveTab({ action: 'summarize', targetLang: targetLangSelect.value, engine });
    if (!res?.success) throw new Error(res?.error || '요약에 실패했습니다.');
    if (res.busy) setStatus('이미 요약이 진행 중입니다.', 'info');
    else setStatus(res.cached ? '저장된 요약을 열었습니다.' : '요약을 열었습니다.', 'success');
  } catch (err) {
    setStatus(err.message, 'error');
  } finally {
    busyHere.summarize = false;
    tab.summarizing = false;
    await refreshTabState();
  }
});

// --- 마이그레이션 + 초기 로드 ---

async function loadSettings() {
  const result = await chrome.storage.local.get(['targetLang', 'engine', 'aiEndpoint', 'aiModel', 'aiApiKey', 'aiServers', 'captureHideSec', 'fabVisible']);
  // 기존 flat 키 → aiServers 배열 마이그레이션
  if (result.aiEndpoint && !result.aiServers) {
    const migrated = {
      id: crypto.randomUUID(),
      name: result.aiModel || 'AI Server',
      endpoint: result.aiEndpoint,
      model: result.aiModel || '',
      apiKey: result.aiApiKey || '',
    };
    aiServers = [migrated];
    const newEngine = result.engine === 'ai' ? `ai:${migrated.id}` : (result.engine || 'google');
    await chrome.storage.local.set({ aiServers, engine: newEngine });
    await chrome.storage.local.remove(['aiEndpoint', 'aiModel', 'aiApiKey']);
    result.engine = newEngine;
  } else {
    aiServers = result.aiServers || [];
  }

  if (result.targetLang) targetLangSelect.value = result.targetLang;

  captureHideSelect.value = String(result.captureHideSec ?? 3);

  fabVisibleToggle.checked = result.fabVisible !== false;

  renderEngineOptions();

  const engine = result.engine || 'google';
  // 선택된 서버가 삭제된 경우 google로 폴백
  if (engine.startsWith('ai:')) {
    const serverId = engine.slice(3);
    if (!aiServers.find((s) => s.id === serverId)) {
      engineSelect.value = 'google';
      await chrome.storage.local.set({ engine: 'google' });
    } else {
      engineSelect.value = engine;
    }
  } else {
    engineSelect.value = engine;
  }
  renderButtons();
}

renderButtons();
loadSettings();
refreshTabState();

// --- 엔진 드롭다운 ---

function renderEngineOptions() {
  const current = engineSelect.value;
  engineSelect.innerHTML = '';

  const googleOpt = document.createElement('option');
  googleOpt.value = 'google';
  googleOpt.textContent = 'Google 번역';
  engineSelect.appendChild(googleOpt);

  for (const server of aiServers) {
    const opt = document.createElement('option');
    opt.value = `ai:${server.id}`;
    opt.textContent = server.name;
    engineSelect.appendChild(opt);
  }

  // 이전 선택 복원 시도
  if (current && [...engineSelect.options].some((o) => o.value === current)) {
    engineSelect.value = current;
  }
  renderButtons();
}

engineSelect.addEventListener('change', () => {
  chrome.storage.local.set({ engine: engineSelect.value });
});

// --- 언어 변경 ---

targetLangSelect.addEventListener('change', () => {
  chrome.storage.local.set({ targetLang: targetLangSelect.value });
});

// --- 캡처 숨김 시간 ---

captureHideSelect.addEventListener('change', () => {
  chrome.storage.local.set({ captureHideSec: parseInt(captureHideSelect.value, 10) });
});

// --- 서버 목록 ---

function renderServerList() {
  serverList.innerHTML = '';

  if (aiServers.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'server-empty';
    empty.innerHTML = icon('server', 24)
      + '<p class="server-empty-title">등록된 서버가 없습니다</p>'
      + '<p class="server-empty-sub">AI 서버를 추가해 번역과 요약을 시작하세요.</p>';
    serverList.appendChild(empty);
    return;
  }

  for (const server of aiServers) {
    const item = document.createElement('div');
    item.className = 'server-item';

    const name = document.createElement('span');
    name.className = 'server-item-name';
    name.textContent = server.name;
    name.title = server.name; // 줄임표로 잘린 긴 이름 확인용

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'pill';
    editBtn.textContent = '편집';
    editBtn.setAttribute('aria-label', `${server.name} 편집`);
    editBtn.addEventListener('click', () => openEditForm(server));

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'pill pill-danger';
    deleteBtn.textContent = '삭제';
    deleteBtn.setAttribute('aria-label', `${server.name} 삭제`);
    deleteBtn.addEventListener('click', () => deleteServer(server.id));

    item.append(name, editBtn, deleteBtn);
    serverList.appendChild(item);
  }
}

// --- 서버 추가/편집 ---

const PRESETS = {
  presetGithub: { name: 'GitHub GPT-4o-mini', endpoint: 'https://models.github.ai/inference', model: 'gpt-4o-mini', pat: true },
  presetOpenAI4o: { name: 'OpenAI GPT-4o-mini', endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  presetOpenAI5: { name: 'OpenAI GPT-5-mini', endpoint: 'https://api.openai.com/v1', model: 'gpt-5-mini' },
};

const serverNoThinkingInput = $('serverNoThinking');

const FORM_INPUTS = [serverNameInput, serverEndpointInput, serverModelInput, serverApiKeyInput];

function setFormStatus(message, invalidInputs = []) {
  showStatus(formStatus, message, 'error');
  for (const input of FORM_INPUTS) {
    if (invalidInputs.includes(input)) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

// 입력값이 프리셋과 같으면 그 프리셋을 선택된 것으로 표시한다 (편집 화면에서도 같은 규칙)
function syncPresetSelection() {
  const endpoint = serverEndpointInput.value.trim();
  const model = serverModelInput.value.trim();
  let githubSelected = false;
  for (const [id, preset] of Object.entries(PRESETS)) {
    const selected = endpoint === preset.endpoint && model === preset.model;
    $(id).setAttribute('aria-pressed', String(selected));
    if (selected && preset.pat) githubSelected = true;
  }
  patGuide.hidden = !githubSelected;
  // 키 예시도 고른 서비스에 맞춘다 (직접 값을 고쳐 프리셋에서 벗어나면 기본 예시로)
  serverApiKeyInput.placeholder = githubSelected ? 'github_pat_…' : 'sk-…';
}

// 폼 전체를 채운다 (서버 추가·편집을 열 때). 저장값이 없는 예전 서버의 스위치는 꺼짐이다.
function fillForm({ name = '', endpoint = '', model = '', apiKey = '', disableThinkingForTranslation = false }) {
  fillConnection({ name, endpoint, model, apiKey });
  serverNoThinkingInput.checked = disableThinkingForTranslation === true;
}

// 접속 정보만 채운다 (프리셋을 고를 때) — 입력 중인 스위치 값은 건드리지 않는다
function fillConnection({ name = '', endpoint = '', model = '', apiKey = '' }) {
  serverNameInput.value = name;
  serverEndpointInput.value = endpoint;
  serverModelInput.value = model;
  serverApiKeyInput.value = apiKey;
  setFormStatus('');
  syncPresetSelection();
}

for (const [id, preset] of Object.entries(PRESETS)) {
  $(id).addEventListener('click', () => {
    fillConnection(preset);
    serverApiKeyInput.focus();
  });
}

serverEndpointInput.addEventListener('input', syncPresetSelection);
serverModelInput.addEventListener('input', syncPresetSelection);

addServerBtn.addEventListener('click', () => {
  editingServerId = null;
  formTitle.textContent = '서버 추가';
  fillForm({});
  showView('viewServerForm');
});

$('patGuideLink').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'https://github.com/settings/tokens?type=beta' });
});

function openEditForm(server) {
  editingServerId = server.id;
  formTitle.textContent = '서버 편집';
  // 키는 password 입력이라 화면에는 가려져 표시된다
  fillForm(server);
  showView('viewServerForm');
}

function isValidEndpoint(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

saveServerBtn.addEventListener('click', async () => {
  const name = serverNameInput.value.trim();
  const endpoint = serverEndpointInput.value.trim();
  const model = serverModelInput.value.trim();
  const apiKey = serverApiKeyInput.value.trim();
  const disableThinkingForTranslation = serverNoThinkingInput.checked;

  const missing = [
    [name, '서버 이름', serverNameInput],
    [endpoint, '엔드포인트 URL', serverEndpointInput],
    [model, '모델', serverModelInput],
  ].filter(([value]) => !value);
  if (missing.length) {
    setFormStatus(`${missing.map(([, label]) => label).join(', ')}을(를) 입력해 주세요.`, missing.map(([, , input]) => input));
    missing[0][2].focus();
    return;
  }

  if (!isValidEndpoint(endpoint)) {
    setFormStatus('http:// 또는 https://로 시작해야 합니다.', [serverEndpointInput]);
    serverEndpointInput.focus();
    return;
  }

  if (editingServerId) {
    const idx = aiServers.findIndex((s) => s.id === editingServerId);
    if (idx !== -1) {
      aiServers[idx] = { ...aiServers[idx], name, endpoint, model, apiKey, disableThinkingForTranslation };
    }
  } else {
    aiServers.push({ id: crypto.randomUUID(), name, endpoint, model, apiKey, disableThinkingForTranslation });
  }

  await chrome.storage.local.set({ aiServers });
  renderEngineOptions();
  renderServerList();
  showView('viewServers');
});

// --- 서버 삭제 ---

async function deleteServer(id) {
  if (!confirm('이 서버를 삭제하시겠습니까?')) return;

  aiServers = aiServers.filter((s) => s.id !== id);

  // 선택된 서버가 삭제되면 google으로 폴백
  if (engineSelect.value === `ai:${id}`) {
    engineSelect.value = 'google';
    chrome.storage.local.set({ engine: 'google' });
  }

  await chrome.storage.local.set({ aiServers });
  renderEngineOptions();
  renderServerList();
}
