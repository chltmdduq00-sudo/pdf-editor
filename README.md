# PDF 편집기

Windows 프로그램, 안드로이드 앱, 브라우저용 HTML 한 파일로 나옵니다. 편집은 모두 기기 안에서 처리합니다. Windows 프로그램과 안드로이드 앱에서 Claude에게 물을 때만 필요한 문서 내용이 Anthropic으로 전송됩니다.

## Windows 프로그램
`release/PDFEditor-Setup.exe`로 설치합니다. 코드 서명이 없어 SmartScreen 경고가 뜹니다(추가 정보 > 실행).
- **기본 앱:** Windows는 프로그램이 스스로 기본 앱이 되는 것을 막습니다. PDF 파일을 오른쪽 클릭 > 연결 프로그램 > 다른 앱 선택 > PDF 편집기 > 항상.
- **Claude 연결(Ctrl+J):** 이 PC에 설치한 Claude Code(구독)나 Anthropic API 키(쓴 만큼 요금)를 씁니다. 수정은 하나씩 확인한 뒤 적용됩니다. 남에게 배포한다면 구독 방식은 쓸 수 없고 API 키를 써야 합니다.
- **자동 업데이트:** 켤 때와 6시간마다 이 저장소의 Releases에서 새 버전을 확인합니다. 서명이 맞는 파일만 받고 다음에 켤 때 바꿉니다. 새 버전이 두 번 연속 켜지지 않으면 이전 버전으로 되돌립니다. "보기" 탭의 "업데이트"에서 끄거나 직접 되돌릴 수 있습니다. 확인할 때 문서 내용은 보내지 않습니다.
- 키는 Windows 계정으로 암호화해 `%APPDATA%\PDFEditorKR`에 저장합니다.

## 안드로이드 앱
`release/PDFEditor.apk`를 휴대폰에서 열어 설치합니다(안드로이드 8 이상). 광고와 추적 코드가 없습니다. 권한은 인터넷 하나이고, Claude에게 물을 때만 씁니다.
- **기본 앱:** 파일 앱에서 PDF를 누르고 PDF 편집기 > 항상. 다른 앱이 이미 기본이면 그 앱의 설정에서 ‘기본으로 열기’를 먼저 지웁니다.
- **Claude:** API 키만 됩니다. 구독(Claude Code)은 휴대폰에서 쓸 수 없습니다. 키는 안드로이드 키 저장소로 암호화합니다.
- **글자 고르기:** 길게 누른 뒤 끕니다. **확대:** 두 손가락.
- **서명키:** 이 저장소에 없습니다. 업데이트는 같은 키로 서명해야 설치됩니다. 잃어버리면 앱을 지우고 새로 깔아야 합니다. 남에게 주지 마세요.

## 브라우저용
`dist/PDF편집기.html`을 Chrome이나 Edge로 엽니다. 설치와 인터넷 연결이 필요 없습니다. Firefox와 Safari에서도 열리도록 만들었지만 시험하지는 않았습니다.
Chrome·Edge에서는 연 파일에 바로 덮어써 저장됩니다. 그 외에는 내려받기로 저장됩니다.

| 탭 | 기능 |
|---|---|
| 주석 | 형광펜, 밑줄, 메모, 텍스트 상자, 도장, 서명, 도형, 펜, 지우개 |
| 편집 | 본문 글자(줄/문단)와 이미지 수정, 찾아 바꾸기, 링크, 워터마크, 머리글·쪽번호, 일련번호 |
| 페이지 | 삽입, 삭제, 순서 변경, 회전, 추출, 분할, 합치기, 자르기, 크기 변경 |
| 양식·서명 | 양식 만들기·입력, 데이터 내보내기/가져오기, 그림 서명, 인증서 서명과 검증 |
| 보호 | AES-256 암호와 권한, 영구 삭제, 개인정보 찾기, 숨은 정보 제거 |
| 변환 | Word, Excel, 이미지, 텍스트, HTML, OCR(한/영), 용량 줄이기, 문서 비교 |
| 측정 | 축척, 거리, 둘레, 면적 |

`Ctrl+K`로 모든 기능을 이름으로 찾습니다.

## 한계
- 원본 PDF에 없는 글자를 넣으면 비슷한 글꼴로 바뀝니다. 같은 글꼴 파일을 ‘글꼴 추가’로 넣으면 해결됩니다.
- Word 변환에서 표와 다단은 문단으로 풀립니다. Excel 변환은 글자 위치로 표를 추정합니다.
- OCR은 틀립니다. 특히 색 배경 위의 숫자는 원본과 대조해야 합니다.
- ‘자르기’는 보이는 영역만 줄입니다. 내용을 없애려면 ‘영구 삭제’를 쓰세요.
- 인증서 서명은 변조 여부만 검증합니다. 발급기관 신뢰, 폐기 여부, 시점 확인은 하지 않고 공동인증서(NPKI) 형식은 읽지 못합니다.
- PDF 안의 JavaScript는 실행하지 않습니다. 자동 계산 양식은 계산되지 않습니다. HWP와 XFA 양식은 지원하지 않습니다.
- PDF의 인쇄·복사 권한은 다른 프로그램이 무시할 수 있는 약속일 뿐입니다.

## 라이선스
PDF 엔진 MuPDF가 AGPL-3.0입니다. 혼자 쓰는 데는 제약이 없습니다. 남에게 배포하거나 서비스로 제공하면 전체 소스를 공개하거나 Artifex의 상용 라이선스를 사야 합니다.
그 밖에 Tesseract(Apache-2.0), node-forge(BSD-3-Clause), 나눔글꼴(OFL 1.1), Lucide(ISC), Electron(MIT), Anthropic SDK(MIT)를 씁니다.

## 개발
```bash
npm install
npm run build   # dist/ 생성
npm test        # 엔진 시험
node build-desktop.mjs --pack   # release/ 에 Windows 설치 파일 (리눅스에서는 wine 필요)
# 업데이트 만들기: package.json의 버전을 올리고 위 명령으로 묶은 뒤 서명한다. 결과(release/update/)를 Release v<버전>에 올린다
UPDATE_KEY=/저장소/밖/update-private.pem node tools/release.mjs "바뀐 점" --setup
# 안드로이드: JDK와 우분투 패키지 aapt zipalign apksigner dalvik-exchange, Android 14의 android.jar가 필요
ANDROID_JAR=/경로/android.jar node build-android.mjs   # release/PDFEditor.apk
```
