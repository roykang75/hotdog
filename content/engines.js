// 번역 엔진 호출 (Google 번역 / OpenAI 호환 AI) — 실제 네트워크 요청은 background가 수행
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('engines')) return;
  H.loaded.add('engines');

  const {
    callBackground,
  } = H.imports;

  // 바이트 ~900자 기준으로 구두점/공백 경계에서 분할 위치 선택
  function findSplitIndex(text) {
    const mid = Math.floor(text.length / 2);
    const window = Math.floor(text.length / 4);
    // 중앙부에서 구두점 → 공백 순으로 근접 탐색
    for (const re of [/[.!?。！？]\s?/g, /[,、]\s?/g, /\s/g]) {
      let best = -1;
      let m;
      while ((m = re.exec(text))) {
        const end = m.index + m[0].length;
        if (Math.abs(end - mid) <= window && Math.abs(end - mid) < Math.abs(best - mid)) {
          best = end;
        }
      }
      if (best > 0) return best;
    }
    return mid;
  }

  async function translateTextGoogle(text, targetLang) {
    // 긴 텍스트는 분할 번역 (URL 길이 제한 ~2000자, 바이트 기준)
    if (encodeURIComponent(text).length > 1800) {
      const splitIdx = findSplitIndex(text);
      const part1 = text.slice(0, splitIdx);
      const part2 = text.slice(splitIdx);
      const [r1, r2] = await Promise.all([
        translateTextGoogle(part1, targetLang),
        translateTextGoogle(part2, targetLang),
      ]);
      return r1 + r2;
    }
    // Background service worker를 통해 CORS 우회
    const response = await callBackground({ action: 'googleTranslate', text, targetLang });
    if (!response?.success) throw new Error(response?.error || 'Translation failed');
    return response.translated;
  }

  const LANG_NAMES = {
    ko: 'Korean', en: 'English', ja: 'Japanese',
    'zh-CN': 'Simplified Chinese', 'zh-TW': 'Traditional Chinese',
    es: 'Spanish', fr: 'French', de: 'German',
    pt: 'Portuguese', vi: 'Vietnamese', th: 'Thai', ru: 'Russian',
  };

  // OpenAI 호환 chat/completions 호출.
  // 서버 주소와 API 키는 background가 저장소에서 직접 읽으므로 여기서는 서버 id만 넘긴다.
  // (https 페이지 → http AI 서버 요청의 혼합 콘텐츠 차단도 background 경유로 함께 우회)
  // purpose: 'translate' | 'summarize' — 요청의 목적을 반드시 밝힌다.
  //   서버별 "번역 시 thinking 끄기" 설정은 background가 'translate' 요청에만 적용한다.
  async function chatWithAI(ai, messages, purpose) {
    if (purpose !== 'translate' && purpose !== 'summarize') throw new Error('AI 요청의 목적이 지정되지 않았습니다.');
    const resp = await callBackground({ action: 'aiChat', serverId: ai.serverId, messages, purpose });
    if (!resp?.success) throw new Error(resp?.error || 'AI 요청 실패');
    return resp.content || '';
  }

  async function translateTextWithAI(texts, targetLang, ai) {
    const langName = LANG_NAMES[targetLang] || targetLang;
    const numbered = texts.map((t, i) => `[${i}] ${t}`).join('\n');

    const content = await chatWithAI(ai, [
      {
        role: 'system',
        content: `You are a translator. Translate each numbered line to ${langName}. Output ONLY the translated lines in the same [N] format. Do not add any explanation.`,
      },
      { role: 'user', content: numbered },
    ], 'translate');

    const results = new Array(texts.length).fill('');
    // 모델이 [0], 0., (0), 0) 등 다양한 포맷으로 응답하더라도 파싱
    const numberedRe = /^\s*(?:\[(\d+)\]|\((\d+)\)|(\d+)[.)])\s*(.+)/;
    for (const line of content.split('\n')) {
      const match = line.match(numberedRe);
      if (match) {
        const idx = parseInt(match[1] || match[2] || match[3], 10);
        if (idx >= 0 && idx < texts.length) results[idx] = match[4].trim();
      }
    }
    return results;
  }

  Object.assign(H, {
    LANG_NAMES, findSplitIndex, translateTextGoogle, translateTextWithAI, chatWithAI,
  });
})();
