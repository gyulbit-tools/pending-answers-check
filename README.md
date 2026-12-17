# pending-answers-check

A small checker for two Markdown tables that track questions waiting for an answer: one file for open questions, one for closed ones. It catches the quiet mistakes that make such a list untrustworthy: a duplicated ID, a row with the wrong number of cells, a status that does not match the file it sits in, a question marked answered with no answer written down.

[한국어 README](README.ko.md)

## Why

When people (or agents) keep a list of "questions I still owe someone an answer to", the list drifts. A row is copied to the closed table but not removed from the open one. A cell loses a pipe. A date is typed in the wrong format. Nobody notices until the count is wrong. This tool reads both files, checks the structure and the rules below, and prints two summary lines, preceded by one line per open item, so a script or a person can trust the count.

It reads only the two table files. It changes nothing.

## Requirements

Node.js 18 or later. No npm packages.

Download or clone the repository, then open a terminal in its directory. Copy the two example tables below into `pending-answers.md` and `pending-answers-closed.md`, or use your own paths with the options shown under Run.

## Table format

Both files hold one Markdown table. After removing trailing whitespace from each line with JavaScript's `trimEnd()`, the header and separator must match these lines exactly:

```
| ID | Asked | Question | Recommendation | Status | Answer | Answered | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
```

Before the header, a line whose first non-whitespace character is an ASCII pipe (`|`) must be the header. Other prose lines may contain at most one unescaped ASCII or fullwidth pipe (`｜`) in total per line. A pipe counts as escaped when a backslash immediately precedes it. Because Markdown also accepts a table without outer pipes, a prose line before the header whose ASCII-pipe-separated cells all consist of hyphens with optional edge colons, such as `--- | ---` or `:--- |`, is a table delimiter row and is rejected as `OUTSIDE_ROW`.

A line before the header that starts with three or more consecutive copies of the same character (backtick or tilde) after optional whitespace is rejected as `FENCE`. A quoted marker such as `> ~~~` is treated as prose there and follows the same pipe rule. After the separator, only consecutive table rows and trailing blank lines are allowed. Write a literal ASCII pipe inside a cell as `\|`.

After trimming trailing whitespace from each line, a data row's first character and final delimiter must be ASCII pipes (`|`). Each cell is processed with `trim()`.

| Column | Rule |
| --- | --- |
| ID | `q-` followed by a lowercase UUID version 4, for example `q-11111111-1111-4111-8111-111111111111`. Unique across both files. |
| Asked | `YYYY-MM-DD HH:mm`, a valid calendar date and time with a four-digit year from `0000` through `9999`. |
| Question | Not empty. |
| Recommendation | Not empty. Write `-` if there is none. |
| Status | `open`, `partial`, `answered`, `withdrawn`, or `superseded:<ID>`. |
| Answer | Required for `answered` and `partial`. Must be empty for `open`. |
| Answered | `YYYY-MM-DD HH:mm`, with the same date and time rules as Asked. Must be at or after Asked. Required for `answered` and `partial`. Must be empty for `open`. |
| Ref | Not empty. A pointer to where the question is discussed (a note, a ticket, a log section). |

Placement: the open file holds only `open` and `partial`. The closed file holds only `answered`, `withdrawn` and `superseded:<ID>`. A row that is `partial` stays in the open file until it is fully answered.

`superseded:<ID>` must point to a row in either file. It cannot point to its own row or form a loop. The checker reports `SUPERSEDE_MISSING` when both files could be read and decoded as UTF-8 and no parsed row has the target ID. Rows skipped because of a row format or cell count error, and lines judged to be outside the table, are excluded from the lookup.

Example open file:

```
# Open questions

| ID | Asked | Question | Recommendation | Status | Answer | Answered | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| q-11111111-1111-4111-8111-111111111111 | 2026-11-18 09:00 | Ship the beta on Friday? | Yes | open | | | notes#beta |
```

Example closed file:

```
# Closed questions

| ID | Asked | Question | Recommendation | Status | Answer | Answered | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| q-22222222-2222-4222-9222-222222222222 | 2026-11-18 09:00 | Use the new template? | Yes | answered | Yes | 2026-11-18 10:00 | notes#template |
```

The file may use `\n`, `\r\n` or `\r` line ends. A byte order mark is reported as an error, so the files stay plain UTF-8.

## Run

```sh
node pending-answers-check.mjs --today 2026-11-18
```

After saving the example tables above in the repository root, this command produces the output below. To use custom files:

```sh
node pending-answers-check.mjs --open path/to/pending-answers.md --closed path/to/pending-answers-closed.md
```

| Option | Meaning |
| --- | --- |
| `--open <file>` | Open table. Default `./pending-answers.md`. |
| `--closed <file>` | Closed table. Default `./pending-answers-closed.md`. |
| `--today YYYY-MM-DD` | Calendar date used for the stale warning, with a four-digit year from `0000` through `9999`. Default is the local date. |
| `--stale-days N` | N is a non-negative decimal integer. An `open` row older than N days produces a `PENDING_STALE` warning. Default 14. Warnings never change the exit code. |
| `--verbose` | Include argument values, table values, detailed file errors and unexpected exception details, which may contain private paths. |
| `--help`, `-h` | Print usage and exit 0. |

When a value option is repeated, every value must be valid and the last value is used. An earlier `--open` or `--closed` value is valid when it names a file the checker can read; otherwise the run fails with `ARGS`.

### Output

On success:

```
PENDING_OPEN q-11111111-1111-4111-8111-111111111111 open 2026-11-18 09:00 Ship the beta on Friday?
PENDING_ANSWERS_CHECK rows=2 open=1 partial=0 closed=1 answered=1 withdrawn=0 superseded=0 stale=0 errors=0 exit=0
PENDING_OPEN_SUMMARY open=1 oldest=q-11111111-1111-4111-8111-111111111111 2026-11-18 09:00
```

When multiple open or partial rows share the earliest Asked timestamp, `PENDING_OPEN_SUMMARY` uses the first of those rows in the open table.

In `PENDING_OPEN`, a question longer than 60 Unicode code points is shown as its first 60 code points followed by `...`. A question of 60 code points or fewer is shown in full.

If an `open` row is older than `--stale-days`, a warning line such as `PENDING_STALE id=q-11111111-1111-4111-8111-111111111111 asked=2026-11-01 09:00` comes first, before the `PENDING_OPEN` lines. The exit code stays 0.

On failure each problem is one line, `PENDING_ERROR <CODE> file=<open|closed|args|none> line=<n> <detail>` (`args` for a bad argument, `none` for an unexpected exception), followed by a summary whose counts are `unknown` and a line `PENDING_OPEN_SUMMARY open=unknown`. A caller should treat `unknown` as "do not trust the count", never as zero.

The checker compares file identities and normalized or real paths before checking file types. If both inputs refer to the same file, it reports only `SAME_INPUT`. Otherwise each input must resolve to a regular file. Pipes (for example, via `/dev/stdin`) and process substitutions such as `<(cmd)` are rejected with `FILE_UNREADABLE`. Write the output to a temporary file and pass its path. A problem with one input, including a failure to close it after reading, is reported as that input's `FILE_UNREADABLE` and does not hide the other input's diagnostics.

By default, argument errors omit supplied values, file read errors hide path details, and invalid ID, date and status diagnostics omit the offending values. Check logs for personal information before sharing them, including question text.

Error codes: `FILE_UNREADABLE`, `UTF8_INVALID`, `BOM`, `FENCE`, `HEADER_MISSING`, `HEADER`, `SEPARATOR`, `OUTSIDE_ROW`, `ROW_FORMAT`, `CELL_COUNT`, `ID_FORMAT`, `ID_DUPLICATE`, `TIME_FORMAT`, `EMPTY_QUESTION`, `EMPTY_RECOMMEND`, `EMPTY_REF`, `STATUS_VALUE`, `PLACEMENT`, `ANSWER_BEFORE_ASK`, `ANSWER_MISSING`, `ANSWERED_AT_MISSING`, `OPEN_HAS_ANSWER`, `OPEN_HAS_ANSWERED_AT`, `SUPERSEDE_SELF`, `SUPERSEDE_MISSING`, `SUPERSEDE_CYCLE`, `SAME_INPUT`, `ARGS`, `EXCEPTION`.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Both tables are clean, or the command printed usage for `--help` or `-h`. |
| 2 | A format or rule violation, an unreadable file, a bad argument, or an unexpected exception. |

For a table check, require both process exit code 0 and a `PENDING_ANSWERS_CHECK` line containing `errors=0 exit=0` before accepting the result.

## Use as a module

`pending-answers-check.mjs` exports `analyze(openBytes, closedBytes, options)`. Each input is a `Buffer`, or `{ error: 'message' }` for a file that could not be read. A supplied read-error message must be a string data property. If buffer detection throws, the input is treated as unsupported. An unsupported input without an inspectable string message produces a generic `FILE_UNREADABLE` diagnostic. The function returns `{ errors, warnings, rows, counts }`.

If either input cannot be read or decoded as UTF-8, all eight fields in `counts` are `null`. `rows` and `warnings` contain only results from tables that could be read and decoded. With valid options and two readable UTF-8 inputs, the fields count parsed rows and warnings, even when table validation reports errors.

Omit `options` or pass a plain object with a standard or `null` prototype. Its only allowed own keys are `today` and `staleDays`, both data properties. Unknown keys, accessors, explicit `null` for the options object or either value, and properties that cannot be inspected are invalid. An omitted or `undefined` field uses its default. `today` must be a `YYYY-MM-DD` calendar date string and defaults to the local date. `staleDays` must be a non-negative safe integer number and defaults to 14. Invalid options add `ARGS` to `errors`, disable stale warnings, and set `counts.stale` to `null`. Table rows, table errors, and the other counts still follow the table rules above.

Use `errors.length === 0` before relying on the totals. The CLI prints `unknown` for every count on any error.

## Tests

```sh
node tests/run-tests.mjs
```

The runner writes fixture tables to a temporary folder and compares the CLI's complete stdout, stderr, and exit code and the module's complete return value against fixture expectations. It uses the physical temporary directory path. The link case creates a temporary fixture beside the tool, then runs a copy through a directory junction on Windows or a directory symlink on POSIX. The case removes the link and its fixture on completion. Platform-dependent cases (the POSIX FIFO case, which needs `mkfifo`, and the `O_NONBLOCK` flag case, which needs that constant) are listed as `SKIP` lines and counted in the `skip=` field of the last line where the platform lacks them (the FIFO case is also skipped on a non-Windows host where `mkfifo` is not installed; any other `mkfifo` error, signal, or non-zero status fails the case). Skipped cases do not change the exit code: the runner exits 0 when no case fails and 1 otherwise.

## Limits

- The checker validates the table, not the content of the answers.
- Large invalid tables with many distinct duplicate-ID relationships can be slow.
- The stale warning compares the date part of Asked with `--today`. Times are treated as UTC wall-clock values with no time zone.
- A Markdown renderer may accept tables this tool rejects (extra spaces in the separator, a different header). That is deliberate: a fixed shape keeps the files easy to diff and to parse.

## License

MIT. See [LICENSE](LICENSE).
