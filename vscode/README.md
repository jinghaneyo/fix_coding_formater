# FixFmt

AI와 네트워크 없이 코드를 정렬하는 Windows x64용 VS Code 확장입니다. 확장에 포함된 실행 파일을 사용하므로 별도 런타임을 설치할 필요가 없습니다.

## 문서 서식 지정

1. 지원하는 확장자의 파일을 디스크에 저장한 후 엽니다.
2. 명령 팔레트에서 **문서 서식 지정 도구 선택…(Format Document With…)**을 실행합니다.
3. **FixFmt**를 선택합니다. 기본 도구로 사용하려면 **기본 포맷터 구성…(Configure Default Formatter…)**에서 FixFmt를 선택합니다.
4. 이후 **문서 서식 지정(Format Document)** 또는 `Shift+Alt+F`를 사용합니다.

파일 확장자로 언어를 인식하므로 별도 언어 확장이 없어도 사용할 수 있습니다. 로컬 `file` 문서만 지원하며, 아직 저장한 적 없는 문서와 원격 Linux 환경은 지원하지 않습니다. 이미 경로가 있는 파일은 저장 전의 편집 내용도 정렬할 수 있습니다. 실행 파일이 파일을 직접 저장하지 않으며 편집기의 실행 취소를 사용할 수 있습니다.

## 저장할 때 정렬

VS Code의 `settings.json`에 다음을 추가합니다. 다른 서식 지정 확장과 함께 사용한다면 언어별 설정에 지정할 수도 있습니다.

```json
{
  "editor.defaultFormatter": "local.fixfmt",
  "editor.formatOnSave": true
}
```

이 설정은 저장 동작을 VS Code에 요청합니다. FixFmt가 서식 지정 후 별도로 저장하지는 않습니다.

## 개인 스타일

대상 파일의 폴더부터 상위 폴더로 올라가며 찾은 가장 가까운 `.fixfmt.json`을 사용합니다.

```json
{
  "preset": "google",
  "lineWidth": 100,
  "languages": {
    "javascript": { "singleQuote": true, "semi": true },
    "java": { "indentSize": 4, "braceStyle": "next-line" },
    "python": { "indentSize": 4 }
  }
}
```

`preset`은 `google`, `standard`, `readable` 중 선택합니다. 기본값인 `google`은 Google 스타일을 참고한 프리셋입니다. 언어마다 지원하는 옵션이 다릅니다. 예를 들어 Java는 중괄호 위치를 선택할 수 있고 JavaScript는 Prettier의 배치를 따릅니다.

엔진이 감지한 구문 오류나 설정 오류는 알림으로 표시하고 기존 내용을 유지합니다. 서식 지정 중 문서가 변경되거나 요청이 취소되면 결과를 적용하지 않습니다. 30초를 넘긴 작업은 중단합니다.
