// 확장 UI(FAB·요약 카드·선택 번역 툴팁)용 CSS.
// Shadow DOM에 constructable stylesheet로 넣기 위해 문자열로 둔다 —
// <link>/<style>과 달리 페이지 CSP의 영향을 받지 않고, web_accessible_resources도 필요 없다.
(() => {
  const H = window.__hotdog;
  if (!H || H.loaded.has('ui-style')) return;
  H.loaded.add('ui-style');

  H.UI_CSS = String.raw`
/* Shadow DOM 안쪽 기본값 — 페이지 글꼴/색을 물려받지 않도록 여기서 정한다 */
.hotdog-ui {
  display: contents;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px;
  line-height: 1.5;
  color: #1a1a1a;
  color-scheme: light;
}

@keyframes hotdog-fadein {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}

/* 플로팅 번역 버튼 (FAB) */
/* 호스트 페이지의 테마/필터 영향 차단 */
.hotdog-fab {
  position: fixed;
  bottom: 30px;
  right: 24px;
  width: 44px !important;
  height: 44px !important;
  border-radius: 50% !important;
  border: none !important;
  background: #ffffff !important;
  color: #111827 !important;
  box-shadow: 0 2px 10px rgba(0,0,0,0.15) !important;
  font-size: 22px !important;
  font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", system-ui, -apple-system, sans-serif !important;
  font-weight: normal !important;
  cursor: pointer;
  z-index: 2147483647;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
  opacity: 0.7;
  filter: none !important;
  -webkit-filter: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  mix-blend-mode: normal !important;
  text-shadow: none !important;
  color-scheme: light;
}

.hotdog-fab:hover {
  opacity: 1;
  box-shadow: 0 4px 16px rgba(0,0,0,0.2) !important;
  transform: scale(1.1);
  background: #ffffff !important;
}

.hotdog-fab--active {
  background: #fee2e2 !important;
  opacity: 1;
}

/* 번역 중: 핫도그가 "데워지는" 효과 (그릴 위 따뜻한 배경 + 바닥 열기 + 김 + 지글거림) */
.hotdog-fab--loading,
.hotdog-fab--loading:hover {
  background: radial-gradient(circle at 50% 38%,
    #fcd34d 0%, #f59e0b 58%, #ea580c 100%) !important;
  color: #ffffff !important;
  opacity: 1 !important;
  transform: none !important;
  position: relative !important;
  inset: auto !important; /* base의 bottom/right가 relative 오프셋으로 적용돼 FAB이 이동하는 것 방지 */
  overflow: visible !important;
  box-shadow: 0 0 16px rgba(234, 88, 12, 0.55) !important;
  animation: none !important;
}

/* 바닥에서 차오르는 열기 글로우 (가운데는 투명 → 🌭 유지) */
.hotdog-fab--loading::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: radial-gradient(circle at 50% 118%,
    rgba(239, 68, 68, 0.75) 0%,
    rgba(251, 146, 60, 0.35) 42%,
    rgba(255, 255, 255, 0) 70%);
  animation: hotdog-fab-heat 1.1s ease-in-out infinite;
  pointer-events: none;
}

@keyframes hotdog-fab-heat {
  0%, 100% { opacity: 0.3; }
  50%      { opacity: 1; }
}

/* 위로 피어오르는 김(steam) — 3가닥이 떠오르며 사라짐 */
.hotdog-fab--loading::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 1px;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.9);
  box-shadow: -6px 2px 0 rgba(255, 255, 255, 0.75), 6px 2px 0 rgba(255, 255, 255, 0.75);
  animation: hotdog-fab-steam 1.3s ease-out infinite;
  pointer-events: none;
}

@keyframes hotdog-fab-steam {
  0%   { opacity: 0; transform: translate(-50%, 7px) scale(0.5); }
  35%  { opacity: 0.85; }
  100% { opacity: 0; transform: translate(-50%, -13px) scale(1.15); }
}

/* 지글지글 — 핫도그가 살짝 흔들림 */
.hotdog-fab-emoji {
  display: inline-block;
}

.hotdog-fab--loading .hotdog-fab-emoji {
  animation: hotdog-fab-sizzle 0.36s ease-in-out infinite;
}

@keyframes hotdog-fab-sizzle {
  0%, 100% { transform: translateY(0) rotate(-3.5deg); }
  50%      { transform: translateY(-1px) rotate(3.5deg); }
}

/* FAB 컨테이너 */
.hotdog-fab-container {
  position: fixed;
  bottom: 30px;
  right: 24px;
  z-index: 2147483647;
  display: flex;
  flex-direction: column-reverse;
  align-items: center;
  gap: 6px;
  isolation: isolate;
  filter: none !important;
  -webkit-filter: none !important;
  mix-blend-mode: normal !important;
  color-scheme: light;
}

.hotdog-fab-container .hotdog-fab {
  position: static;
}

/* 요약 FAB */
.hotdog-fab-summary {
  font-size: 18px;
  width: 38px;
  height: 38px;
  opacity: 0 !important;
  pointer-events: none !important;
  transform: scale(0.5) translateY(10px) !important;
  transition: all 0.2s;
}

.hotdog-fab-container:hover .hotdog-fab-summary,
.hotdog-fab-summary.hotdog-fab--loading {
  opacity: 0.7 !important;
  pointer-events: auto !important;
  transform: scale(1) translateY(0) !important;
}

.hotdog-fab-container:hover .hotdog-fab-summary:hover {
  opacity: 1 !important;
  transform: scale(1.1) translateY(0) !important;
}

.hotdog-fab-dragging .hotdog-fab-summary {
  opacity: 0 !important;
  pointer-events: none !important;
}

/* 캡처 FAB (상단) — hover 시 위로 나타남 */
.hotdog-fab-capture {
  font-size: 16px;
  width: 38px;
  height: 38px;
  opacity: 0 !important;
  pointer-events: none !important;
  transform: scale(0.5) translateY(-10px) !important;
  transition: all 0.2s;
}

.hotdog-fab-container:hover .hotdog-fab-capture {
  opacity: 0.7 !important;
  pointer-events: auto !important;
  transform: scale(1) translateY(0) !important;
}

.hotdog-fab-container:hover .hotdog-fab-capture:hover {
  opacity: 1 !important;
  transform: scale(1.1) translateY(0) !important;
}

.hotdog-fab-dragging .hotdog-fab-capture {
  opacity: 0 !important;
  pointer-events: none !important;
}

/* 캡처를 위해 FAB 전체를 잠시 숨김 */
.hotdog-fab-container.hotdog-fab-hidden-capture {
  opacity: 0 !important;
  pointer-events: none !important;
  transition: opacity 0.18s ease !important;
}

/* 팝업 스위치를 껐거나 OTT 사이트일 때 FAB을 표시하지 않음 (단축키·팝업 번역은 유지) */
.hotdog-fab-container.hotdog-fab-hidden {
  display: none !important;
}

/* 요약 슬라이드 카드 */
.hotdog-summary-card {
  position: fixed;
  bottom: 30px;
  right: 80px;
  width: 320px;
  max-height: 400px;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 8px 32px rgba(0,0,0,0.18);
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  animation: hotdog-slide-in 0.25s ease;
  overflow: hidden;
}

@keyframes hotdog-slide-in {
  from { opacity: 0; transform: translateX(20px); }
  to { opacity: 1; transform: translateX(0); }
}

.hotdog-summary-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: #fffbeb;
  border-bottom: 1px solid #f0e6d0;
  font-size: 13px;
  font-weight: 600;
  color: #92400e;
  flex-shrink: 0;
  cursor: grab;
  user-select: none;
}

.hotdog-summary-header:active {
  cursor: grabbing;
}

.hotdog-summary-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.hotdog-summary-copy,
.hotdog-summary-close {
  background: none;
  border: none;
  font-size: 16px;
  cursor: pointer;
  color: #a89880;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 4px;
  transition: all 0.15s;
}

.hotdog-summary-copy:hover,
.hotdog-summary-close:hover {
  color: #1a1a1a;
  background: rgba(0,0,0,0.05);
}

.hotdog-summary-copy,
.hotdog-summary-close {
  position: relative;
}

.hotdog-summary-card [data-tooltip]:hover::after {
  content: attr(data-tooltip);
  position: absolute;
  bottom: -28px;
  left: 50%;
  transform: translateX(-50%);
  background: #9ca3af;
  color: #fff;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 4px;
  white-space: nowrap;
  pointer-events: none;
  z-index: 2147483647;
}

.hotdog-copy-tooltip {
  position: fixed;
  z-index: 2147483647;
  background: #333;
  color: #fff;
  font-size: 13px;
  padding: 6px 14px;
  border-radius: 6px;
  white-space: nowrap;
  pointer-events: none;
  animation: hotdog-tooltip-fade 1.2s ease forwards;
}

@keyframes hotdog-tooltip-fade {
  0% { opacity: 0; }
  15% { opacity: 1; }
  75% { opacity: 1; }
  100% { opacity: 0; }
}

.hotdog-summary-body {
  padding: 12px 14px;
  font-size: 13px;
  line-height: 1.7;
  color: #1a1a1a;
  overflow-y: auto;
  flex: 1;
}

.hotdog-summary-body h2,
.hotdog-summary-body h3,
.hotdog-summary-body h4 {
  margin: 8px 0 4px;
  font-size: 14px;
  font-weight: 700;
  color: #92400e;
}

.hotdog-summary-body ul {
  margin: 4px 0;
  padding-left: 20px;
  list-style-type: disc !important;
}

.hotdog-summary-body li {
  margin: 3px 0;
  display: list-item !important;
}

.hotdog-summary-body p {
  margin: 4px 0;
}

.hotdog-summary-body strong {
  font-weight: 700;
}

.hotdog-summary-body code {
  background: #f3f0eb;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 12px;
}

/* 선택 번역 툴팁 */
.hotdog-selection-tooltip {
  position: absolute;
  z-index: 2147483647;
  max-width: 360px;
  background: #ffffff !important;
  color: #1a1a1a !important;
  border: 1px solid #f0e6d0;
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.5;
  box-shadow: 0 4px 16px rgba(0,0,0,0.15);
  animation: hotdog-fadein 0.15s ease;
  user-select: text;
  isolation: isolate;
  filter: none !important;
  -webkit-filter: none !important;
  mix-blend-mode: normal !important;
  color-scheme: light;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
}

.hotdog-selection-body {
  display: block;
  word-break: break-word;
}

.hotdog-selection-loading {
  color: #92400e;
  font-style: italic;
}

.hotdog-selection-error {
  color: #b91c1c;
}

.hotdog-selection-text {
  color: #1a1a1a;
}
`;
})();
