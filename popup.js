const translateBtn = document.getElementById('translateBtn');
const removeBtn = document.getElementById('removeBtn');
const manageBtn = document.getElementById('manageBtn');
const targetLangSelect = document.getElementById('targetLang');
const engineSelect = document.getElementById('engine');
const status = document.getElementById('status');
const serverList = document.getElementById('serverList');
const addServerBtn = document.getElementById('addServerBtn');
const saveServerBtn = document.getElementById('saveServerBtn');
const formTitle = document.getElementById('formTitle');

const serverNameInput = document.getElementById('serverName');
const serverEndpointInput = document.getElementById('serverEndpoint');
const serverModelInput = document.getElementById('serverModel');
const serverApiKeyInput = document.getElementById('serverApiKey');
const formStatus = document.getElementById('formStatus');

const summarizeBtn = document.getElementById('summarizeBtn');
const captureHideSelect = document.getElementById('captureHide');
const settingsBtn = document.getElementById('settingsBtn');
const settingsStatus = document.getElementById('settingsStatus');
const fabVisibleToggle = document.getElementById('fabVisible');

let aiServers = [];
let editingServerId = null;

// --- 뷰 전환 ---

function showView(id) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

document.querySelectorAll('.btn-back').forEach((btn) => {
  btn.addEventListener('click', () => showView(btn.dataset.target));
});

settingsBtn.addEventListener('click', () => {
  showView('viewSettings');
});

manageBtn.addEventListener('click', () => {
  renderServerList();
  showView('viewServers');
});

document.getElementById('clearCacheBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove('hotdogCache');
  // 열려 있는 탭의 메모리 캐시도 비운다 — 그대로 두면 그 탭의 다음 번역이
  // 옛 캐시를 저장소에 다시 써서 삭제가 되돌려진다.
  await broadcastToTabs({ action: 'clearCache' });
  settingsStatus.textContent = '번역 캐시가 삭제되었습니다.';
  settingsStatus.className = 'status success';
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
async function sendToActiveTab(message, { inject = true } = {}) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('페이지에 접근할 수 없습니다.');
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (err) {
    // "받는 쪽 없음"(확장 설치/갱신 전에 열려 있던 탭)일 때만 주입 후 다시 보낸다.
    // 응답을 기다리던 중 탭이 이동해 채널이 닫힌 경우까지 재전송하면,
    // 사용자가 누르지 않은 새 페이지에서 번역·요약이 한 번 더 실행된다.
    const noReceiver = /Receiving end does not exist/i.test(err?.message || '');
    if (!inject || !noReceiver) throw new Error('페이지에 접근할 수 없습니다.');
    // 매니페스트에 선언된 것과 같은 파일을 같은 순서로 주입한다.
    const [declared] = chrome.runtime.getManifest().content_scripts;
    try {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: declared.css });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: declared.js });
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      throw new Error('페이지에 접근할 수 없습니다.');
    }
  }
}

// --- 요약 기능 ---

function updateSummarizeBtn() {
  summarizeBtn.disabled = !engineSelect.value.startsWith('ai:');
}

engineSelect.addEventListener('change', updateSummarizeBtn);

summarizeBtn.addEventListener('click', async () => {
  const engine = engineSelect.value;
  if (!engine.startsWith('ai:')) return;

  summarizeBtn.disabled = true;
  summarizeBtn.textContent = '요약 중...';
  setStatus('페이지를 요약하고 있습니다...', '');

  try {
    // 결과는 페이지의 요약 카드로 표시된다 (팝업이 닫혀도 계속 진행)
    const res = await sendToActiveTab({ action: 'summarize', targetLang: targetLangSelect.value, engine });
    if (!res?.success) throw new Error(res?.error || '요약에 실패했습니다.');
    if (res.busy) setStatus('이미 요약이 진행 중입니다.', '');
    else setStatus(res.cached ? '요약 완료 (캐시)' : '요약 완료', 'success');
  } catch (err) {
    setStatus(err.message, 'error');
  } finally {
    summarizeBtn.textContent = '요약';
    updateSummarizeBtn();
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
  updateSummarizeBtn();}

loadSettings();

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
  updateSummarizeBtn();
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

// --- 서버 목록 (View 2) ---

function renderServerList() {
  serverList.innerHTML = '';

  if (aiServers.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'server-empty';
    empty.textContent = '등록된 서버가 없습니다';
    serverList.appendChild(empty);
    return;
  }

  for (const server of aiServers) {
    const item = document.createElement('div');
    item.className = 'server-item';

    const name = document.createElement('span');
    name.className = 'server-item-name';
    name.textContent = server.name;

    const actions = document.createElement('div');
    actions.className = 'server-item-actions';

    const editBtn = document.createElement('button');
    editBtn.textContent = '편집';
    editBtn.addEventListener('click', () => openEditForm(server));

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn-delete';
    deleteBtn.textContent = '삭제';
    deleteBtn.addEventListener('click', () => deleteServer(server.id));

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);
    item.appendChild(name);
    item.appendChild(actions);
    serverList.appendChild(item);
  }
}

// --- 서버 추가/편집 (View 3) ---

function setFormStatus(message, type) {
  formStatus.textContent = message;
  formStatus.className = 'status' + (type ? ` ${type}` : '');
}

addServerBtn.addEventListener('click', () => {
  editingServerId = null;
  formTitle.textContent = '서버 추가';
  serverNameInput.value = '';
  serverEndpointInput.value = '';
  serverModelInput.value = '';
  serverApiKeyInput.value = '';
  serverApiKeyInput.placeholder = 'sk-...';
  patGuide.style.display = 'none';
  setFormStatus('', '');
  showView('viewServerForm');
});

// --- GitHub Models 프리셋 ---

const presetGithub = document.getElementById('presetGithub');
const patGuide = document.getElementById('patGuide');

presetGithub.addEventListener('click', () => {
  serverNameInput.value = 'GitHub GPT-4o-mini';
  serverEndpointInput.value = 'https://models.github.ai/inference';
  serverModelInput.value = 'gpt-4o-mini';
  serverApiKeyInput.value = '';
  serverApiKeyInput.placeholder = 'github_pat_...';
  patGuide.style.display = 'block';
  serverApiKeyInput.focus();
});

// --- OpenAI 프리셋 ---

document.getElementById('presetOpenAI4o').addEventListener('click', () => {
  serverNameInput.value = 'OpenAI GPT-4o-mini';
  serverEndpointInput.value = 'https://api.openai.com/v1';
  serverModelInput.value = 'gpt-4o-mini';
  serverApiKeyInput.value = '';
  serverApiKeyInput.placeholder = 'sk-...';
  patGuide.style.display = 'none';
  serverApiKeyInput.focus();
});

document.getElementById('presetOpenAI5').addEventListener('click', () => {
  serverNameInput.value = 'OpenAI GPT-5-mini';
  serverEndpointInput.value = 'https://api.openai.com/v1';
  serverModelInput.value = 'gpt-5-mini';
  serverApiKeyInput.value = '';
  serverApiKeyInput.placeholder = 'sk-...';
  patGuide.style.display = 'none';
  serverApiKeyInput.focus();
});

document.getElementById('patGuideLink').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'https://github.com/settings/tokens?type=beta' });
});

function openEditForm(server) {
  editingServerId = server.id;
  formTitle.textContent = '서버 편집';
  serverNameInput.value = server.name;
  serverEndpointInput.value = server.endpoint;
  serverModelInput.value = server.model;
  serverApiKeyInput.value = server.apiKey;
  serverApiKeyInput.placeholder = 'sk-...';
  patGuide.style.display = 'none';
  setFormStatus('', '');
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

  if (!name || !endpoint || !model) {
    const missing = [];
    if (!name) missing.push('서버 이름');
    if (!endpoint) missing.push('Endpoint URL');
    if (!model) missing.push('Model');
    setFormStatus(`${missing.join(', ')}을(를) 입력해 주세요.`, 'error');
    return;
  }

  if (!isValidEndpoint(endpoint)) {
    setFormStatus('Endpoint는 http:// 또는 https:// 로 시작해야 합니다.', 'error');
    return;
  }

  if (editingServerId) {
    // 편집
    const idx = aiServers.findIndex((s) => s.id === editingServerId);
    if (idx !== -1) {
      aiServers[idx] = { ...aiServers[idx], name, endpoint, model, apiKey };
    }
  } else {
    // 추가
    aiServers.push({ id: crypto.randomUUID(), name, endpoint, model, apiKey });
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

// --- 번역 ---

translateBtn.addEventListener('click', async () => {
  translateBtn.disabled = true;
  translateBtn.textContent = '번역 중...';
  setStatus('페이지를 번역하고 있습니다...', '');

  try {
    const response = await sendToActiveTab({
      action: 'translate',
      targetLang: targetLangSelect.value,
      engine: engineSelect.value,
    });
    if (response?.busy) {
      setStatus('이미 번역이 진행 중입니다.', '');
    } else if (response?.success) {
      setStatus(response.count > 0 ? `번역 완료! (${response.count}개 블록)` : '번역 완료!', 'success');
    } else {
      setStatus(response?.error || '번역에 실패했습니다.', 'error');
    }
  } catch (err) {
    setStatus(err.message || '오류가 발생했습니다.', 'error');
  } finally {
    translateBtn.disabled = false;
    translateBtn.textContent = '번역';
  }
});

// --- 번역 제거 ---

removeBtn.addEventListener('click', async () => {
  try {
    // 제거는 content script가 있을 때만 의미가 있으므로 주입하지 않는다
    const response = await sendToActiveTab({ action: 'remove' }, { inject: false });
    if (response?.success) setStatus('번역이 제거되었습니다.', '');
  } catch {
    // 접근할 수 없는 페이지 — 제거할 번역도 없다
  }
});

function setStatus(message, type) {
  status.textContent = message;
  status.className = 'status' + (type ? ` ${type}` : '');
}
