// 아주 작은 브라우저용 테스트 러너. test()로 등록하고 runTests()로 순서대로 실행한다.
// 결과는 window.__results 에 남고, iframe 안에서 돌면 부모(test/index.html)에 postMessage로 알린다.
(() => {
  const tests = [];

  window.test = (name, fn) => tests.push({ name, fn });
  window.wait = (ms) => new Promise((r) => setTimeout(r, ms));

  window.assert = (cond, message) => {
    if (!cond) throw new Error(message || 'assertion failed');
  };
  window.assertEqual = (actual, expected, message) => {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${message ? message + ': ' : ''}expected ${e}, got ${a}`);
  };
  // 조건이 참이 될 때까지 기다린다 (고정 sleep 대신 사용)
  window.waitFor = async (cond, message, timeoutMs = 3000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await cond()) return;
      await window.wait(10);
    }
    throw new Error('timeout: ' + (message || 'condition'));
  };

  window.runTests = async () => {
    const details = [];
    for (const t of tests) {
      try {
        await t.fn();
        details.push({ name: t.name, ok: true });
      } catch (err) {
        details.push({ name: t.name, ok: false, error: err.message });
      }
    }
    const failed = details.filter((d) => !d.ok).length;
    const results = { page: location.pathname, passed: details.length - failed, failed, details };
    window.__results = results;

    // 결과 표시는 모든 테스트가 끝난 뒤에 — 도중에 넣으면 번역 대상 수집에 섞인다
    const pre = document.createElement('pre');
    pre.id = 'test-results';
    pre.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483647;margin:0;padding:10px 12px;max-height:90vh;overflow:auto;background:#111;color:#eee;font:12px/1.5 ui-monospace,monospace;border-radius:6px;';
    pre.textContent = details.map((d) => `${d.ok ? 'PASS' : 'FAIL'}  ${d.name}${d.ok ? '' : '\n      ' + d.error}`).join('\n')
      + `\n\n${results.passed} passed, ${failed} failed`;
    document.body.appendChild(pre);

    if (window.parent !== window) window.parent.postMessage({ hotdogTest: results }, '*');
    return results;
  };
})();
