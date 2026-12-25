# Hotdog Translator

웹 페이지, Gmail, YouTube 자막을 번역하는 Chrome 확장 프로그램.

Google 번역과 OpenAI 호환 API(GPT, Ollama, LM Studio 등)를 지원하며, 다중 AI 서버를 등록하여 전환할 수 있다.

## 주요 기능

- **웹 페이지 번역**: 제목, 본문, 댓글 등 페이지 텍스트를 선택한 언어로 번역 (원문 아래에 번역문 병기)
  - 화면에 보이는 순서대로 위에서부터 번역하고, 번역할 곳마다 처음부터 **번역 중 막대**를 표시
  - 메뉴·태그·사용자 이름·주소처럼 문장이 아닌 UI 조각과 화면에 보이지 않는 글자는 번역하지 않음
- **Gmail 번역**: 이메일 제목, 본문, 목록 뷰 번역
- **YouTube 자막 번역**: 영상 플레이어 위에 번역된 자막을 실시간 오버레이로 표시
- **선택 번역**: 텍스트를 드래그하면 툴팁으로 번역 표시 (전체 번역 캐시 공유)
- **단축키**: `Alt+Shift+T` 번역 토글, `Alt+Shift+H` 번역 숨김/보임
- **플로팅 번역 버튼(FAB)**: 모든 페이지에서 클릭 한 번으로 번역/제거
  - 가로/세로 자유 드래그 이동 + 위치를 `chrome.storage`에 저장하여 탭 간 유지
  - 가운데 버튼 36px, 보조 버튼 30px. 툴팁은 페이지 안쪽 방향으로 표시
  - 호스트 페이지 테마의 영향을 받지 않도록 Shadow DOM으로 스타일 격리
  - **번역 중**에는 김이 오르고 지글거리며, 번역이 끝나면 체크 표시가 붙는다
  - **숨김 버튼(위)**: 마우스를 올리면 나타나며, 누르면 화면 캡처를 위해 FAB을 잠시 숨김(시간 설정 가능)
  - **요약 버튼(아래)**: 마우스를 올리면 나타나며, 요약창을 열고 닫는다
  - 팝업의 **플로팅 버튼 표시** 스위치로 켜고 끌 수 있고, OTT 사이트(넷플릭스·티빙·디즈니+·웨이브 등)에서는 자동으로 숨김
- **다중 번역 엔진**: Google 번역 + OpenAI 호환 AI 서버 (복수 등록/전환 가능)
- **프리셋 지원**: GitHub Models, OpenAI GPT-4o-mini, GPT-5-mini 원클릭 설정
- **로컬/사내 AI 서버 지원**: `http://` 엔드포인트 허용. 모든 AI 호출을 background 서비스워커로 프록시하여 혼합 콘텐츠·CORS 제약을 우회
- **번역 캐싱**: 동일 텍스트 재번역 시 API 호출 없이 즉시 표시 (최대 5000건)
- **페이지 요약**: AI로 페이지 내용 요약 (마크다운 렌더링, 캐싱, 복사 지원)
- **실패 피드백**: 번역 실패 시 페이지에 에러 토스트 표시 (팝업이 닫혀 있어도 원인 확인 가능)

## 소스 구조

```
hotdog/
├── manifest.json        # Chrome Extension Manifest V3 설정
├── background.js        # Service Worker (Google 번역 + AI 호출, AI 서버 주소·키는 콘텐츠 스크립트가 아닌 여기서 읽음)
├── popup.html / .css    # 팝업 UI (4-View: 메인/설정/서버목록/서버폼)
├── popup.js             # 팝업 로직 (엔진 선택, 서버 CRUD, 설정) — 번역·요약은 요청만 보냄
├── icons.js             # 팝업과 페이지 UI가 함께 쓰는 선 아이콘(SVG) 모음
├── content/             # 콘텐츠 스크립트 (매니페스트에 적힌 순서대로 로드, 빌드 도구 없음)
│   ├── core.js          #   공용 네임스페이스(window.__hotdog), 설정·저장소·background 호출
│   ├── cache.js         #   번역 캐시 (메모리 + chrome.storage, 탭 간 병합)
│   ├── engines.js       #   Google 번역 / AI 호출 (실제 요청은 background)
│   ├── collect.js       #   번역 대상 수집 (일반 페이지, 사이트 전용 수집기, 동일 출처 iframe)
│   ├── ui-style.js      #   확장 UI용 CSS (Shadow DOM에 넣는 문자열)
│   ├── ui.js            #   확장 UI를 담는 Shadow DOM 루트 + 에러 토스트
│   ├── page.js          #   페이지 번역 실행·제거
│   ├── youtube.js       #   YouTube 자막 오버레이 + 플레이어 버튼
│   ├── summary.js       #   페이지 요약 + 요약 카드
│   ├── selection.js     #   선택 번역 툴팁
│   ├── fab.js           #   플로팅 버튼(FAB) + 단축키
│   └── main.js          #   팝업 메시지 처리 + 초기화
├── content.css          # 페이지 DOM에 삽입되는 요소(번역문, 자막 오버레이, YouTube 버튼) 스타일
├── youtube-main.js      # YouTube MAIN world 스크립트 (자막 데이터 인터셉트)
├── privacy-policy.html  # 개인정보처리방침
├── build.sh             # Chrome Web Store 업로드용 ZIP 빌드 (런타임 파일만 포함)
├── test/                # 브라우저에서 도는 테스트 (아래 "테스트" 참고)
├── icons/
│   ├── hotdog.svg       # 핫도그 아이콘 원본 (SVG)
│   ├── icon16.png       # 툴바/확장 아이콘 (투명 배경)
│   ├── icon48.png
│   ├── icon128.png
│   └── webstore-128.png # 스토어 등록용 아이콘 (패키지에는 미포함)
└── docs/
    └── privacy-policy.html  # GitHub Pages 개인정보처리방침
```

### 주요 파일 설명

| 파일 | 역할 |
|------|------|
| `manifest.json` | 권한(`activeTab`, `storage`, `scripting`), 호스트 권한(`*://*/*` — 임의 AI 엔드포인트 호출용), 콘텐츠 스크립트 로드 순서, MAIN world 스크립트 등록 |
| `background.js` | Google 번역 + AI(`/chat/completions`) 호출을 대신 수행하는 Service Worker (혼합 콘텐츠·CORS 우회). 메시지로는 서버 id만 받고 주소·API 키는 저장소에서 직접 읽음. 콘텐츠 스크립트의 저장소 읽기·쓰기도 허용된 키에 한해 대행 |
| `popup.js` | 엔진 드롭다운, AI 서버 등록/수정/삭제, 프리셋, 설정, 캐시 삭제, FAB 표시 스위치. 번역·요약은 활성 탭에 `translate`/`summarize` 요청만 보냄 |
| `content/*.js` | 번역 대상 수집, 페이지·선택·자막 번역, 요약, 캐시, FAB. 팝업에서 눌러도 FAB에서 눌러도 같은 함수가 실행됨 |
| `content.css` | 번역 텍스트, 자막 오버레이, YouTube 버튼 스타일 (FAB 등 확장 UI 스타일은 `content/ui-style.js`) |
| `youtube-main.js` | MAIN world에서 fetch/XHR 인터셉트로 YouTube 자막(timedtext) 데이터 캡처, 플레이어 API 폴백 |

### 콘텐츠 스크립트 구조

- `content/`의 각 파일은 IIFE이며, 공용 객체 `window.__hotdog`에 함수를 내보내고(`Object.assign(H, {...})`) 앞선 파일의 것을 `const { a, b } = H.imports`로 꺼내 쓴다. 파일 순서는 `manifest.json`의 `content_scripts[0].js`가 정하며, 순서가 어긋나 아직 없는 이름을 꺼내면 바로 예외가 난다.
- 번역 상태(`H.state`)를 바꾼 쪽은 `stateChanged()`를 부르고, FAB은 `onStateChange()`로 구독해 다시 그린다. 그래서 앞에 로드되는 `page.js`가 뒤의 `fab.js`를 알 필요가 없다.
- 콘텐츠 스크립트는 `chrome.storage`를 직접 쓰지 않는다. `background.js`가 저장소를 확장 문맥 전용(`TRUSTED_CONTEXTS`)으로 제한하고, 허용된 키(언어·엔진·FAB 설정·번역 캐시)만 `storageGet`/`storageSet` 메시지로 대신 읽고 써 준다. AI 서버 주소·API 키(`aiServers`)는 허용 목록에 없다.
- 확장 UI(FAB, 요약 카드, 선택 번역 툴팁, 에러 토스트)는 `<html>` 아래 `#hotdog-ui-root`의 **Shadow DOM** 안에 있어 페이지 CSS와 서로 영향을 주지 않는다. 번역문·자막 오버레이·YouTube 버튼은 페이지 레이아웃을 따라야 하므로 페이지 DOM에 둔다.
- 사이트 전용 수집기(YouTube, Gmail)는 `content/collect.js`의 `SITE_COLLECTORS` 표에 `{ name, match, collect }`로 등록한다.

### YouTube 자막 번역 흐름

1. `youtube-main.js`가 `document_start`에 MAIN world에서 `fetch`/`XHR`을 인터셉트
2. YouTube 플레이어가 자막(timedtext)을 로드하면 데이터 자동 캡처 (자막 데이터만 읽음)
3. 페이지 진입 시 자막 **사전 로딩** — 이때는 플레이어를 건드리지 않고, 이미 받은 자막이나 직접 받을 수 있는 자막만 준비
4. 사용자가 컨트롤 바의 🌭 버튼에 마우스를 올리거나 클릭
   - 아직 자막이 없으면 YouTube 자막을 **화면에서 숨긴 채** 잠깐 켜서 데이터를 받고 바로 끈다 (자동 생성 자막은 이 방법으로만 받을 수 있다)
   - 켜기 전의 YouTube 자막 설정을 그대로 되돌리므로, 새로고침 뒤에 YouTube 자막이 켜져 있지 않다
   - 사용자가 이미 CC를 켜 둔 영상은 건드리지 않고 받은 자막을 그대로 쓴다
5. 자막 세그먼트 병합 → 오버레이 즉시 표시 (원본)
6. 백그라운드에서 점진적 번역 (재생 위치부터) → 번역 자막으로 자동 전환
7. 자막이 없는 영상은 기다리지 않고 바로 안내

### 번역·요약 호출 흐름

팝업은 번역·요약을 직접 하지 않고 활성 탭의 콘텐츠 스크립트에 요청만 보낸다. 실제 네트워크 요청은 **background 서비스워커**가 보낸다.
이렇게 하면 `https` 페이지에서 `http` 로컬 AI 서버를 호출할 때 발생하는 **혼합 콘텐츠 차단**과 **CORS** 제약을 우회할 수 있고, AI 서버 주소와 API 키가 페이지 쪽 스크립트를 거치지 않는다.

```
popup.js ──(tabs.sendMessage: translate / summarize)──► content/main.js
FAB · 단축키 ─────────────────────────────────────────► (같은 함수)
                                                            │
      (runtime.sendMessage: googleTranslate / aiChat { serverId, messages } / storageGet·Set)
                                                            ▼
                                                      background.js ──(fetch)──► Google 번역 / AI 서버
```

### 데이터 저장 (`chrome.storage.local`)

```js
{
  targetLang: "ko",                  // 번역 대상 언어
  engine: "google" | "ai:<uuid>",    // 선택된 번역 엔진
  aiServers: [                       // 등록된 AI 서버 배열
    {
      id: "uuid",
      name: "서버 이름",
      endpoint: "http://192.168.1.13:1234/v1",  // OpenAI 호환 base URL (http 허용)
      model: "gpt-4o-mini",
      apiKey: "sk-..."               // 로컬에만 저장, 외부로 수집되지 않음
    }
  ],
  captureHideSec: 3,                 // 캡처 시 FAB 숨김 시간(초)
  fabVisible: true,                  // 플로팅 버튼 표시 여부 (팝업 스위치)
  fabBottomRatio: 0.05,              // FAB 위치(뷰포트 비율)
  fabRightRatio: 0.02,
  hotdogCache: { ... }               // 번역 캐시 (최대 5000건)
}
```

> 모든 값은 사용자 기기 로컬에만 저장되며 개발자에게 전송되지 않는다. 페이지 텍스트는 번역·요약 목적으로 사용자가 선택한 번역/AI 서비스로만 전송된다.

## 설치 방법

1. 이 저장소를 클론한다.

   ```bash
   git clone https://github.com/roykang75/hotdog.git
   ```

2. Chrome에서 `chrome://extensions` 페이지를 연다.

3. 우측 상단의 **개발자 모드**를 활성화한다.

4. **압축해제된 확장 프로그램을 로드합니다** 버튼을 클릭한다.

5. `hotdog` 폴더를 선택한다.

6. 툴바에 핫도그 아이콘이 나타나면 설치 완료.

## 사용 방법

### 웹 페이지 번역

1. 번역할 웹 페이지에서 **플로팅 🌭 버튼**을 클릭한다. (또는 툴바 아이콘 → 번역, 또는 `Alt+Shift+T`)
2. 번역할 곳마다 회색 **번역 중 막대**가 먼저 나타나고, 위에서부터 차례로 번역문으로 바뀐다.
3. 번역이 완료되면 다시 클릭하여 원본으로 되돌린다.
4. 팝업에서 번역 엔진과 언어를 변경할 수 있다. 현재 탭에 번역이 있으면 팝업의 **페이지 번역** 버튼이 **번역 제거**로 바뀐다.

### 선택 번역

1. 페이지에서 번역하고 싶은 텍스트를 드래그하여 선택한다.
2. 선택 영역 근처에 번역 결과 툴팁이 표시된다.

### YouTube 자막 번역

1. YouTube 영상 페이지에서 컨트롤 바의 **🌭 버튼**을 클릭한다.
2. CC가 꺼져 있어도 자동으로 자막을 로드한다. YouTube 자막(CC) 설정은 바꾸지 않는다.
3. 원본 자막이 즉시 표시되고, 점진적으로 번역된 자막으로 전환된다.
4. 다시 버튼을 클릭하면 자막 오버레이가 제거된다.
5. 자막이 없는 영상에서는 번역할 자막이 없다고 바로 알려 준다.

### Gmail 번역

1. Gmail에서 이메일을 열고 **플로팅 🌭 버튼**을 클릭한다.
2. 이메일 제목과 본문이 번역된다.
3. 목록 뷰에서도 제목과 미리보기가 번역된다.

### 페이지 요약

1. AI 서버가 등록된 상태에서 **플로팅 🌭 버튼**에 마우스를 올리면 아래에 **요약 버튼**이 나타난다.
2. 요약 버튼을 클릭하면 페이지 내용을 AI로 요약하여 요약창에 표시한다. 다시 누르면 닫힌다.
3. 팝업의 **AI 요약** 버튼을 클릭해도 동일하게 동작한다. (번역 엔진이 Google 번역이면 사용할 수 없다)
4. 같은 페이지 재요약 시 캐시에서 즉시 표시된다.
5. 요약 카드는 드래그로 이동 가능하고, 복사 버튼으로 내용을 복사할 수 있다.

### 화면 캡처용 FAB 숨김

1. **플로팅 🌭 버튼**에 마우스를 올리면 위에 **숨김 버튼**(눈 가림 아이콘)이 나타난다.
2. 숨김 버튼을 클릭하면 FAB이 잠시 사라진다 — 그 사이에 화면을 캡처한다.
3. 설정한 시간(기본 3초) 후 FAB이 다시 나타난다.

### 설정

팝업의 **⚙ 설정**에서 다음을 관리한다.

- **AI** — AI 서버 관리(등록/수정/삭제)
- **캡처** — 캡처 숨김 시간(2/3/5/7/10초)
- **데이터** — 번역 캐시 삭제

### AI 서버 등록

1. 팝업 → **⚙ 설정** → **AI 서버 관리**를 클릭한다.
2. **+ 서버 추가** 버튼을 클릭한다.
3. **프리셋** (GitHub Models, OpenAI GPT-4o-mini/5-mini)을 선택하거나 직접 입력한다.
4. 서버 이름, Endpoint URL, Model, API Key를 입력하고 **저장**한다.

OpenAI 호환 API(`/v1/chat/completions`)를 지원하는 서비스라면 모두 사용 가능하다 (OpenAI, Ollama, LM Studio, vLLM 등).
로컬/사내 서버의 `http://` 엔드포인트도 사용할 수 있다. Endpoint는 base URL(예: `http://localhost:1234/v1`)을 입력한다.

#### 번역 시 thinking 끄기

서버 추가·편집 화면의 **번역 시 thinking 끄기** 스위치를 켜면, 그 서버로 보내는 번역 요청(페이지·Gmail·선택·YouTube 자막)에만 thinking을 끄는 값을 넣는다. thinking 모델에서 번역이 훨씬 빨라진다. AI 요약과 Google 번역, 스위치를 끈 서버의 요청은 바뀌지 않는다. 기본값은 꺼짐이고 서버마다 따로 저장한다(`aiServers[].disableThinkingForTranslation`).

끄는 방법은 서버마다 달라서 `background.js`가 서버 종류에 따라 값을 고른다.

| 서버 | 넣는 값 |
|------|---------|
| OpenAI · GitHub Models의 `gpt-5`, `gpt-5-mini`, `gpt-5-nano` | `reasoning_effort: "minimal"` (끌 수는 없고 최소로) |
| OpenAI · GitHub Models의 `gpt-5.1` 이상 | `reasoning_effort: "none"` |
| OpenAI · GitHub Models의 `o1`·`o3`·`o4` 계열 | `reasoning_effort: "low"` (끌 수는 없고 최소로) |
| OpenAI · GitHub Models의 그 밖의 모델 (`gpt-4o-mini` 등) | 넣지 않음 |
| 그 밖의 서버 (LM Studio, Ollama, vLLM, llama.cpp 등) | `reasoning_effort: "none"` + `chat_template_kwargs.enable_thinking: false` |

서버가 이 값을 거절하면(400·422) 값을 하나씩 덜어 내며 다시 보내고, 끝내 받아 주지 않으면 스위치를 끈 것과 같은 요청으로 번역한다. 통한 방식은 브라우저를 닫을 때까지 기억한다. 값을 조용히 무시하는 서버에서는 오류 없이 thinking이 켜진 채로 번역된다.

## 빌드

```bash
bash build.sh
# hotdog-v{version}.zip 생성 (런타임 파일만 포함)
```

## 테스트

브라우저에서 도는 테스트가 `test/`에 있다. `chrome` API를 흉내 낸 대역 위에서 실제 소스 파일을 그대로 로드해 검증한다 (설치·빌드 불필요, Python 3와 Chrome만 있으면 된다).

```bash
python3 test/run.py             # 창 없는 Chrome으로 전체 실행, 실패가 있으면 종료 코드 1

python3 test/server.py          # 눈으로 보며 돌릴 때: 기본 포트 8765
# 브라우저에서 http://127.0.0.1:8765/test/ 를 열면 전체가 실행되고 결과가 표시된다
```

`main`에 푸시하거나 PR을 열면 GitHub Actions(`.github/workflows/test.yml`)가 `test/run.py`를 실행한다.

| 페이지 | 대상 |
|------|------|
| `test/pages/page.html` | 페이지 번역(대상 수집·제외 규칙, 번역 순서, 번역 중 막대), 요약, 캐시, FAB 상태·스위치, 선택 번역, Shadow DOM 격리 |
| `test/pages/table.html` | 컨테이너·문단 태그가 없는 표 레이아웃 페이지의 번역 대상 수집 |
| `test/pages/popup.html` | 팝업이 보내는 요청, 스위치, 서버 저장, thinking 스위치 |
| `test/pages/background.html` | `background.js`의 AI/Google 호출, 키 처리, 에러 마스킹, thinking 끄기 값과 재시도 |
| `test/pages/ymain.html` | `youtube-main.js`의 자막 캡처(숨긴 채 켜기, 설정 복원)와 json3/srv1/srv3 파싱 |
| `test/pages/watch.html` | YouTube 자막 번역 (사전 로딩, 재생 위치 우선, 취소, 캐시) — `http://youtube.com.localhost:8765/watch?v=test` 로 열린다 |

대역 위에서 도는 테스트라 실제 확장 권한, 실제 YouTube/Gmail 화면, 실제 AI 서버와의 동작은 확인하지 못한다. 그 부분은 확장을 로드해서 직접 확인한다.

### 실사이트 점검

위 테스트는 만든 페이지에서만 돈다. 실제 공개 사이트에서 번역 → 제거가 도는지는 따로 점검한다. 사이트 개편이나 접속 차단으로도 실패하므로 **통과 기준이 아니며**, 보고서만 남긴다 (CI에서 돌리지 않는다).

```bash
npx -y -p playwright-core node test/live/run.mjs                # 모의 AI 서버로 구조만 확인 (키·비용 없음)
npx -y -p playwright-core node test/live/run.mjs --engine=google # 실제 Google 번역 호출
npx -y -p playwright-core node test/live/run.mjs --only=mdn,bbc-news
```

- 대상은 `test/live/sites.json`에 있다 — Wikipedia(영·일·중), GitHub, MDN, BBC, Guardian, Hacker News, Lobsters, arXiv, Python 문서, YouTube 12곳 (로그인 없이 열리는 페이지만. Gmail 같은 개인 페이지는 넣지 않는다).
- 사이트마다 확인하는 것: content script 로드, FAB과 그림 표시, 번역 블록 수, 같은 번역문 중복, 가로 스크롤 발생, 제거 뒤 남은 요소, 확장 콘솔 오류, YouTube 플레이어 버튼.
- 결과는 `통과 / 실패 / 차단`으로 나뉜다. 차단은 사이트가 자동 접속을 막은 것으로 확장 문제가 아니다.
- 보고서와 스크린샷은 `.playwright-mcp/live/<날짜시각>/`에 남는다. Chromium이 없으면 `npx playwright install chromium`.

## 개인정보처리방침

[개인정보처리방침](https://roykang75.github.io/hotdog/docs/privacy-policy.html)

## 라이선스

MIT
