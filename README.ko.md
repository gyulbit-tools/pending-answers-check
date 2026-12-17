# pending-answers-check

답을 기다리는 질문을 적어 두는 Markdown 표 두 개(열린 질문 파일, 닫힌 질문 파일)를 점검하는 작은 도구입니다. 목록을 믿을 수 없게 만드는 조용한 실수를 잡습니다. 중복된 ID, 칸 수가 틀린 행, 파일과 맞지 않는 상태, 답이 적혀 있지 않은데 「답함」으로 바뀐 질문 같은 것들입니다.

[English README](README.md)

## 왜 필요한가

「아직 답해야 할 질문」 목록은 사람이나 에이전트가 손으로 관리하면 조금씩 어긋납니다. 행을 닫힌 표에 복사하고 열린 표에서 지우지 않거나, 칸 구분자가 하나 빠지거나, 날짜 형식이 달라집니다. 개수가 틀려서야 알게 됩니다. 이 도구는 두 파일을 읽어 구조와 아래 규칙을 검사하고, 열린 항목마다 한 줄, 그 뒤에 요약 두 줄을 출력합니다. 스크립트나 사람이 그 개수를 믿을 수 있게 하려는 것입니다.

두 표 파일만 읽고, 아무것도 고치지 않습니다.

## 필요한 것

Node.js 18 이상. npm 패키지는 쓰지 않습니다.

저장소를 다운로드하거나 복제한 뒤 그 폴더에서 터미널을 여세요. 아래 두 예시 표를 각각 `pending-answers.md`와 `pending-answers-closed.md`로 저장하거나, 실행 절의 옵션으로 다른 파일 경로를 지정하세요.

## 표 형식

두 파일에 각각 Markdown 표 하나를 둡니다. JavaScript의 `trimEnd()`로 각 줄 끝의 공백 문자를 제거한 뒤, 머리 줄과 구분 줄은 아래 두 줄과 정확히 일치해야 합니다.

```
| ID | Asked | Question | Recommendation | Status | Answer | Answered | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
```

머리 줄 앞에서 공백을 뺀 첫 문자가 ASCII 파이프(`|`)인 줄은 머리 줄이어야 합니다. 그 밖의 설명 줄에는 이스케이프하지 않은 ASCII 파이프와 전각 파이프(`｜`)를 합쳐 한 줄에 하나까지 쓸 수 있습니다. 파이프 바로 앞 문자가 역슬래시면 이스케이프한 것으로 봅니다. Markdown은 양끝 파이프가 없는 표도 받아 주므로, 머리 줄 앞의 설명 줄을 ASCII 파이프로 나눈 칸이 모두 하이픈(양끝 콜론 허용)으로만 되어 있으면(`--- | ---`, `:--- |` 등) 표 구분 줄로 보고 `OUTSIDE_ROW` 오류로 처리합니다.

머리 줄 앞에서 공백 뒤에 백틱이나 물결표가 같은 문자로 세 개 이상 연속해 시작하는 줄은 `FENCE` 오류로 처리합니다. 그 위치의 `> ~~~` 같은 인용 표지는 설명 줄로 보고 같은 파이프 규칙을 적용합니다. 구분 줄 뒤에는 연속된 표 행과 맨 끝의 빈 줄만 올 수 있습니다. 칸 안에 ASCII 파이프를 쓰려면 `\|`로 적습니다.

각 줄의 끝 공백을 제거한 뒤 데이터 행의 첫 문자와 마지막 구분자는 ASCII 파이프(`|`)여야 합니다. 각 칸에는 `trim()`을 적용합니다.

| 열 | 규칙 |
| --- | --- |
| ID | `q-` 뒤에 소문자 UUID 버전 4. 예: `q-11111111-1111-4111-8111-111111111111`. 두 파일을 통틀어 유일해야 합니다. |
| Asked | `YYYY-MM-DD HH:mm`. 유효한 날짜와 시각. 연도는 네 자리 `0000`부터 `9999`까지. |
| Question | 비어 있으면 안 됩니다. |
| Recommendation | 비어 있으면 안 됩니다. 없으면 `-`를 씁니다. |
| Status | `open`, `partial`, `answered`, `withdrawn`, `superseded:<ID>` 중 하나. |
| Answer | `answered`와 `partial`이면 필수. `open`이면 비워야 합니다. |
| Answered | `YYYY-MM-DD HH:mm`이며 날짜와 시각 규칙은 Asked와 같습니다. Asked와 같거나 그 이후여야 합니다. `answered`와 `partial`이면 필수, `open`이면 비워야 합니다. |
| Ref | 비어 있으면 안 됩니다. 그 질문을 다룬 자리(노트, 티켓, 로그 절)를 가리킵니다. |

놓는 자리: 열린 파일에는 `open`과 `partial`만, 닫힌 파일에는 `answered`, `withdrawn`, `superseded:<ID>`만 둡니다. `partial`은 완전히 답이 나올 때까지 열린 파일에 남습니다.

`superseded:<ID>`는 두 파일 중 하나에 있는 행을 가리켜야 합니다. 자기 행을 가리키거나 사슬이 순환하면 안 됩니다. 두 파일을 모두 읽고 UTF-8로 해독했고 파싱된 행 중 대상 ID가 없으면 `SUPERSEDE_MISSING`을 보고합니다. 행 형식이나 칸 수 오류로 건너뛴 행과 표 밖으로 판정된 줄은 대상 조회에서 제외합니다.

열린 파일 예:

```
# Open questions

| ID | Asked | Question | Recommendation | Status | Answer | Answered | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| q-11111111-1111-4111-8111-111111111111 | 2026-11-18 09:00 | Ship the beta on Friday? | Yes | open | | | notes#beta |
```

닫힌 파일 예:

```
# Closed questions

| ID | Asked | Question | Recommendation | Status | Answer | Answered | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| q-22222222-2222-4222-9222-222222222222 | 2026-11-18 09:00 | Use the new template? | Yes | answered | Yes | 2026-11-18 10:00 | notes#template |
```

줄 끝은 `\n`, `\r\n`, `\r` 모두 됩니다. 바이트 순서 표시(BOM)는 오류로 보고하므로 파일은 평범한 UTF-8로 둡니다.

## 실행

```sh
node pending-answers-check.mjs --today 2026-11-18
```

위의 예시 표를 저장소 루트에 저장한 뒤 이 명령을 실행하면 아래 출력이 나옵니다. 다른 파일을 쓰려면 다음과 같이 지정하세요.

```sh
node pending-answers-check.mjs --open path/to/pending-answers.md --closed path/to/pending-answers-closed.md
```

| 옵션 | 뜻 |
| --- | --- |
| `--open <파일>` | 열린 표. 기본값 `./pending-answers.md`. |
| `--closed <파일>` | 닫힌 표. 기본값 `./pending-answers-closed.md`. |
| `--today YYYY-MM-DD` | 오래된 질문 경고에 쓰는 날짜. 연도는 네 자리 `0000`부터 `9999`까지이며, 기본값은 지역 날짜입니다. |
| `--stale-days N` | N은 0 이상의 십진 정수입니다. N일보다 오래된 `open` 행에 `PENDING_STALE` 경고를 냅니다. 기본 14. 경고는 종료 코드를 바꾸지 않습니다. |
| `--verbose` | 개인 경로가 포함될 수 있는 인자 값, 표의 값, 파일 오류와 예상하지 못한 예외의 상세 내용을 출력합니다. |
| `--help`, `-h` | 사용법을 출력하고 0으로 끝납니다. |

값을 받는 옵션을 반복하면 모든 값을 검증하고 마지막 값을 사용합니다. `--open`, `--closed`의 앞선 값은 도구가 읽을 수 있는 파일을 가리켜야 하며, 그렇지 않으면 `ARGS` 오류로 끝납니다.

### 출력

정상일 때:

```
PENDING_OPEN q-11111111-1111-4111-8111-111111111111 open 2026-11-18 09:00 Ship the beta on Friday?
PENDING_ANSWERS_CHECK rows=2 open=1 partial=0 closed=1 answered=1 withdrawn=0 superseded=0 stale=0 errors=0 exit=0
PENDING_OPEN_SUMMARY open=1 oldest=q-11111111-1111-4111-8111-111111111111 2026-11-18 09:00
```

가장 이른 Asked 시각을 공유하는 `open` 또는 `partial` 행이 여럿이면 `PENDING_OPEN_SUMMARY`는 열린 표에서 그중 먼저 나온 행을 사용합니다.

`PENDING_OPEN`에서 질문이 유니코드 코드 포인트 60개를 넘으면 처음 60개 뒤에 `...`을 붙여 표시합니다. 60개 이하면 질문 전체를 표시합니다.

`--stale-days`보다 오래된 `open` 행이 있으면 `PENDING_STALE id=q-11111111-1111-4111-8111-111111111111 asked=2026-11-01 09:00` 같은 경고 줄이 `PENDING_OPEN` 줄보다 먼저 나옵니다. 종료 코드는 0 그대로입니다.

실패하면 문제마다 `PENDING_ERROR <코드> file=<open|closed|args|none> line=<번호> <설명>` 한 줄이 나오고(`args`는 잘못된 인자, `none`은 예상하지 못한 예외), 이어서 개수가 `unknown`인 요약 줄과 `PENDING_OPEN_SUMMARY open=unknown`이 나옵니다. 호출하는 쪽은 `unknown`을 0이 아니라 「개수를 믿지 말라」로 읽어야 합니다.

파일 유형을 검사하기 전에 파일 식별자와 정규화 경로 또는 실경로를 비교합니다. 두 입력이 같은 파일을 가리키면 `SAME_INPUT`만 보고합니다. 그 외에는 각 입력이 일반 파일을 가리켜야 합니다. 파이프(예를 들어 `/dev/stdin`으로 넘긴 입력)와 `<(cmd)` 같은 프로세스 치환은 `FILE_UNREADABLE`로 거부합니다. 출력을 임시 파일에 저장한 뒤 그 경로를 넘기세요. 읽은 뒤 닫지 못한 경우를 포함해 입력 하나의 문제는 그 입력의 `FILE_UNREADABLE`로 보고하며, 다른 입력의 진단을 가리지 않습니다.

기본적으로 인자 오류에서는 입력값을, 파일 읽기 오류에서는 경로 상세를, 잘못된 ID·날짜·상태 진단에서는 해당 값을 숨깁니다. 로그를 공유하기 전에 질문 본문을 포함해 개인정보가 있는지 확인하세요.

오류 코드: `FILE_UNREADABLE`, `UTF8_INVALID`, `BOM`, `FENCE`, `HEADER_MISSING`, `HEADER`, `SEPARATOR`, `OUTSIDE_ROW`, `ROW_FORMAT`, `CELL_COUNT`, `ID_FORMAT`, `ID_DUPLICATE`, `TIME_FORMAT`, `EMPTY_QUESTION`, `EMPTY_RECOMMEND`, `EMPTY_REF`, `STATUS_VALUE`, `PLACEMENT`, `ANSWER_BEFORE_ASK`, `ANSWER_MISSING`, `ANSWERED_AT_MISSING`, `OPEN_HAS_ANSWER`, `OPEN_HAS_ANSWERED_AT`, `SUPERSEDE_SELF`, `SUPERSEDE_MISSING`, `SUPERSEDE_CYCLE`, `SAME_INPUT`, `ARGS`, `EXCEPTION`.

### 종료 코드

| 코드 | 뜻 |
| --- | --- |
| 0 | 두 표가 모두 정상이거나 `--help`, `-h`로 사용법을 출력함. |
| 2 | 형식이나 규칙 위반, 읽을 수 없는 파일, 잘못된 인자, 예상하지 못한 예외. |

표 검사 결과를 받아들이기 전에 프로세스 종료 코드 0과 `errors=0 exit=0`을 담은 `PENDING_ANSWERS_CHECK` 줄을 함께 확인하세요.

## 모듈로 쓰기

`pending-answers-check.mjs`는 `analyze(openBytes, closedBytes, options)`를 내보냅니다. 입력은 각각 `Buffer`이고, 읽지 못한 파일은 `{ error: '메시지' }`로 넘깁니다. 읽기 오류 메시지를 지정할 때는 문자열 데이터 속성을 씁니다. Buffer 판별 중 예외가 나면 지원하지 않는 입력으로 처리합니다. 지원하지 않는 입력에서 문자열 메시지를 확인할 수 없으면 일반 `FILE_UNREADABLE` 진단을 반환합니다. 결과는 `{ errors, warnings, rows, counts }`입니다.

입력 하나라도 읽을 수 없거나 UTF-8로 해독할 수 없으면 `counts`의 여덟 필드가 모두 `null`입니다. `rows`와 `warnings`에는 읽고 해독한 표의 결과만 남습니다. 옵션이 유효하고 두 입력 모두 UTF-8로 읽을 수 있으면 표 검증에서 오류가 나도 파싱한 행과 경고를 집계합니다.

`options`는 생략하거나 표준 프로토타입 또는 `null` 프로토타입을 가진 일반 객체로 넘길 수 있습니다. 자체 키는 `today`, `staleDays`만 허용하며, 둘 다 데이터 속성이어야 합니다. 모르는 키, 접근자, 옵션 객체나 두 값에 명시한 `null`, 조사할 수 없는 속성은 잘못된 옵션입니다. 생략했거나 `undefined`인 속성에는 기본값을 씁니다. `today`는 `YYYY-MM-DD` 형식의 유효한 날짜 문자열이며 기본값은 지역 날짜입니다. `staleDays`는 0 이상의 안전한 정수형 `number`이며 기본값은 14입니다. 잘못된 옵션은 `errors`에 `ARGS`를 추가하고 오래된 질문 경고를 끄며 `counts.stale`을 `null`로 둡니다. 표의 행, 검증 오류, 그 밖의 집계는 위의 표 규칙을 따릅니다.

집계를 사용하기 전에 `errors.length === 0`을 확인하세요. CLI에서는 오류가 하나라도 있으면 모든 집계 필드에 `unknown`을 출력합니다.

## 시험

```sh
node tests/run-tests.mjs
```

시험기는 임시 폴더에 표를 쓰고 실제 CLI의 stdout, stderr, 종료 코드 전체와 모듈 반환값 전체를 사례별 기대값과 비교합니다. 임시 폴더의 실경로를 사용합니다. 링크 사례는 도구 옆에 임시 시험 폴더를 만든 뒤 Windows에서는 디렉터리 정션, POSIX에서는 디렉터리 심볼릭 링크를 통해 사본을 실행합니다. 사례가 끝나면 링크와 그 시험 폴더를 지웁니다. 플랫폼에 따라 달라지는 사례(`mkfifo`가 필요한 POSIX FIFO 사례와 그 상수가 필요한 `O_NONBLOCK` 플래그 사례)는 플랫폼에 그 기능이 없으면 `SKIP` 줄로 나오고 마지막 줄의 `skip=` 필드에 셉니다(FIFO 사례는 Windows가 아니어도 `mkfifo`가 설치돼 있지 않으면 건너뛰며, 그 밖의 `mkfifo` 오류·신호·비영 상태는 사례 실패입니다). 건너뛴 사례는 종료 코드를 바꾸지 않습니다. 실패한 사례가 없으면 시험기는 0, 있으면 1로 끝납니다.

## 한계

- 표만 검사하고 답의 내용은 검사하지 않습니다.
- 서로 다른 중복 ID 관계가 많은 큰 비정상 표는 느릴 수 있습니다.
- 오래된 질문 경고는 Asked의 날짜 부분을 `--today`와 비교합니다. 시각은 시간대 없는 벽시계 값(UTC로 취급)입니다.
- Markdown 렌더러가 받아 주는 표를 이 도구가 거절할 수 있습니다(구분 줄의 공백, 다른 머리 줄). 일부러 그렇게 했습니다. 모양을 고정해야 파일을 비교하고 파싱하기 쉽습니다.

## 라이선스

MIT. [LICENSE](LICENSE)를 보세요.
