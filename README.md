# Prompt Room

> 잘된 AI 대화를 작업방으로 저장하고, 파일을 넣는 것만으로 반복 실행하세요.

Prompt Room은 결과가 잘 나왔던 AI 대화를 반복 가능한 **작업방**으로 바꾸는 웹앱입니다.
프롬프트와 만족스러운 답변을 넣으면 AI가 반복 규칙을 뽑아 작업방을 만들고, 이후에는 TXT·Markdown·PDF·JPG·PNG 파일을 작업방에 끌어다 놓기만 하면 같은 형식의 새 결과가 나옵니다. 결과를 고치면 그 수정에서 규칙을 학습해 새 버전으로 저장할 수 있습니다.

## 주요 기능

| 기능 | 설명 |
|---|---|
| 잘된 대화로 만들기 | 프롬프트와 답변에서 목적·입력물·말투·분량·구성·필수 포함·제외 규칙을 추출해요. 예시에만 나온 이름·날짜·숫자는 **일회성 정보**로 분리하고, 규칙에 남았는지 앱이 한 번 더 검사해요. |
| 직접 설정하기 | 이름·목적·기본 지시·허용 파일·결과 형식·규칙을 직접 입력해요. |
| 드래그 앤 드롭 실행 | 대시보드 카드나 작업방의 드롭 영역에 파일을 놓으면 바로 실행돼요. 결과는 실시간으로 표시돼요(아티팩트 모드). |
| 결과 카드 보기 | 결과를 요약 상자, 번호 붙은 섹션 카드(위쪽 바로가기), 용어 카드, 중요·주의·팁 상자, 키워드 태그, 체크리스트, 번호 단계, 객관식 보기 칸으로 보여줘요. 문서 보기로도 바꿀 수 있어요. |
| 결과 활용 | 직접 편집, 복사, Markdown·TXT 저장(카드 보기 기호가 들어간 Markdown), 다시 실행, 최근 기록 다시 보기 |
| 규칙 학습 | 수정 요청이나 직접 고친 결과에서 반복 규칙을 찾아 **추가·변경·삭제**를 보여줘요. 변경 목록은 AI의 설명이 아니라 앱이 이전/새 규칙을 직접 비교해 계산해요. 승인해야만 새 버전으로 저장돼요. |
| 버전 기록 | 버전별 날짜·이유·변경 내용, 이전 버전으로 되돌리기(기록은 지워지지 않고 새 버전으로 저장) |
| 결과 모양 3가지 | **문서형**(섹션 카드), **요약 카드형**(한 문장 요약·개념 카드·흐름도·용어 사전·비교 표), **퀴즈형**(한 문제씩 풀기, 누르면 바로 채점·해설, 점수 화면, **새 문제 계속 뽑기**: 이미 낸 문제를 피해 새로 만들고, 더 낼 게 없으면 OX·빈칸·사례 적용·틀린 것 고르기·개념 짝짓기로 유형을 바꾸며, 자료를 다 쓰면 알려 줌). 요약·퀴즈는 AI가 정해진 JSON 구조로 답하고 앱이 검증한 뒤 그려요. |
| 오답노트 | 퀴즈에서 틀린 문제가 작업방별로 쌓이고, 보기 순서를 섞어 다시 풀 수 있어요. 맞히면 빠져요. |
| 샘플 작업방 | 3분 발표 대본방(문서형) · 강의 요약방(요약 카드형) · 시험 문제방(퀴즈형) |

## 폴더 구조

```
prompt-room/
├─ index.html                 앱 셸(빌드 때 CSS·JS가 들어감)
├─ src/
│  ├─ main.ts                 라우터와 앱 시작
│  ├─ app.ts                  공유 상태, 복사·다운로드, AI 연결 안내
│  ├─ types.ts                Room · RunHistory · RuleItem 등 데이터 구조
│  ├─ storage.ts              localStorage 저장(원본 파일은 저장하지 않음)
│  ├─ samples.ts              샘플 작업방과 샘플 대화(가상 데이터)
│  ├─ files.ts                파일 검증, PDF 글자 추출·스캔 쪽 이미지 변환, 큰 이미지 줄이기
│  ├─ markdown.ts             결과를 안전하게 보여주는 렌더러(문서 보기 / 카드 보기)
│  ├─ ai/provider.ts          Claude 연결 자동 선택(아티팩트 기본 기능 / 서버 API)
│  ├─ ai/tasks.ts             extractRoomRules · runRoom(스캔 읽기·긴 문서 나눠 정리 포함) · improveRoomRules, JSON 검증, 규칙 비교
│  ├─ views/                  home · create · room · history · quiz(퀴즈·오답노트) · summary(요약 카드) 화면
│  └─ styles.css
├─ netlify/edge-functions/claude.ts  서버 API(/api/claude, 결과를 흘려보내는 Edge Function). API 키는 여기서만 사용
├─ dist/index.html            빌드 결과(이 파일 하나로 배포)
├─ scripts/build.mjs          TypeScript 번들 + 단일 HTML 생성
├─ tests/                     자동 검증(e2e.mjs, server.test.mts)
├─ .env.example, netlify.toml, package.json, tsconfig.json
```

## AI 연결 방식

앱은 실행 환경을 보고 연결을 자동으로 고릅니다.

1. **Claude 아티팩트로 열었을 때**: claude.ai가 제공하는 Claude 호출 기능을 써요. API 키가 필요 없고, 보는 사람의 Claude 계정 사용량으로 실행돼요. 처음 실행할 때 사용 허용을 묻습니다.
2. **Netlify에 배포했을 때**: 브라우저가 `/api/claude`로 요청하고, Edge Function이 환경변수의 키(`GEMINI_API_KEY` 또는 `ANTHROPIC_API_KEY`)로 AI를 호출해 결과를 실시간으로 흘려보내요. 일반 서버 함수는 10~30초면 끊길 수 있어서, 오래 걸리는 AI 작업도 끝까지 받을 수 있게 Edge Function을 썼어요. 키는 브라우저 코드에 들어가지 않아요.
3. **둘 다 안 될 때**: 가짜 결과를 만들지 않고 화면에 설정 방법을 안내해요.

## 설치와 실행

필요한 것: Node.js 20 이상, (로컬 서버 실행 시) Netlify CLI

```bash
npm install
npm run build          # src/ → dist/index.html
cp .env.example .env   # .env에 API 키 입력
npx netlify dev        # http://localhost:8888 에서 화면과 /api/claude가 함께 실행
```

`dist/index.html`을 파일로 직접 열면 화면은 보이지만 AI 서버가 없어 실행되지 않아요(화면에 안내가 나와요).

## API 설정

배포 서버는 아래 키 중 **하나만** 있으면 돼요. 둘 다 있으면 Claude를 우선 써요.

| 환경변수 | 설명 |
|---|---|
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com)에서 무료로 발급하는 Gemini 키. 카드 등록 없이 무료 등급으로 쓸 수 있어요(요청 한도가 낮아요). |
| `GEMINI_MODEL` | 선택. 기본값 `gemini-3.8-flash` |
| `ANTHROPIC_API_KEY` | [Anthropic Console](https://console.anthropic.com)의 Claude 키(크레딧 충전 필요) |
| `ANTHROPIC_MODEL` | 선택. 기본값 `claude-sonnet-5-5` |

- 키는 Netlify 환경변수(또는 로컬 `.env`)에만 넣고, 코드나 깃허브에 올리지 마세요. `.gitignore`에 `.env`가 들어 있어요.
- 링크를 아는 사람은 누구나 실행할 수 있어요. 유료 키를 쓴다면 사용 한도를 꼭 작게 걸어 두세요.
- Gemini 무료 등급은 분당 요청 수가 적어서, 스캔 PDF나 아주 긴 문서를 연달아 넣으면 "무료 사용 한도" 안내가 뜰 수 있어요. 1분쯤 뒤 다시 하면 돼요.

## 배포 (Netlify)

**방법 A — GitHub 연결(추천)**
1. 이 폴더를 GitHub 저장소에 올려요(`.env`는 올라가지 않아요).
2. Netlify → Add new site → Import an existing project → 저장소 선택.
3. Build command는 비워 두고, Publish directory `dist`, Edge functions `netlify/edge-functions` (netlify.toml에 이미 설정됨).
4. Site configuration → Environment variables에 `GEMINI_API_KEY`(또는 `ANTHROPIC_API_KEY`) 추가 → Deploys에서 다시 배포.
5. 휴대폰과 시크릿 창에서 링크를 열어 오른쪽 위에 "AI 연결됨"이 보이는지, 샘플 작업방에 TXT를 넣어 결과가 나오는지 확인해요.

**방법 B — Netlify CLI**
```bash
npx netlify login
npx netlify deploy --prod      # 처음엔 새 사이트 만들기 선택
npx netlify env:set GEMINI_API_KEY 발급받은-키
npx netlify deploy --prod      # 환경변수 반영
```

> Netlify Drop(폴더 끌어다 놓기)은 Edge Function을 올리지 못해서 AI가 동작하지 않아요. A나 B를 쓰세요.

소스를 고쳤다면 `npm run build`로 `dist/index.html`을 다시 만든 뒤 함께 올리세요.

## 테스트

```bash
npm run test
```
- `tests/e2e.mjs`: Playwright로 실제 브라우저를 띄워 검증 시나리오를 실행해요. 작업방 생성, 일회성 정보 구분, TXT·PNG 실행, 규칙 학습, 차이 표시, 되돌리기, 복사·저장, 새로고침 유지, 오류 처리, 긴 문서 나눠 처리, 글자 PDF·스캔 PDF, 20MB 이미지 축소, 서버 경유 실행, 키 없음 안내, 모바일 레이아웃을 확인해요.
- `tests/server.test.mts`: 서버 함수의 키 보호, 입력 검증, Anthropic 스트리밍 요청 형식, 오류 변환, 긴 글 나누기, 규칙 비교·누출 감지 로직을 확인해요.
- 테스트용 가상 파일은 `python3 tests/make-fixtures.py`로 만들어요(스캔 PDF, 20MB PNG, 긴 TXT).
- 자동 테스트에서는 Claude 응답 자리에 테스트용 대역을 써요(테스트는 오프라인으로 돌아가야 해서). 앱 코드에는 가짜 응답이 없어요.

## 큰 파일과 스캔 PDF

| 입력 | 처리 방식 |
|---|---|
| 긴 TXT·Markdown·PDF(4만 5천 자 초과) | 3만 자 안팎으로 문단 경계에서 나눠 부분별로 필요한 내용을 정리한 뒤, 정리본으로 결과를 만들어요. 최대 30만 자까지 처리하고 넘으면 앞부분만 처리했다고 표시해요. |
| 스캔 PDF(글자 레이어 없음) | 브라우저에서 각 쪽을 이미지로 그린 뒤 AI가 글자를 옮겨 적고(아티팩트 최대 5쪽씩, 서버 3쪽씩), 그 글로 작업을 실행해요. 최대 30쪽. |
| 큰 이미지 | 브라우저에서 긴 변 1568px JPEG로 줄여 보내요. |
| 파일 크기 상한 | TXT·MD 5MB, PDF 50MB, JPG·PNG 25MB |

처리하는 동안 화면에 단계("스캔한 쪽의 글자를 읽는 중… (3/12쪽)", "4부분으로 나눠 정리하는 중…")가 보이고, 결과 위에 처리 과정이 기록돼요.

## 알려진 제한

- 작업방과 기록은 **이 브라우저의 localStorage**에만 저장돼요. 다른 기기·브라우저와 동기화되지 않아요. 원본 파일은 저장하지 않아요.
- 스캔 PDF와 긴 문서는 AI를 여러 번 부르기 때문에 시간이 더 걸리고 사용량도 늘어요(예: 12쪽 스캔본 = 글자 읽기 3번 + 결과 1번).
- 글꼴이 PDF 안에 들어 있지 않은 일부 한글 PDF는 글자 추출이 안 될 수 있어요. 그 경우 자동으로 스캔본처럼 이미지로 읽어요.
- PDF 도구(pdf.js)는 처음 PDF를 넣을 때 CDN에서 불러오므로 인터넷 연결이 필요해요.
- 서버 API는 로그인 없이 열려 있어요. 과제·시연용 MVP이므로 사용 한도를 걸어 두세요.
