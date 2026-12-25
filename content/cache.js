// 번역 캐시 (메모리 Map + chrome.storage.local의 hotdogCache). 페이지·선택·자막 번역이 함께 쓴다.
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('cache')) return;
  H.loaded.add('cache');

  const { storageGet, storageSet } = H.imports;

  const CACHE_MAX = 5000;

  // Map의 삽입 순서를 LRU 순서로 쓴다 (앞쪽이 오래된 항목)
  const transCache = new Map();
  let cacheLoaded = false;

  // 팝업의 "캐시 삭제"가 이 탭에 전달될 때마다 증가 — 진행 중이던 저장이
  // 삭제 직전에 읽은 옛 캐시를 되살리지 않도록 세대를 구분한다.
  let cacheGen = 0;

  async function readStoredCache() {
    try {
      return (await storageGet('hotdogCache')).hotdogCache || {};
    } catch {
      return {};
    }
  }

  async function loadCache() {
    if (cacheLoaded) return;
    for (const [k, v] of Object.entries(await readStoredCache())) transCache.set(k, v);
    cacheLoaded = true;
  }

  function clearMemoryCache() {
    cacheGen++;
    transCache.clear();
  }

  // 오래된 항목부터 지워 max개 이하로 맞춘다
  function trimCache(max) {
    let over = transCache.size - max;
    if (over <= 0) return;
    for (const k of [...transCache.keys()]) {
      if (over-- <= 0) break;
      transCache.delete(k);
    }
  }

  async function writeCache() {
    try {
      await storageSet({ hotdogCache: Object.fromEntries(transCache) });
    } catch {
      // 용량 초과 등으로 저장이 실패하면 오래된 절반을 버리고 한 번만 재시도
      trimCache(Math.floor(transCache.size / 2));
      await storageSet({ hotdogCache: Object.fromEntries(transCache) }).catch(() => {});
    }
  }

  async function saveCache() {
    // 탭마다 메모리 캐시가 따로 있으므로, 통째로 덮어쓰면 다른 탭이 저장한 항목이 사라진다.
    // 저장 직전에 저장소를 다시 읽어 이 탭에 없는 항목을 (오래된 쪽으로) 병합한다.
    const gen = cacheGen;
    const stored = await readStoredCache();
    if (gen === cacheGen) {
      const mine = [...transCache];
      transCache.clear();
      for (const [k, v] of Object.entries(stored)) transCache.set(k, v);
      for (const [k, v] of mine) {
        transCache.delete(k);
        transCache.set(k, v);
      }
    }
    trimCache(CACHE_MAX);
    await writeCache();
    // 쓰는 도중에 "캐시 삭제"가 왔다면 방금 쓴 것은 삭제 전 내용이다.
    // 삭제 뒤의 메모리 상태로 다시 써서 옛 항목이 저장소에 되살아나지 않게 한다.
    if (gen !== cacheGen) await writeCache();
  }

  function stringHash(str) {
    // djb2 변형: 첫 200자 key 충돌을 줄이기 위해 전체 문자열 해시
    let h = 5381;
    for (let i = 0; i < str.length; i++) {
      h = (((h << 5) + h) ^ str.charCodeAt(i)) >>> 0;
    }
    return h.toString(16);
  }

  function cacheKey(text, targetLang, engineKey) {
    return `${targetLang}:${engineKey}:${text.length}:${stringHash(text)}`;
  }

  function cacheGet(key) {
    const v = transCache.get(key);
    if (v !== undefined) {
      // LRU 승격: 접근된 항목을 맨 뒤로
      transCache.delete(key);
      transCache.set(key, v);
    }
    return v;
  }

  Object.assign(H, {
    transCache, loadCache, saveCache, clearMemoryCache, cacheKey, cacheGet,
  });
})();
