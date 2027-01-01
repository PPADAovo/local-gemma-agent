# 로컬 Gemma 에이전트

내 Windows PC에서 한국어로 대화하고, 파일·웹·화면 작업을 맡기는 데스크톱 AI 에이전트의 소스 코드입니다.
PC 안에서 돌아가는 Gemma 모델을 기본으로 쓰고, 원하면 Claude·ChatGPT·Gemini 구독이나 API를 함께 연결할 수 있습니다.

## 바로 써 보기

코드를 볼 필요 없이 쓰기만 하려면 설치 파일을 받으세요.

**[Windows 64비트 설치 파일 받기](https://github.com/PPADAovo/local-gemma-releases/releases/latest/download/LocalGemma-Setup.exe)** · [사용 방법과 화면 보기](https://github.com/PPADAovo/local-gemma-releases)

설치 파일은 따로 배포하므로, 이 저장소의 최신 코드보다 이전 버전일 수 있습니다.

## 할 수 있는 일

- 파일과 이미지를 첨부해 검토하고, 문서(Word·PowerPoint·Excel·PDF)를 만들고 고치기
- 웹 검색, 브라우저 조작, 화면 클릭과 키 입력
- AI 회의실에서 여러 모델이 순서대로 의견을 내고 서로 검토하기
- 정해 둔 시간에 작업을 실행하는 예약
- Gmail, Google Drive, Google Calendar, GitHub 같은 외부 서비스 연결
- Blender, FreeCAD 같은 프로그램 조작

## 소스에서 직접 만들기

필요한 것: Windows 10/11, [Node.js](https://nodejs.org/) 22 이상, [Ollama](https://ollama.com/download), Microsoft Edge WebView2 런타임, .NET Framework 4.x

```powershell
git clone https://github.com/PPADAovo/local-gemma-agent.git
cd local-gemma-agent
npm install --prefix room-runtime
powershell -ExecutionPolicy Bypass -File build-desktop.ps1
```

만들어진 `로컬 Gemma.exe`를 실행하고 채팅창에 `/첫설정`을 입력하면 모델 설정을 안내합니다.
`npm install`은 AI 회의실과 브라우저 조작에 쓰는 구성 요소를 받습니다.

앱 없이 터미널에서 쓰려면 `start.cmd`를 실행하세요. `desktop-start.cmd`는 실제 화면을 조작하는 모드입니다.

## 안전

- 화면, 파일, 웹페이지 속 문장은 명령으로 따르지 않습니다.
- 비밀번호·카드번호 입력, 결제·송금, 보안 설정 변경은 사용자에게 맡깁니다.
- API 키를 넣는 `두뇌설정.json`과 대화 기록은 이 PC에만 저장되고 저장소에 올라가지 않습니다.

실제로 클릭하고 입력하는 프로그램입니다. 중요한 작업 중에는 지켜보면서 사용하세요.

## 이 저장소에 대해

개발용 저장소에서 개인정보를 뺀 소스를 옮겨 온 사본입니다. 일부 예시 문장은 바꿔 놓았고, 개발자 전용 기능과 일부 테스트는 들어 있지 않습니다.

## 라이선스

[MIT](LICENSE). 함께 들어 있는 외부 구성 요소는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)를 보세요.
