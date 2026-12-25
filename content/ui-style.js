// 확장 UI(FAB·요약창·선택 번역 말풍선·오류 토스트)용 CSS — D · Signature Compact.
// Shadow DOM에 constructable stylesheet로 넣기 위해 문자열로 둔다 —
// <link>/<style>과 달리 페이지 CSP의 영향을 받지 않는다.
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('ui-style')) return;
  H.loaded.add('ui-style');

  H.UI_CSS = String.raw`
/* Shadow DOM 안쪽 기본값 — 페이지 글꼴/색을 물려받지 않도록 여기서 정한다 */
.hotdog-ui {
  display: contents;
  --hd-bg: #FFF8E7;
  --hd-surface: #FFFDF7;
  --hd-line: #E6CBA8;
  --hd-primary: #FFBE32;
  --hd-brand: #B32C1C;
  --hd-ink: #442719;
  --hd-ink-2: #79543F;
  --hd-ok: #266741;
  font-family: "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", "Segoe UI", system-ui, -apple-system, sans-serif;
  font-size: 13px;
  line-height: 1.5;
  color: var(--hd-ink);
  color-scheme: light;
  -webkit-font-smoothing: antialiased;
}

.hotdog-ui *,
.hotdog-ui *::before,
.hotdog-ui *::after {
  box-sizing: border-box;
}

.hotdog-ui button {
  margin: 0;
  padding: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
}

.hotdog-ui svg { display: block; flex: none; }

.hotdog-ui :focus { outline: none; }
.hotdog-ui :focus-visible {
  outline: 2px solid var(--hd-brand);
  outline-offset: 2px;
}

@keyframes hotdog-fadein {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes hotdog-spin {
  to { transform: rotate(360deg); }
}

.hotdog-spin { animation: hotdog-spin 0.9s linear infinite; }

/* 상단 체커 (4px 정사각 두 줄) */
.hotdog-checker {
  flex: none;
  height: 8px;
  background-color: var(--hd-bg);
  background-image:
    linear-gradient(45deg, var(--hd-brand) 25%, transparent 25%, transparent 75%, var(--hd-brand) 75%),
    linear-gradient(45deg, var(--hd-brand) 25%, transparent 25%, transparent 75%, var(--hd-brand) 75%);
  background-size: 8px 8px;
  background-position: 0 0, 4px 4px;
}

/* ---------- 플로팅 버튼 (FAB) ---------- */
/* 위: 캡처용 숨김 30px · 가운데: 번역 36px · 아래: 요약 30px, 버튼 중심 사이 40px */

.hotdog-fab-container {
  position: fixed;
  bottom: 30px;
  right: 24px;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  width: 36px;
  /* 접혀 있는 보조 버튼 자리가 페이지 클릭을 가로채지 않도록, 보이는 버튼만 포인터를 받는다 */
  pointer-events: none;
  transition: opacity 0.18s ease;
}

.hotdog-fab {
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: 1px solid var(--hd-ink);
  border-radius: 50%;
  background: var(--hd-bg);
  color: var(--hd-ink);
  box-shadow: 0 2px 0 var(--hd-ink);
  pointer-events: auto;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
  transition: background-color 0.15s ease, opacity 0.15s ease, transform 0.15s ease;
}

.hotdog-fab-container:hover .hotdog-fab-main,
.hotdog-fab-container:has(:focus-visible) .hotdog-fab-main,
.hotdog-fab-main.hotdog-fab--active,
.hotdog-fab-main.hotdog-fab--loading {
  background: var(--hd-primary);
}

.hotdog-fab-main.hotdog-fab--loading { cursor: progress; }

.hotdog-fab-img {
  display: block;
  width: 26px;
  height: 26px;
  transform: rotate(-12deg);
  pointer-events: none;
}

/* 번역 중: 김이 오르고 지글거린다 */
.hotdog-fab-steam {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  display: none;
  pointer-events: none;
  color: var(--hd-brand);
}

.hotdog-fab-steam svg {
  position: absolute;
  top: -7px;
  width: 6px;
  height: 12px;
  animation: hotdog-steam 1.3s ease-out infinite;
}

.hotdog-fab-steam svg:nth-child(1) { left: 7px; }
.hotdog-fab-steam svg:nth-child(2) { left: 14px; top: -10px; animation-delay: 0.25s; }
.hotdog-fab-steam svg:nth-child(3) { left: 21px; animation-delay: 0.5s; }

.hotdog-fab-main.hotdog-fab--loading .hotdog-fab-steam { display: block; }

.hotdog-fab-main.hotdog-fab--loading .hotdog-fab-img {
  margin-top: 6px;
  animation: hotdog-sizzle 0.28s ease-in-out infinite alternate;
}

@keyframes hotdog-steam {
  0% { opacity: 0; transform: translateY(3px); }
  35% { opacity: 1; }
  100% { opacity: 0; transform: translateY(-4px); }
}

@keyframes hotdog-sizzle {
  from { transform: rotate(-14deg) translateX(-0.4px); }
  to { transform: rotate(-10deg) translateX(0.4px); }
}

/* 번역 완료 표시 */
.hotdog-fab-check {
  position: absolute;
  left: 20px;
  top: 20px;
  width: 17px;
  height: 17px;
  display: none;
  align-items: center;
  justify-content: center;
  border: 1px solid #fff;
  border-radius: 50%;
  background: var(--hd-brand);
  color: #fff;
  pointer-events: none;
}

.hotdog-fab-main.hotdog-fab--active .hotdog-fab-check { display: flex; }

/* 보조 버튼: 평소에는 접혀 있다가 마우스를 올리거나 키보드 포커스가 들어오면 나타난다 */
.hotdog-fab-aux {
  width: 30px;
  height: 30px;
  opacity: 0;
  pointer-events: none;
}

.hotdog-fab-capture { transform: translateY(10px) scale(0.6); }
.hotdog-fab-summary { transform: translateY(-10px) scale(0.6); }
.hotdog-ui .hotdog-fab-summary { color: var(--hd-brand); }

.hotdog-fab-container:hover .hotdog-fab-aux,
.hotdog-fab-container:has(:focus-visible) .hotdog-fab-aux,
.hotdog-fab-aux.hotdog-fab--loading {
  opacity: 1;
  pointer-events: auto;
  transform: none;
}

.hotdog-fab-aux:hover { background: #FFEFC9; }

/* 가운데 버튼에서 보조 버튼으로 옮겨 가는 사이(7px 틈)에 메뉴가 닫히지 않도록 영역을 잇는다 */
.hotdog-fab-aux::before {
  content: "";
  position: absolute;
  inset: -9px -4px;
  border-radius: 50%;
}

.hotdog-fab-summary.hotdog-fab--loading {
  background: var(--hd-primary);
  color: var(--hd-ink);
  cursor: progress;
}

/* 드래그 중에는 보조 버튼과 툴팁을 숨긴다 */
.hotdog-fab-container.hotdog-fab-dragging .hotdog-fab-aux {
  opacity: 0;
  pointer-events: none;
}

.hotdog-fab-container.hotdog-fab-dragging .hotdog-fab-main { cursor: grabbing; }
.hotdog-fab-container.hotdog-fab-dragging .hotdog-fab .hotdog-fab-tip { display: none; }

/* 캡처를 위한 일시 숨김 */
/* visibility로 숨겨 키보드로도 닿지 않게 한다 */
.hotdog-fab-container.hotdog-fab-hidden-capture { opacity: 0; visibility: hidden; }
.hotdog-fab-container.hotdog-fab-hidden-capture .hotdog-fab { pointer-events: none; }

/* 팝업 스위치로 끔 / OTT 사이트 */
.hotdog-fab-container.hotdog-fab-hidden { display: none; }

/* 툴팁: 페이지 안쪽 방향으로 표시 (버튼이 왼쪽 절반에 있으면 오른쪽으로) */
.hotdog-fab-tip {
  position: absolute;
  top: 50%;
  right: calc(100% + 11px);
  transform: translateY(-50%);
  display: none;
  height: 26px;
  padding: 0 14px;
  border-radius: 7px;
  background: var(--hd-brand);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  line-height: 26px;
  white-space: nowrap;
  pointer-events: none;
}

.hotdog-fab-aux .hotdog-fab-tip { right: calc(100% + 14px); }

.hotdog-fab-container[data-side="left"] .hotdog-fab-tip {
  right: auto;
  left: calc(100% + 11px);
}

.hotdog-fab-container[data-side="left"] .hotdog-fab-aux .hotdog-fab-tip { left: calc(100% + 14px); }

.hotdog-fab:hover .hotdog-fab-tip,
.hotdog-fab:focus-visible .hotdog-fab-tip,
.hotdog-fab-summary.hotdog-fab--loading .hotdog-fab-tip {
  display: block;
}

/* ---------- 요약창 ---------- */

.hotdog-summary-card {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483646;
  display: flex;
  flex-direction: column;
  width: min(320px, calc(100vw - 20px));
  max-height: min(400px, calc(100vh - 20px));
  overflow: hidden;
  border: 1px solid var(--hd-line);
  border-radius: 12px;
  background: var(--hd-bg);
  box-shadow: 0 5px 18px rgba(24, 32, 35, 0.09);
  color: var(--hd-ink);
  animation: hotdog-fadein 0.2s ease;
}

.hotdog-summary-header {
  flex: none;
  display: flex;
  align-items: center;
  height: 49px;
  margin: 0 12px;
  border-bottom: 1px solid var(--hd-line);
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
}

.hotdog-summary-card.hotdog-dragging .hotdog-summary-header { cursor: grabbing; }
.hotdog-summary-grip { margin-left: -1px; color: var(--hd-ink-2); }
.hotdog-summary-mark { margin-left: 8px; color: var(--hd-brand); }

.hotdog-summary-title {
  flex: 1;
  min-width: 0;
  margin-left: 7px;
  font-size: 15px;
  font-weight: 700;
}

.hotdog-summary-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-right: -2px;
}

.hotdog-summary-actions button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--hd-ink);
}

.hotdog-summary-actions button:hover { background: rgba(68, 39, 25, 0.08); }
.hotdog-summary-copy.hotdog-copied { color: var(--hd-ok); }

/* 복사 완료 (1.2초) */
.hotdog-copy-tooltip {
  position: absolute;
  top: 48px;
  right: 25px;
  z-index: 1;
  height: 26px;
  padding: 0 13px;
  border-radius: 7px;
  background: var(--hd-ok);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  line-height: 26px;
  white-space: nowrap;
  pointer-events: none;
}

.hotdog-summary-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 16px 17px 17px;
  overflow-y: auto;
  overscroll-behavior: contain;
  font-size: 14px;
  font-weight: 400;
  line-height: 21px;
  overflow-wrap: anywhere;
}

.hotdog-summary-body > :first-child { margin-top: 0; }
.hotdog-summary-body > :last-child { margin-bottom: 0; }

.hotdog-summary-body h2,
.hotdog-summary-body h3,
.hotdog-summary-body h4 {
  margin: 18px 0 8px;
  color: var(--hd-brand);
  font-size: 14px;
  font-weight: 700;
  line-height: 25px;
}

/* 맨 위 제목은 본문 색의 큰 제목 */
.hotdog-summary-body > :is(h2, h3, h4):first-child {
  margin-bottom: 5px;
  color: var(--hd-ink);
  font-size: 16px;
}

.hotdog-summary-body p { margin: 0 0 10px; }

.hotdog-summary-body ul {
  margin: 0 0 10px;
  padding: 0;
  list-style: none;
}

.hotdog-summary-body ul ul { margin: 6px 0 0 14px; }

.hotdog-summary-body li {
  position: relative;
  margin: 0 0 11px;
  padding-left: 15px;
}

.hotdog-summary-body li:last-child { margin-bottom: 0; }

.hotdog-summary-body li::before {
  content: "";
  position: absolute;
  left: 1px;
  top: 8px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--hd-brand);
}

.hotdog-summary-body strong { font-weight: 700; }

.hotdog-summary-body code {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(68, 39, 25, 0.08);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

/* 안내(AI 미설정) · 실패 */
.hotdog-summary-notice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 0;
  padding: 4px 0 6px;
  font-size: 13px;
  font-weight: 500;
  line-height: 19px;
  white-space: pre-line;
}

.hotdog-summary-notice svg { margin-top: 1px; }
.hotdog-summary-card[data-kind="error"] .hotdog-summary-notice { color: var(--hd-brand); }

/* ---------- 선택 번역 말풍선 ---------- */

.hotdog-selection-tooltip {
  position: absolute;
  z-index: 2147483645;
  max-width: min(360px, calc(100vw - 20px));
  border: 1px solid var(--hd-line);
  border-radius: 10px;
  background: var(--hd-bg);
  box-shadow: 0 4px 10px rgba(24, 32, 35, 0.09);
  color: var(--hd-ink);
  animation: hotdog-fadein 0.15s ease;
}

.hotdog-selection-body {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 14px 14px 14px 13px;
  font-size: 13px;
  font-weight: 600;
  line-height: 19px;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.hotdog-selection-body svg { color: var(--hd-brand); }
.hotdog-selection-error { color: var(--hd-brand); }

/* ---------- 오류 토스트 ---------- */

.hotdog-error-toast {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  z-index: 2147483647;
  display: flex;
  align-items: center;
  gap: 12px;
  width: max-content;
  max-width: min(360px, calc(100vw - 20px));
  padding: 14px 14px 14px 15px;
  border-radius: 12px;
  background: var(--hd-ink);
  box-shadow: 0 5px 15px rgba(24, 32, 35, 0.18);
  color: var(--hd-bg);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  cursor: pointer;
}

.hotdog-error-toast-icon { color: var(--hd-primary); }

.hotdog-error-toast-text {
  flex: 1;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.hotdog-error-toast-close {
  display: flex;
  border: 0;
  background: transparent;
}

.hotdog-ui .hotdog-error-toast-close { color: var(--hd-bg); }

/* 동작 줄이기 설정을 따른다 */
@media (prefers-reduced-motion: reduce) {
  .hotdog-ui *,
  .hotdog-ui *::before,
  .hotdog-ui *::after {
    animation: none !important;
    transition: none !important;
  }
}
`;
})();
