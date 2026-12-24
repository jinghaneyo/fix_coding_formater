# FixFmt

Windows x64에서 동작하는 로컬 코드 포매터입니다. 실행 파일과 VS Code 확장에 같은 엔진을 넣었습니다. 실행 중 인터넷, AI 모델, 별도 언어 런타임이 필요하지 않습니다.

34개 언어·파일 형식과 56개 확장자를 지원합니다. 프로젝트에 `.fixfmt.json`을 두면 터미널과 VS Code에서 같은 규칙으로 코드를 정렬할 수 있습니다.

## 빠른 시작

Windows x64에서 Node.js 24와 npm을 준비한 뒤 PowerShell에서 실행합니다.

```powershell
git clone https://github.com/jinghaneyo/fix_coding_formater.git
cd fix_coding_formater
npm.cmd ci --ignore-scripts
npm.cmd run build
.\dist\fixfmt.exe --list
```

빌드하면 `dist` 폴더에 단독 실행 파일과 VS Code 확장이 생성됩니다. 둘 중 사용하는 도구만 선택하면 됩니다.

## 먼저 한 파일로 확인하기

`dist\fixfmt.exe`를 작업할 프로젝트 폴더에 복사하고 그 폴더에서 PowerShell을 엽니다. 아래 명령의 파일 경로는 실제 파일로 바꿉니다.

```powershell
.\fixfmt.exe --init
.\fixfmt.exe .\src\App.tsx
.\fixfmt.exe --write .\src\App.tsx
.\fixfmt.exe --check .\src
```

- `--init`은 현재 폴더에 예시 설정을 만듭니다. 기존 설정은 덮어쓰지 않습니다.
- 기본 실행은 변경 전후 차이를 출력합니다. 출력이 비어 있으면 표시할 차이가 없습니다. 파일 속 터미널 제어 문자는 `\x1b`처럼 글자로 바꿔 표시합니다.
- `--write`는 파일별로 반영합니다. 폴더 전체를 처리할 때는 먼저 `.\fixfmt.exe .\src`로 검토하세요. 한 파일에서 오류가 나더라도 다른 파일에 반영한 내용은 유지됩니다. 읽을 수 없는 하위 폴더는 오류로 보고하고 나머지 파일을 계속 처리합니다.
- `--check`는 정렬이 필요한 경로를 출력합니다. 정상은 종료 코드 0, 변경 필요는 1, 오류는 2입니다.
- `--list`는 언어별 설정 키와 확장자를 보여 줍니다. `--preset readable`처럼 한 번만 기본 스타일을 바꿀 수도 있습니다.

## VS Code

VS Code 확장 보기의 **… → VSIX에서 설치**에서 `dist\fixfmt-0.1.0-win32-x64.vsix`를 선택합니다. 로컬 파일을 열고 **문서 서식 지정 도구 선택 → FixFmt**를 실행합니다. 저장할 때 정렬하려면 [확장 설정 안내](vscode/README.md)를 참고하세요. 확장에 실행 파일이 들어 있습니다.

## 나만의 스타일

프로젝트 루트에 `.fixfmt.json`을 저장합니다. 파일이 있는 폴더부터 위로 탐색해 가장 가까운 설정 하나만 사용합니다. 프리셋 위에 공통 옵션을 적용하고 그다음 언어별 옵션을 적용합니다. CLI의 `--preset`은 프리셋 선택만 바꾸며 명시한 개별 설정은 유지합니다.

```json
{
  "preset": "google",
  "lineWidth": 100,
  "languages": {
    "java": { "indentSize": 4, "braceStyle": "next-line" },
    "python": { "indentSize": 4, "singleQuote": false },
    "typescript": { "indentSize": 2, "singleQuote": true, "semi": false }
  }
}
```

| 프리셋 | 기본 규칙 |
| --- | --- |
| `google` | 기본값. 80자, 작은따옴표 선호. clang-format에서 Google 기반 스타일 사용 |
| `standard` | 100자, 큰따옴표 선호. clang-format에서 LLVM 기반, C#은 Microsoft 기반 |
| `readable` | 100자, 공백 4칸, 작은따옴표 선호. 지원하는 언어에서 여는 중괄호를 다음 줄에 배치 |

프리셋은 FixFmt의 설정 묶음입니다. 모든 언어에서 Google 공식 스타일 가이드 전체를 검사하지 않습니다. 기본 들여쓰기는 Python, Rust, PHP, C#, Swift에서 4칸이고 나머지는 2칸입니다. 고정 규칙을 쓰는 엔진은 자체 표준을 유지합니다.

| 옵션 | 허용값과 적용 범위 |
| --- | --- |
| `indentSize` | 정수 1~8 |
| `lineWidth` | 정수 40~320. 긴 문자열 등은 목표 너비를 넘을 수 있습니다. |
| `useTabs` | true 또는 false. 기본값 false |
| `singleQuote` | true 또는 false. JS·TS, Python, PHP, Lua 등에서 따옴표 선호 지정 |
| `semi` | true 또는 false. JS·TS 계열의 문장 끝 세미콜론. 기본값 true |
| `braceStyle` | `same-line` 또는 `next-line`. clang-format 계열과 PHP에서 적용 |

## 지원하는 34개 언어와 파일 형식

| 엔진 | 대상 |
| --- | --- |
| Prettier 및 XML 플러그인 | JavaScript·JSX, TypeScript·TSX, Vue, HTML, CSS, SCSS, Less, JSON, JSONC, JSON5, YAML, Markdown, MDX, GraphQL, XML |
| clang-format | C, C++, C#, Java, Objective-C++(.mm), Protocol Buffers |
| Ruff, gofmt, rustfmt, Kotlin·Swift·Ruby 포매터 | Python, Go, Rust, Kotlin, Swift, Ruby |
| Mago, dart_style, StyLua, shfmt, sql-formatter, Taplo, Zig 포매터 | PHP, Dart, Lua, 셸(.sh, .bash), SQL, TOML, Zig |

엔진이 지원하지 않는 옵션은 적용되지 않습니다. JS·TS의 중괄호 배치는 Prettier 규칙을 따릅니다. Go와 Zig는 고정 스타일을 쓰며 Ruby와 Dart는 줄 너비만 받습니다. SQL은 기본 SQL 문법을 사용해 데이터베이스 전용 구문에서 오류가 날 수 있습니다. Rust는 2024 에디션을 사용합니다. `tsconfig*.json`·`jsconfig*.json`·`.vscode/*.json`은 JSONC로 정렬합니다. 그 밖의 `.json`은 주석이 있을 때만 주석을 보존하는 방식으로 정렬하며 `json` 언어 설정을 따릅니다. 이때는 짧은 배열·객체를 한 줄로 두고 끝 쉼표를 지우므로, 모든 배열·객체를 펼치는 주석 없는 JSON과 배치가 다를 수 있습니다.

## 원본 보호와 한계

- CLI는 UTF-8 파일을 처리하며 BOM과 줄바꿈 형식(LF 또는 CRLF)을 유지합니다. 두 형식이 섞이거나 단독 CR이 있는 파일은 오류로 보고 원본을 유지합니다.
- Ruby의 `__END__`, PHP의 `__halt_compiler`, 줄바꿈으로 연결된 SQL 작은따옴표 문자열은 데이터가 바뀔 수 있어 정렬을 거부합니다. 이 표기가 주석 등에 있어도 보호 규칙이 적용될 수 있습니다.
- clang-format은 C# 원시 문자열(`"""`)·`u8` 문자열과 Java `non-sealed`를 손상시킵니다. 정렬 결과에서 이 구문이 바뀌면 오류로 보고 저장하지 않습니다.
- 파일·폴더 처리 시 `.gitignore`, 의존성·빌드 폴더, 잠금 파일, 압축된 `*.min.*`, 심볼릭 링크 등을 건너뜁니다. 상위 폴더의 `.gitignore`는 Git처럼 저장소 루트(`.git`이 있는 폴더)까지만 읽고, 저장소 밖이면 드라이브 루트까지 읽습니다. 직접 지정한 `build`·`dist`·`target` 폴더는 처리하지만 `.git`·`node_modules`·`vendor`·가상 환경·캐시 폴더는 직접 지정해도 건너뜁니다. `env`·`venv` 폴더는 `pyvenv.cfg`나 `conda-meta`가 있을 때만 가상 환경으로 봅니다. 직접 지정한 대상에서 처리할 파일이 하나도 없으면 안내 문구를 출력하며 종료 코드는 바꾸지 않습니다. VS Code에서 열어 직접 정렬하는 문서에는 이 제외 목록을 적용하지 않습니다.
- 변경 결과를 다시 정렬했을 때 결과가 다르거나 엔진이 오류를 반환하면 해당 파일을 저장하지 않습니다. 쓰기 직전 원본을 다시 확인하고 같은 폴더의 임시 파일로 교체합니다. Windows의 인터넷 다운로드 표시(`Zone.Identifier`)는 유지하지만 접근 권한(ACL)과 만든 날짜는 새 파일 기준으로 바뀝니다.
- 반복 결과 일치는 프로그램 동작까지 보장하지 않습니다. 일부 엔진은 불완전한 문법도 정렬합니다. 대량 변경 전 차이를 확인하고 프로젝트의 테스트를 실행하세요.

## 빌드 및 테스트

Windows x64, Node.js 24 및 npm에서 확인했습니다. 의존성 설치와 최초 빌드에는 네트워크가 필요합니다. 독립 실행 파일에 포함할 Node.js는 잠금 파일로 고정하며 해당 버전의 라이선스 원문을 해시로 확인합니다.

```powershell
$env:FIXFMT_TEST_EXE = (Resolve-Path .\dist\fixfmt.exe).Path
npm.cmd test
```

`dist`에 EXE, VSIX, 외부 라이선스 고지 파일이 생성됩니다. 시험용 환경 변수는 실제 실행 파일을 자동 시험에 포함할 때만 사용합니다. 실제 편집기 시험 진입점은 `test/vscode-host.cjs`입니다.

## 라이선스

FixFmt는 [MIT 라이선스](LICENSE)로 배포합니다. 내장된 외부 포매터와 런타임에는 각각의 라이선스가 적용됩니다. 빌드 시 생성되는 `dist\THIRD_PARTY_NOTICES.txt`에서 고지 내용을 확인할 수 있습니다.
