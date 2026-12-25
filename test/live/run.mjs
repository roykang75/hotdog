// 실사이트 점검: 공개 페이지에서 번역 → 제거가 실제로 도는지 본다.
//
//   npx -y -p playwright-core node test/live/run.mjs [옵션]
//
//   --engine=mock|google   mock(기본): 로컬 모의 AI 서버로 구조만 확인 (키·비용·호출 제한 없음)
//                          google: 실제 Google 번역 호출
//   --only=이름,이름        sites.json의 일부만
//   --out=폴더              보고서·스크린샷 위치 (기본 .playwright-mcp/live/<날짜시각>)
//   --strict               실패가 있으면 종료 코드 1 (기본은 항상 0 — 사이트 개편·차단으로도 실패하므로 막지 않는다)
//
// 통과 기준이 아니라 점검이다. python3 test/run.py 가 통과 기준이고, 이 스크립트는 보고서만 남긴다.
// 로그인이 필요한 페이지(Gmail 등)는 다루지 않는다. 임시 프로필을 쓰며 개인 계정·실제 키를 쓰지 않는다.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v === undefined ? true : v];
}));
const ENGINE = args.engine === 'google' ? 'google' : 'mock';
const now = new Date();
const stamp = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[:T]/g, '-'); // 현지 시각
const OUT = path.resolve(args.out || path.join(ROOT, '.playwright-mcp/live', stamp));

// playwright-core는 저장소에 넣지 않는다: npx가 PATH에 넣어 준 위치에서 찾는다
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const bases = [ROOT, ...(process.env.PATH || '').split(path.delimiter)
    .filter((p) => p.endsWith(path.join('node_modules', '.bin'))).map((p) => path.dirname(p))];
  for (const base of bases) {
    try { return require(require.resolve('playwright-core', { paths: [base] })); } catch { /* 다음 위치 */ }
  }
  console.error('playwright-core를 찾지 못했습니다.\n  npx -y -p playwright-core node test/live/run.mjs');
  process.exit(2);
}

// 확장을 올릴 수 있는 브라우저(Chromium / Chrome for Testing). 일반 Chrome은 --load-extension을 막는다.
function findBrowser() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || (process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library/Caches/ms-playwright') : path.join(os.homedir(), '.cache/ms-playwright'));
  const dirs = fs.existsSync(cache)
    ? fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]) : [];
  for (const dir of dirs) {
    const found = (function walk(p, depth) {
      if (depth > 6) return null;
      for (const e of fs.readdirSync(p, { withFileTypes: true })) {
        const full = path.join(p, e.name);
        if (e.isFile() && /^(Google Chrome for Testing|Chromium|chrome)$/.test(e.name)) return full;
        if (e.isDirectory() && !e.name.endsWith('.lproj')) { const r = walk(full, depth + 1); if (r) return r; }
      }
      return null;
    })(path.join(cache, dir), 0);
    if (found) return found;
  }
  console.error('Chromium을 찾지 못했습니다. `npx playwright install chromium` 을 실행하거나 CHROME_PATH를 지정하세요.');
  process.exit(2);
}

// 패키지에 들어가는 파일만 임시 폴더에 복사해 올린다 (저장소의 다른 파일이 섞이지 않게)
function stageExtension() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotdog-live-ext-'));
  for (const item of ['manifest.json', 'popup.html', 'popup.js', 'popup.css', 'icons.js', 'background.js', 'content', 'content.css', 'youtube-main.js', 'icons']) {
    fs.cpSync(path.join(ROOT, item), path.join(dir, item), { recursive: true });
  }
  return dir;
}

// 모의 AI 서버: "[번호] 원문" 줄마다 "[번호] 번역문"으로 답한다
function startMockServer() {
  let hits = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      hits++;
      let content = '번역문';
      try {
        const user = JSON.parse(body).messages.at(-1).content;
        const lines = [...user.matchAll(/^\[(\d+)\] (.*)$/gm)];
        if (lines.length) content = lines.map((m) => `[${m[1]}] 〔번역〕 ${m[2].slice(0, 80)}`).join('\n');
      } catch { /* 형식이 달라도 한 줄은 돌려준다 */ }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, hits: () => hits })));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (promise, ms, label) => Promise.race([promise, sleep(ms).then(() => { throw new Error(`${label}: ${ms / 1000}초 안에 끝나지 않음`); })]);

// 페이지 안에서 재는 값
const measure = () => {
  const root = document.querySelector('#hotdog-ui-root')?.shadowRoot;
  const fab = root?.querySelector('.hotdog-fab-container');
  const img = root?.querySelector('.hotdog-fab-img');
  const translations = [...document.querySelectorAll('.hotdog-translation')];
  return {
    uiRoot: !!root,
    fabVisible: !!fab && getComputedStyle(fab).display !== 'none' && fab.getBoundingClientRect().width > 0,
    fabImageLoaded: !!img && img.complete && img.naturalWidth > 0,
    fabActive: !!root?.querySelector('.hotdog-fab-main.hotdog-fab--active'),
    translations: translations.length,
    visibleTranslations: translations.filter((el) => el.getClientRects().length > 0).length,
    leftovers: document.querySelectorAll('.hotdog-translation, .hotdog-loading, .hotdog-gmail-subject-wrap').length,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    toast: root?.querySelector('.hotdog-error-toast-text')?.textContent || null,
    ytButton: !!document.querySelector('.hotdog-yt-btn'),
    // 같은 번역문이 바로 붙어서 두 번 나온 곳 (한 원문을 두 번 수집한 경우)
    duplicates: (() => {
      const byText = new Map();
      const found = [];
      for (const el of translations) {
        const text = el.textContent.trim();
        if (text.length < 20 || el.getClientRects().length === 0) continue;
        const top = el.getBoundingClientRect().top;
        const prev = byText.get(text);
        if (prev !== undefined && Math.abs(top - prev) < 80) found.push(text.slice(0, 60));
        byText.set(text, top);
      }
      return found;
    })(),
    bodyText: (document.body?.innerText || '').slice(0, 400),
    title: document.title.slice(0, 80),
  };
};

async function checkSite(ctx, sw, site, engineKey) {
  const result = { name: site.name, url: site.url, status: 'pass', problems: [], notes: [] };
  const fail = (msg) => { result.status = 'fail'; result.problems.push(msg); };
  const page = await ctx.newPage();
  const extErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && (m.location().url || '').startsWith('chrome-extension://')) extErrors.push(m.text().slice(0, 200));
  });
  const send = (message) => sw.evaluate(async ({ url, message }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === url) || tabs.find((t) => t.active && /^https?:/.test(t.url || ''));
    if (!tab) return { success: false, error: '탭을 찾지 못함' };
    try { return await chrome.tabs.sendMessage(tab.id, message); } catch (e) { return { success: false, error: 'content script 응답 없음: ' + e.message }; }
  }, { url: page.url(), message });

  try {
    let response;
    try {
      response = await page.goto(site.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch (err) {
      // 접속 자체가 안 된 것은 확장 문제가 아니다
      result.status = 'blocked';
      result.problems.push('접속 실패: ' + String(err.message).split('\n')[0].slice(0, 120));
      return result;
    }
    await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
    await sleep(2500); // 지연 로딩되는 본문
    const status = response?.status() ?? 0;
    // 봇 확인 화면은 스스로 다시 이동하므로, 이동 중이면 한 번 더 기다렸다 잰다
    const before = await page.evaluate(measure).catch(async () => { await sleep(4000); return page.evaluate(measure); });
    result.httpStatus = status;
    result.title = before.title;
    const BLOCK_RE = /just a moment|access denied|are you a robot|verify you are human|blocked by network security|unusual traffic|captcha|human verification/i;
    if (status >= 400 || BLOCK_RE.test(before.title) || BLOCK_RE.test(before.bodyText)) {
      result.status = 'blocked';
      result.problems.push(`사이트가 자동 접속을 막음 (HTTP ${status}, "${before.title}")`);
      await page.screenshot({ path: path.join(OUT, `${site.name}-blocked.png`) }).catch(() => {});
      return result;
    }
    if (!before.uiRoot) fail('content script가 로드되지 않음 (UI 루트 없음)');
    if (!before.fabVisible) fail('FAB이 보이지 않음');
    else if (!before.fabImageLoaded) fail('FAB의 핫도그 그림이 로드되지 않음');
    await page.screenshot({ path: path.join(OUT, `${site.name}-1-before.png`) });

    // 번역 (팝업이 보내는 것과 같은 메시지)
    const started = Date.now();
    const tr = await withTimeout(send({ action: 'translate', targetLang: 'ko', engine: engineKey }), 120000, '번역');
    result.translateMs = Date.now() - started;
    await sleep(500);
    const after = await page.evaluate(measure);
    result.count = tr?.count ?? 0;
    result.translations = after.translations;
    result.visibleTranslations = after.visibleTranslations;
    if (!tr?.success) fail('번역 실패: ' + (tr?.error || '응답 없음'));
    else if (result.count < site.minBlocks) fail(`번역된 블록이 적음: ${result.count}개 (기대 ${site.minBlocks}개 이상)`);
    if (tr?.success && after.translations === 0) fail('응답은 성공인데 화면에 번역문이 없음');
    if (tr?.success && result.count > 0 && !after.fabActive) fail('번역 뒤 FAB이 완료 표시로 바뀌지 않음');
    if (after.duplicates.length) fail(`같은 번역문이 연달아 두 번 붙음 ${after.duplicates.length}곳 (예: "${after.duplicates[0]}")`);
    if (after.toast) result.notes.push('토스트: ' + after.toast.slice(0, 120));
    const grew = after.scrollWidth - before.scrollWidth;
    result.overflowPx = Math.max(0, grew);
    if (before.scrollWidth <= before.clientWidth + 1 && after.scrollWidth > after.clientWidth + 1) fail(`번역 뒤 가로 스크롤이 생김 (+${grew}px)`);
    else if (grew > 2) result.notes.push(`페이지 폭이 ${grew}px 늘어남 (원래도 가로 스크롤이 있던 페이지)`);
    const state = await send({ action: 'getState' });
    if (tr?.success && result.count > 0 && !state?.pageTranslated) fail('getState가 번역된 상태를 알려 주지 않음');
    await page.screenshot({ path: path.join(OUT, `${site.name}-2-translated.png`) });

    if (site.youtube) {
      const ok = await page.waitForSelector('.hotdog-yt-btn', { timeout: 10000 }).then(() => true, () => false);
      if (!ok) fail('YouTube 플레이어에 자막 번역 버튼이 없음');
      else {
        await page.hover('.html5-video-player').catch(() => {});
        const box = await page.locator('.hotdog-yt-btn').boundingBox().catch(() => null);
        if (box) {
          result.notes.push(`플레이어 버튼 ${Math.round(box.width)}×${Math.round(box.height)}px`);
          await page.screenshot({ path: path.join(OUT, `${site.name}-3-player-button.png`), clip: { x: Math.max(0, box.x - 160), y: Math.max(0, box.y - 20), width: 360, height: box.height + 40 } }).catch(() => {});
        }
      }
    }

    // 제거
    const rm = await withTimeout(send({ action: 'remove' }), 15000, '제거');
    await sleep(300);
    const cleaned = await page.evaluate(measure);
    if (!rm?.success) fail('제거 실패: ' + (rm?.error || '응답 없음'));
    if (cleaned.leftovers > 0) fail(`제거 뒤에도 번역 요소가 ${cleaned.leftovers}개 남음`);
    if (cleaned.fabActive) fail('제거 뒤에도 FAB이 완료 표시로 남음');
    if (extErrors.length) fail('확장 스크립트 콘솔 오류: ' + [...new Set(extErrors)].slice(0, 3).join(' | '));
  } catch (err) {
    fail(String(err.message || err).split('\n')[0].slice(0, 200));
    await page.screenshot({ path: path.join(OUT, `${site.name}-error.png`) }).catch(() => {});
  } finally {
    await page.close().catch(() => {});
  }
  return result;
}

const { chromium } = loadPlaywright();
fs.mkdirSync(OUT, { recursive: true });
let sites = JSON.parse(fs.readFileSync(path.join(HERE, 'sites.json'), 'utf8'));
if (typeof args.only === 'string') sites = sites.filter((s) => args.only.split(',').includes(s.name));

const mock = ENGINE === 'mock' ? await startMockServer() : null;
const extDir = stageExtension();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hotdog-live-profile-'));
const ctx = await chromium.launchPersistentContext(profile, {
  executablePath: findBrowser(),
  headless: false, // 확장은 새 헤드리스 모드에서만 로드된다 (아래 --headless=new)
  viewport: { width: 1280, height: 800 },
  locale: 'en-US',
  args: ['--headless=new', `--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
});
const results = [];
try {
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  let engineKey = 'google';
  if (mock) {
    engineKey = 'ai:live-mock';
    await sw.evaluate((port) => chrome.storage.local.set({
      engine: 'ai:live-mock',
      aiServers: [{ id: 'live-mock', name: '실사이트 점검용 모의 서버', endpoint: `http://127.0.0.1:${port}/v1`, model: 'mock', apiKey: '' }],
    }), mock.port);
  }
  console.log(`실사이트 점검 · 엔진: ${ENGINE} · 대상 ${sites.length}곳\n`);
  for (const site of sites) {
    const r = await checkSite(ctx, sw, site, engineKey);
    results.push(r);
    const mark = { pass: 'PASS   ', fail: 'FAIL   ', blocked: 'BLOCKED' }[r.status];
    console.log(`${mark} ${r.name.padEnd(15)} 번역 ${String(r.count ?? '-').padStart(4)}블록  ${r.translateMs ? (r.translateMs / 1000).toFixed(1) + '초' : ''}`);
    for (const p of r.problems) console.log(`          - ${p}`);
    for (const n of r.notes) console.log(`          · ${n}`);
  }
} finally {
  await ctx.close().catch(() => {});
  mock?.server.close();
  fs.rmSync(profile, { recursive: true, force: true });
  fs.rmSync(extDir, { recursive: true, force: true });
}

const tally = (s) => results.filter((r) => r.status === s).length;
const summary = `통과 ${tally('pass')} · 실패 ${tally('fail')} · 차단 ${tally('blocked')}`;
const md = [
  `# 실사이트 점검 (${stamp}, 엔진 ${ENGINE})`, '', summary, '',
  '| 사이트 | 결과 | 번역 블록 | 걸린 시간 | 내용 |', '|---|---|---|---|---|',
  ...results.map((r) => `| [${r.name}](${r.url}) | ${r.status} | ${r.count ?? '-'} | ${r.translateMs ? (r.translateMs / 1000).toFixed(1) + '초' : '-'} | ${[...r.problems, ...r.notes].join('<br>') || ''} |`),
].join('\n');
fs.writeFileSync(path.join(OUT, 'report.md'), md + '\n');
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ stamp, engine: ENGINE, results }, null, 2));
console.log(`\n${summary}\n보고서: ${path.join(OUT, 'report.md')}`);
process.exit(args.strict && tally('fail') > 0 ? 1 : 0);
