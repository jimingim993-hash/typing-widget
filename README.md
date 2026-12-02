# ⌨️ 타자 위젯

지민 님만 쓰는 PC 위젯형 타자 게임이에요. 브라우저에서 바로 열거나, Windows 앱(.exe)으로 받아 바탕화면에 띄워 둘 수 있어요.

- **웹(바로 실행)**: https://jimingim993-hash.github.io/typing-widget/
- **Windows 앱**: [Releases](https://github.com/jimingim993-hash/typing-widget/releases) 에서 `TypingWidget-1.0.0-portable.exe` (설치 없이 실행) 또는 `TypingWidget-Setup-1.0.0.exe` (설치형)

## 세 가지 모드

### 🌧️ 산성비 단어
위에서 내려오는 단어를 입력하고 **Enter** 또는 **Space**로 터뜨려요.
- 단어 세트: **일상 단어**(120개) / **전공 용어**(사회복지·심리 핵심 용어 68개)
- 난이도 느림·보통·빠름, 콤보, 하트 5개, 일시정지(Esc), 난이도별 최고 점수
- 입력한 만큼 단어가 하이라이트되고, 완성되면 초록빛으로 바뀌어요

### ✍️ 힐링 문장
포근한 문장과 심리학·영화 명대사를 따라 쳐요(26문장).
- 실시간 **타/분**, **정확도 %**, 문장별 완료 카드
- **내 문장**을 직접 추가·편집·삭제할 수 있어요

### 📚 전공 요점 (기말 대비)
2026-12-01까지 정리한 **사회복지실천론 제5~12장**, **청소년문화론 제5~9장** 교안·강의록의 정의 50문장.
- 과목·장으로 골라서 연습 (예: 실천론 8장 → 비에스텍 7원칙)
- **내 암기 문장**을 직접 추가·편집·삭제
- 치면서 기말 복습이 되도록 문장을 그대로 옮겼어요

## 위젯 감성

- **테마 3종**: 포근 크림 / 미드나잇 다크 / 세이지 그린
- **투명도** 슬라이더 (웹은 화면 투명도, PC 앱은 창 자체 투명도)
- **항상 위에 고정** (PC 앱)
- **글자 크기** 작게·보통·크게
- Web Audio로 만든 **타건음·효과음** (파일 없이 합성, 켜고 끄기)
- **기록**: 오늘 타이핑 시간·글자 수, 누적 시간, 최고 타수, 평균 정확도, 완료 문장, 산성비 최고 점수, 최근 7일 그래프 — 이 PC의 브라우저(localStorage)에만 저장

## 한글 입력(IME) 처리

한국어는 `ㄱ → 가 → 간`처럼 조합 중인 글자가 생겨서, 그대로 판정하면 오타로 잡히거나 커서가 씹혀요. 이 앱은:

1. `compositionstart` ~ `compositionend` 사이에는 **판정하지 않고** 조합 중인 글자를 미리보기로만 보여 줘요.
2. 조합이 끝나면 확정된 문자열(`e.data`)만 글자별로 판정해요.
3. 조합을 거치지 않는 입력(붙여넣기 등)은 `input` 값의 차이로 받아요.
4. 틀린 글자는 커서를 넘기지 않고 그 자리에서 빨갛게 흔들어 알려 줘요. (정확도에 반영)

## 개발

정적 사이트예요. 빌드 과정 없이 폴더를 그대로 열면 돼요.

```bash
# 웹으로 실행
python3 -m http.server 8000

# PC 앱으로 실행 (개발)
npm install
npm start

# Windows exe 빌드 (로컬)
npm run dist

# 화면 검수 (Playwright, 680×560)
pip install playwright && playwright install chromium
python3 tools/qa.py     # → screenshots/*.png
```

- 루트(`index.html`·`styles.css`·`app.js`·`data.js`·`audio.js`·`icons/`) — 화면과 PWA
- `electron/` — Windows 앱 껍데기(창·항상 위에·투명도·창 위치 기억)
- `.github/workflows/build-windows.yml` — exe 빌드·릴리즈 (웹은 `main` 브랜치 루트에서 GitHub Pages로 바로 배포)
- `tools/qa.py` — 실제 브라우저에서 한글 IME 조합·모드 전환·기록 저장을 확인하는 검수 스크립트

### exe 배포

`v1.0.0` 같은 태그를 밀면 GitHub Actions가 Windows에서 포터블·설치형 exe를 만들어 Releases에 붙여요.

```bash
git tag v1.0.0 && git push origin v1.0.0
```

## 개인정보

이 앱은 서버가 없어요. 문장·점수·설정은 이 PC의 브라우저 저장소(그리고 PC 앱은 사용자 폴더의 `window-state.json`)에만 남고, 어디로도 보내지 않아요.

---

만든 사람: 김지민 · 문장 출처: 직접 정리한 교안·강의록 노트, 그리고 포근 문장
