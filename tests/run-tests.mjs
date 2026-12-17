#!/usr/bin/env node
// Compares complete CLI responses and complete analyze() results with fixture expectations.
// Usage: node tests/run-tests.mjs (exit 0 when all pass, 1 otherwise)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze } from '../pending-answers-check.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, '..', 'pending-answers-check.mjs');

const HEADER = '| ID | Asked | Question | Recommendation | Status | Answer | Answered | Ref |';
const SEPARATOR = '| --- | --- | --- | --- | --- | --- | --- | --- |';
const U1 = 'q-11111111-1111-4111-8111-111111111111';
const U2 = 'q-22222222-2222-4222-9222-222222222222';
const U3 = 'q-33333333-3333-4333-a333-333333333333';
const U4 = 'q-44444444-4444-4444-8444-444444444444';
const U5 = 'q-55555555-5555-4555-8555-555555555555';
const T0 = '2026-11-18 09:00';
const T1 = '2026-11-18 10:00';
const rowText = (cells) => `| ${cells.join(' | ')} |`;
const openRow = (id = U1, asked = T0) => rowText([id, asked, 'first question', 'suggestion', 'open', '', '', 'ref-1']);
const doneRow = (id = U2, status = 'answered', asked = T0, answer = 'yes', answeredAt = T1) => rowText([id, asked, 'second question', 'suggestion', status, answer, answeredAt, 'ref-2']);
const supRow = (id, target) => rowText([id, T0, 'question', 'suggestion', `superseded:${target}`, '', '', 'ref-3']);
const withRows = (lines, head = HEADER, sep = SEPARATOR) => `# Title\n\nSome description\n\n${[head, sep, ...lines].join('\n')}\n`;
const EMPTY = withRows([]);
const bytesOf = (v) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : v);
const beforeRow = (line) => EMPTY.replace(HEADER, () => `${line}\n${HEADER}`);

// A child process can see the physical working directory for a temporary path with an alias.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pending-answers-check-')));
const fixtures = [];
const zeroCounts = { rows: 0, open: 0, partial: 0, closed: 0, answered: 0, withdrawn: 0, superseded: 0, stale: 0 };
const unknownCounts = { rows: null, open: null, partial: null, closed: null, answered: null, withdrawn: null, superseded: null, stale: null };
const open1 = 'PENDING_OPEN ' + U1 + ' open ' + T0 + ' first question';
const open2 = 'PENDING_OPEN ' + U2 + ' open ' + T0 + ' first question';
const open3 = 'PENDING_OPEN ' + U3 + ' open ' + T0 + ' first question';
const partial2 = 'PENDING_OPEN ' + U2 + ' partial ' + T0 + ' second question';

// Expectations describe complete responses using fixture facts.
function response(status, ...lines) {
  return { status, stdout: lines.join('\n') + '\n', stderr: '' };
}

function clean(counts = {}, { open = [], oldest, warnings = [] } = {}) {
  const c = { ...zeroCounts, ...counts };
  const totals = 'PENDING_ANSWERS_CHECK rows=' + c.rows + ' open=' + c.open + ' partial=' + c.partial
    + ' closed=' + c.closed + ' answered=' + c.answered + ' withdrawn=' + c.withdrawn
    + ' superseded=' + c.superseded + ' stale=' + c.stale + ' errors=0 exit=0';
  const last = 'PENDING_OPEN_SUMMARY open=' + c.open + (oldest ? ' oldest=' + oldest : '');
  return response(0, ...warnings, ...open, totals, last);
}

function failed(...errors) {
  return response(2, ...errors,
    'PENDING_ANSWERS_CHECK rows=unknown open=unknown partial=unknown closed=unknown answered=unknown withdrawn=unknown superseded=unknown stale=unknown errors=' + errors.length + ' exit=2',
    'PENDING_OPEN_SUMMARY open=unknown');
}

function problem(code, file, line, detail) {
  if (['ID_FORMAT', 'ID_DUPLICATE', 'TIME_FORMAT', 'STATUS_VALUE'].includes(code)) detail = detail.slice(0, detail.indexOf(': '));
  return 'PENDING_ERROR ' + code + ' file=' + file + ' line=' + line + ' ' + detail;
}

function missingFile(side, filename) {
  const file = path.join(tmp, filename);
  let detail;
  assert.throws(() => fs.closeSync(fs.openSync(file, 'r')), (error) => {
    detail = error.message;
    return error.code === 'ENOENT' && error.syscall === 'open';
  });
  assert.ok(detail.includes(filename));
  return problem('FILE_UNREADABLE', side, 0, 'cannot read the file');
}

function singleOpen(line = open1, oldest = U1 + ' ' + T0) {
  return clean({ rows: 1, open: 1 }, { open: [line], oldest });
}

const basicPair = clean({ rows: 2, open: 1, closed: 1, answered: 1 }, { open: [open1], oldest: U1 + ' ' + T0 });
const oneAnswered = clean({ rows: 1, closed: 1, answered: 1 });
const allCounts = { rows: 5, open: 2, partial: 1, closed: 3, answered: 1, withdrawn: 1, superseded: 1, stale: 1 };
const stale1 = 'PENDING_STALE id=' + U1 + ' asked=2026-11-01 09:00';
const oldOpen1 = 'PENDING_OPEN ' + U1 + ' open 2026-11-01 09:00 first question';

// A null input denotes a missing file. Undefined denotes a readable empty table.
function fixture(name, open, closed, expected, args = []) {
  fixtures.push({ name, open: open === undefined ? EMPTY : open, closed: closed === undefined ? EMPTY : closed, expected, args });
}

fixture('both tables empty', EMPTY, EMPTY, clean());
fixture('both files have zero bytes', Buffer.alloc(0), Buffer.alloc(0), failed(
  problem('HEADER_MISSING', 'open', 0, 'there is no table header line'),
  problem('HEADER_MISSING', 'closed', 0, 'there is no table header line'),
));
fixture('basic clean pair', withRows([openRow()]), withRows([doneRow()]), basicPair);
fixture('one output line per open or partial row, in table order',
  withRows([openRow(U3, T1), doneRow(U2, 'partial')]), withRows([doneRow(U1)]),
  clean({ rows: 3, open: 2, partial: 1, closed: 1, answered: 1 }, {
    open: ['PENDING_OPEN ' + U3 + ' open ' + T1 + ' first question', partial2],
    oldest: U2 + ' ' + T0,
  }));
const oldAsked = '2026-11-01 09:00';
const allOpen = withRows([openRow(U1, oldAsked), doneRow(U2, 'partial')]);
const allClosed = withRows([doneRow(U3), doneRow(U4, 'withdrawn'), supRow(U5, U3)]);
fixture('summary counts every status and the stale warning', allOpen, allClosed, clean(allCounts, {
  warnings: [stale1], open: [oldOpen1, partial2], oldest: U1 + ' ' + oldAsked,
}));
const question60 = 'a'.repeat(59) + '\u{1f642}';
const questionRow = (id, question) => rowText([id, T0, question, '-', 'open', '', '', 'ref']);
fixture('question preview keeps 60 code points and truncates at 61', withRows([
  questionRow(U1, question60), questionRow(U2, question60 + 'b'),
]), undefined, clean({ rows: 2, open: 2 }, {
  open: [
    'PENDING_OPEN ' + U1 + ' open ' + T0 + ' ' + question60,
    'PENDING_OPEN ' + U2 + ' open ' + T0 + ' ' + question60 + '...',
  ],
  oldest: U1 + ' ' + T0,
}));
fixture('CRLF line ends', withRows([openRow()]).replace(/\n/g, '\r\n'), withRows([doneRow()]).replace(/\n/g, '\r\n'), basicPair);
fixture('CR-only line ends', withRows([openRow()]).replace(/\n/g, '\r'),
  withRows([doneRow()]).replace(/\n/g, '\r'), basicPair);
fixture('BOM in open file', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytesOf(withRows([openRow()]))]), undefined,
  failed(problem('BOM', 'open', 1, 'the file starts with a byte order mark')));
fixture('invalid UTF-8', Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]), undefined,
  failed(problem('UTF8_INVALID', 'open', 0, 'the file is not valid UTF-8')));
fixture('no table header', '# Title\nonly prose\n', undefined,
  failed(problem('HEADER_MISSING', 'open', 0, 'there is no table header line')));
fixture('different column name', withRows([openRow()], HEADER.replace('Recommendation', 'Advice')), undefined,
  failed(problem('HEADER', 'open', 5, 'the header line differs from the expected one')));
fixture('different column order', withRows([openRow()], '| ID | Asked | Question | Status | Recommendation | Answer | Answered | Ref |'), undefined,
  failed(problem('HEADER', 'open', 5, 'the header line differs from the expected one')));
fixture('seven column header', withRows([openRow()], '| ID | Asked | Question | Status | Answer | Answered | Ref |'), undefined,
  failed(problem('HEADER', 'open', 5, 'the header line differs from the expected one')));
fixture('different separator', withRows([openRow()], HEADER, '|---|---|---|---|---|---|---|---|'), undefined,
  failed(problem('SEPARATOR', 'open', 6, 'the line under the header is not the expected separator')));
fixture('missing separator', `${HEADER}\n\n${openRow()}\n`, undefined, failed(
  problem('SEPARATOR', 'open', 2, 'the line under the header is not the expected separator'),
  problem('OUTSIDE_ROW', 'open', 3, 'only blank lines may follow the table'),
));
fixture('seven cells in a row', withRows([rowText([U1, T0, 'q', 'open', '', '', 'ref'])]), undefined,
  failed(problem('CELL_COUNT', 'open', 7, 'the row has 7 cells (expected 8)')));
fixture('nine cells in a row', withRows([`${openRow()} x |`]), undefined,
  failed(problem('CELL_COUNT', 'open', 7, 'the row has 9 cells (expected 8)')));
fixture('unescaped pipe adds a cell', withRows([rowText([U1, T0, 'a | b', 'suggestion', 'open', '', '', 'ref'])]), undefined,
  failed(problem('CELL_COUNT', 'open', 7, 'the row has 9 cells (expected 8)')));
fixture('escaped pipe stays one cell', withRows([rowText([U1, T0, 'a \\| b', 'suggestion', 'open', '', '', 'ref'])]), undefined,
  singleOpen('PENDING_OPEN ' + U1 + ' open ' + T0 + ' a | b'));
fixture('row without closing pipe', withRows([openRow().slice(0, -1)]), undefined,
  failed(problem('ROW_FORMAT', 'open', 7, 'a row must start and end with |')));
fixture('uppercase ID', withRows([openRow('q-AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')]), undefined,
  failed(problem('ID_FORMAT', 'open', 7, 'ID is not q-<lowercase UUIDv4>: q-AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')));
fixture('lowercase hex ID', withRows([openRow('q-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')]), undefined,
  singleOpen('PENDING_OPEN q-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa open ' + T0 + ' first question', 'q-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa ' + T0));
fixture('UUID version 1', withRows([openRow('q-11111111-1111-1111-8111-111111111111')]), undefined,
  failed(problem('ID_FORMAT', 'open', 7, 'ID is not q-<lowercase UUIDv4>: q-11111111-1111-1111-8111-111111111111')));
fixture('ID without prefix', withRows([openRow('11111111-1111-4111-8111-111111111111')]), undefined,
  failed(problem('ID_FORMAT', 'open', 7, 'ID is not q-<lowercase UUIDv4>: 11111111-1111-4111-8111-111111111111')));
fixture('duplicate ID in one file', withRows([openRow(U1), openRow(U1)]), undefined,
  failed(problem('ID_DUPLICATE', 'open', 8, 'ID already used in the open file at line 7: ' + U1)));
fixture('distinct IDs in one file', withRows([openRow(U1), openRow(U3)]), undefined,
  clean({ rows: 2, open: 2 }, { open: [open1, open3], oldest: U1 + ' ' + T0 }));
fixture('same ID in open and closed file', withRows([openRow(U1)]), withRows([doneRow(U1)]),
  failed(problem('ID_DUPLICATE', 'closed', 7, 'ID already used in the open file at line 7: ' + U1)));
fixture('distinct IDs across files', withRows([openRow(U1)]), withRows([doneRow(U2)]), basicPair);
fixture('status outside the set', withRows([rowText([U1, T0, 'q', 'suggestion', 'hold', '', '', 'ref'])]), undefined,
  failed(problem('STATUS_VALUE', 'open', 7, 'Status is not one of open, partial, answered, withdrawn, superseded:<id>: hold')));
fixture('malformed superseded status', undefined, withRows([rowText([U1, T0, 'q', 'suggestion', 'superseded:none', '', '', 'ref'])]),
  failed(problem('STATUS_VALUE', 'closed', 7, 'Status is not one of open, partial, answered, withdrawn, superseded:<id>: superseded:none')));
fixture('withdrawn in closed file', undefined, withRows([rowText([U1, T0, 'q', 'suggestion', 'withdrawn', '', '', 'ref'])]),
  clean({ rows: 1, closed: 1, withdrawn: 1 }));
fixture('answered in open file', withRows([doneRow()]), undefined,
  failed(problem('PLACEMENT', 'open', 7, 'the open file holds a closed status (answered)')));
fixture('answered in closed file', undefined, withRows([doneRow()]), oneAnswered);
fixture('withdrawn in open file', withRows([rowText([U1, T0, 'q', 'suggestion', 'withdrawn', '', '', 'ref'])]), undefined,
  failed(problem('PLACEMENT', 'open', 7, 'the open file holds a closed status (withdrawn)')));
fixture('superseded in open file', withRows([supRow(U1, U2)]), withRows([doneRow(U2)]),
  failed(problem('PLACEMENT', 'open', 7, 'the open file holds a closed status (superseded:' + U2 + ')')));
fixture('open in closed file', undefined, withRows([openRow()]),
  failed(problem('PLACEMENT', 'closed', 7, 'the closed file holds an open status (open)')));
fixture('open in open file', withRows([openRow()]), undefined, singleOpen());
fixture('partial in closed file', undefined, withRows([doneRow(U2, 'partial')]),
  failed(problem('PLACEMENT', 'closed', 7, 'the closed file holds an open status (partial)')));
fixture('partial in open file', withRows([doneRow(U2, 'partial')]), undefined,
  clean({ rows: 1, open: 1, partial: 1 }, { open: [partial2], oldest: U2 + ' ' + T0 }));
fixture('closed file missing', withRows([openRow(U1, oldAsked)]), null,
  failed(missingFile('closed', 'missing-closed.md')));
fixture('open file missing', null, withRows([doneRow()]),
  failed(missingFile('open', 'missing-open.md')));
fixture('Asked without time', withRows([openRow(U1, '2026-11-18')]), undefined,
  failed(problem('TIME_FORMAT', 'open', 7, 'Asked is not YYYY-MM-DD HH:mm: 2026-11-18')));
fixture('Asked and Answered in year 0099',
  withRows([openRow(U1, '0099-11-18 09:00')]),
  withRows([doneRow(U2, 'answered', '0099-11-18 09:00', 'yes', '0099-11-18 10:00')]),
  clean({ rows: 2, open: 1, closed: 1, answered: 1, stale: 1 }, { warnings: ['PENDING_STALE id=' + U1 + ' asked=0099-11-18 09:00'], open: ['PENDING_OPEN ' + U1 + ' open 0099-11-18 09:00 first question'], oldest: U1 + ' 0099-11-18 09:00' }));
fixture('year 0099 as --today warns on an older row', withRows([openRow(U1, '0099-11-01 09:00')]), undefined,
  clean({ rows: 1, open: 1, stale: 1 }, {
    warnings: ['PENDING_STALE id=' + U1 + ' asked=0099-11-01 09:00'],
    open: ['PENDING_OPEN ' + U1 + ' open 0099-11-01 09:00 first question'],
    oldest: U1 + ' 0099-11-01 09:00',
  }), ['--today', '0099-11-18']);
fixture('year 0000 has a leap day', withRows([openRow(U1, '0000-02-29 09:00')]), undefined,
  clean({ rows: 1, open: 1, stale: 1 }, { warnings: ['PENDING_STALE id=' + U1 + ' asked=0000-02-29 09:00'], open: ['PENDING_OPEN ' + U1 + ' open 0000-02-29 09:00 first question'], oldest: U1 + ' 0000-02-29 09:00' }));
fixture('year 0099 has no leap day', withRows([openRow(U1, '0099-02-29 09:00')]), undefined,
  failed(problem('TIME_FORMAT', 'open', 7, 'Asked is not YYYY-MM-DD HH:mm: 0099-02-29 09:00')));
fixture('Asked on a missing date', withRows([openRow(U1, '2026-02-30 09:00')]), undefined,
  failed(problem('TIME_FORMAT', 'open', 7, 'Asked is not YYYY-MM-DD HH:mm: 2026-02-30 09:00')));
fixture('Asked at hour 25', withRows([openRow(U1, '2026-11-18 25:00')]), undefined,
  failed(problem('TIME_FORMAT', 'open', 7, 'Asked is not YYYY-MM-DD HH:mm: 2026-11-18 25:00')));
fixture('Answered in wrong format', undefined, withRows([doneRow(U2, 'answered', T0, 'yes', '11-18 10:00')]),
  failed(problem('TIME_FORMAT', 'closed', 7, 'Answered is not YYYY-MM-DD HH:mm: 11-18 10:00')));
fixture('empty Question', withRows([rowText([U1, T0, '', 'suggestion', 'open', '', '', 'ref'])]), undefined,
  failed(problem('EMPTY_QUESTION', 'open', 7, 'the Question cell is empty')));
fixture('empty Recommendation', withRows([rowText([U1, T0, 'q', '', 'open', '', '', 'ref'])]), undefined,
  failed(problem('EMPTY_RECOMMEND', 'open', 7, 'the Recommendation cell is empty (write - if there is none)')));
fixture('dash as Recommendation', withRows([rowText([U1, T0, 'q', '-', 'open', '', '', 'ref'])]), undefined,
  singleOpen('PENDING_OPEN ' + U1 + ' open ' + T0 + ' q'));
fixture('empty Ref', withRows([rowText([U1, T0, 'q', 'suggestion', 'open', '', '', ''])]), undefined,
  failed(problem('EMPTY_REF', 'open', 7, 'the Ref cell is empty')));
fixture('answered with empty Answer', undefined, withRows([doneRow(U2, 'answered', T0, '', T1)]),
  failed(problem('ANSWER_MISSING', 'closed', 7, 'status is answered but the Answer cell is empty')));
fixture('answered with empty Answered', undefined, withRows([doneRow(U2, 'answered', T0, 'yes', '')]),
  failed(problem('ANSWERED_AT_MISSING', 'closed', 7, 'status is answered but the Answered cell is empty')));
fixture('partial with empty Answer', withRows([doneRow(U2, 'partial', T0, '', T1)]), undefined,
  failed(problem('ANSWER_MISSING', 'open', 7, 'status is partial but the Answer cell is empty')));
fixture('partial with empty Answered', withRows([doneRow(U2, 'partial', T0, 'some', '')]), undefined,
  failed(problem('ANSWERED_AT_MISSING', 'open', 7, 'status is partial but the Answered cell is empty')));
fixture('partial complete', withRows([doneRow(U2, 'partial', T0, 'some', T1)]), undefined,
  clean({ rows: 1, open: 1, partial: 1 }, { open: [partial2], oldest: U2 + ' ' + T0 }));
fixture('Answered earlier than Asked', undefined, withRows([doneRow(U2, 'answered', T1, 'yes', T0)]),
  failed(problem('ANSWER_BEFORE_ASK', 'closed', 7, 'Answered is earlier than Asked')));
fixture('Answered equal to Asked', undefined, withRows([doneRow(U2, 'answered', T0, 'yes', T0)]), oneAnswered);
fixture('open with an Answer', withRows([rowText([U1, T0, 'q', 'suggestion', 'open', 'yes', '', 'ref'])]), undefined,
  failed(problem('OPEN_HAS_ANSWER', 'open', 7, 'status is open but the Answer cell is filled')));
fixture('open with an Answered time', withRows([rowText([U1, T0, 'q', 'suggestion', 'open', '', T1, 'ref'])]), undefined,
  failed(problem('OPEN_HAS_ANSWERED_AT', 'open', 7, 'status is open but the Answered cell is filled')));
fixture('supersede inside the closed file', undefined, withRows([supRow(U1, U2), doneRow(U2)]),
  clean({ rows: 2, closed: 2, answered: 1, superseded: 1 }));
fixture('superseding row in the open file', withRows([openRow(U2)]), withRows([supRow(U1, U2)]),
  clean({ rows: 2, open: 1, closed: 1, superseded: 1 }, { open: [open2], oldest: U2 + ' ' + T0 }));
fixture('superseding row missing', undefined, withRows([supRow(U1, U2)]),
  failed(problem('SUPERSEDE_MISSING', 'closed', 7, 'no parsed row has the superseding ID: ' + U2)));
fixture('row supersedes itself', undefined, withRows([supRow(U1, U1)]),
  failed(problem('SUPERSEDE_SELF', 'closed', 7, 'the row supersedes itself')));
fixture('supersede target skipped because its row has seven cells',
  withRows([rowText([U2, T0, 'q', 'open', '', '', 'ref'])]), withRows([supRow(U1, U2)]), failed(
    problem('CELL_COUNT', 'open', 7, 'the row has 7 cells (expected 8)'),
    problem('SUPERSEDE_MISSING', 'closed', 7, 'no parsed row has the superseding ID: ' + U2),
  ));
fixture('two-row supersede loop', undefined, withRows([supRow(U1, U2), supRow(U2, U1)]), failed(
  problem('SUPERSEDE_CYCLE', 'closed', 7, 'the supersede chain loops back'),
  problem('SUPERSEDE_CYCLE', 'closed', 8, 'the supersede chain loops back'),
));
fixture('three-row supersede loop', undefined, withRows([supRow(U1, U2), supRow(U2, U3), supRow(U3, U1)]), failed(
  problem('SUPERSEDE_CYCLE', 'closed', 7, 'the supersede chain loops back'),
  problem('SUPERSEDE_CYCLE', 'closed', 8, 'the supersede chain loops back'),
  problem('SUPERSEDE_CYCLE', 'closed', 9, 'the supersede chain loops back'),
));
fixture('supersede chain without a loop', withRows([openRow(U3)]), withRows([supRow(U1, U2), supRow(U2, U3)]),
  clean({ rows: 3, open: 1, closed: 2, superseded: 2 }, { open: [open3], oldest: U3 + ' ' + T0 }));
fixture('row-like line before header', `| any line |\n${withRows([openRow()])}`, undefined, failed(
  problem('HEADER', 'open', 1, 'the header line differs from the expected one'),
  problem('SEPARATOR', 'open', 2, 'the line under the header is not the expected separator'),
  problem('OUTSIDE_ROW', 'open', 4, 'only blank lines may follow the table'),
  problem('OUTSIDE_ROW', 'open', 6, 'only blank lines may follow the table'),
  problem('OUTSIDE_ROW', 'open', 7, 'only blank lines may follow the table'),
  problem('OUTSIDE_ROW', 'open', 8, 'only blank lines may follow the table'),
));
fixture('quoted row before header', beforeRow(`> ${openRow()}`), undefined,
  failed(problem('OUTSIDE_ROW', 'open', 5, 'a line before the table header repeats the column separator')));
fixture('list-prefixed row before header', beforeRow(`- ${openRow()}`), undefined,
  failed(problem('OUTSIDE_ROW', 'open', 5, 'a line before the table header repeats the column separator')));
fixture('fullwidth separators before header', beforeRow(openRow().replaceAll('|', '｜')), undefined,
  failed(problem('OUTSIDE_ROW', 'open', 5, 'a line before the table header repeats the column separator')));
fixture('prose with one pipe before header', beforeRow('note |'), undefined, clean());
fixture('prose with an escaped pipe before header', beforeRow(`note ${U1}, write \\| for a literal pipe.`), undefined, clean());
fixture('mixed fence markers count as prose before the header', beforeRow('~~`'), undefined, clean());
fixture('quoted tilde markers count as prose before the header', beforeRow('> ~~~\n> example |\n> ~~~'), undefined, clean());
fixture('trailing whitespace on header and separator is ignored', withRows([], HEADER + ' \t', SEPARATOR + '\u3000'), undefined,
  clean());
fixture('mixed ASCII and fullwidth pipes before header', beforeRow('note |｜'), undefined,
  failed(problem('OUTSIDE_ROW', 'open', 5, 'a line before the table header repeats the column separator')));
fixture('prose with two pipes before header', beforeRow('note | two | end'), undefined,
  failed(problem('OUTSIDE_ROW', 'open', 5, 'a line before the table header repeats the column separator')));
const delimiterBefore = (line) => problem('OUTSIDE_ROW', 'open', line, 'a line before the table header is a table delimiter row');
fixture('table without outer pipes before header',
  `Question | Status\n--- | ---\nShip? | open\n\n${HEADER}\n${SEPARATOR}\n`, undefined, failed(delimiterBefore(2)));
fixture('aligned delimiter row with one pipe before header', beforeRow(':--- | ---:'), undefined, failed(delimiterBefore(5)));
fixture('single-column delimiter row before header', beforeRow('Question |\n--- |'), undefined, failed(delimiterBefore(6)));
fixture('prose with one pipe and dashes before header', beforeRow('A -- B | C'), undefined, clean());
fixture('prose with a dash cell and a text cell before header', beforeRow('--- | text'), undefined, clean());
fixture('indented row inside the table', withRows([`  ${openRow()}`]), undefined,
  failed(problem('ROW_FORMAT', 'open', 7, 'a row must start and end with |')));
fixture('row with a leading dash', withRows([`- ${openRow()}`]), undefined,
  failed(problem('ROW_FORMAT', 'open', 7, 'a table row must start with |')));
fixture('no newline after the last row', withRows([openRow()]).slice(0, -1), undefined, singleOpen());
fixture('only blank lines after the table', `${withRows([openRow()])}\n\n`, undefined, singleOpen());
fixture('stray row after the table', `${withRows([openRow()])}\n| stray | line |\n`, undefined,
  failed(problem('OUTSIDE_ROW', 'open', 9, 'only blank lines may follow the table')));
fixture('row after a blank line', `${withRows([openRow(U1)])}\n${openRow(U3)}\n`, undefined,
  failed(problem('OUTSIDE_ROW', 'open', 9, 'only blank lines may follow the table')));
fixture('second table', `${withRows([openRow(U1)])}\n${HEADER}\n${SEPARATOR}\n${openRow(U3)}\n`, undefined, failed(
  problem('OUTSIDE_ROW', 'open', 9, 'only blank lines may follow the table'),
  problem('OUTSIDE_ROW', 'open', 10, 'only blank lines may follow the table'),
  problem('OUTSIDE_ROW', 'open', 11, 'only blank lines may follow the table'),
));
fixture('prose after the table', `${withRows([openRow()])}\nA sentence after the table.\n`, undefined,
  failed(problem('OUTSIDE_ROW', 'open', 9, 'only blank lines may follow the table')));
fixture('table inside a code fence', `# Title\n\n\`\`\`\n${[HEADER, SEPARATOR, openRow()].join('\n')}\n\`\`\`\n`, undefined, failed(
  problem('FENCE', 'open', 3, 'a table file cannot contain a code fence'),
  problem('ROW_FORMAT', 'open', 7, 'a table row must start with |'),
));
fixture('table inside a tilde fence', `# Title\n\n~~~\n${[HEADER, SEPARATOR, openRow()].join('\n')}\n~~~\n`, undefined, failed(
  problem('FENCE', 'open', 3, 'a table file cannot contain a code fence'),
  problem('ROW_FORMAT', 'open', 7, 'a table row must start with |'),
));
fixture('header only, no newline', `# Title\n\n${HEADER}`, undefined,
  failed(problem('SEPARATOR', 'open', 0, 'there is no separator line under the header')));
fixture('header and separator only', `# Title\n\n${HEADER}\n${SEPARATOR}`, undefined, clean());
const staleRow = withRows([openRow(U1, '2026-11-01 09:00')]);
fixture('open row older than 14 days warns', staleRow, undefined,
  clean({ rows: 1, open: 1, stale: 1 }, { warnings: [stale1], open: [oldOpen1], oldest: U1 + ' ' + oldAsked }),
  ['--today', '2026-11-16']);
fixture('open row within 14 days is quiet', staleRow, undefined,
  singleOpen(oldOpen1, U1 + ' ' + oldAsked), ['--today', '2026-11-15']);
fixture('--stale-days widens the limit', staleRow, undefined,
  singleOpen(oldOpen1, U1 + ' ' + oldAsked), ['--today', '2026-11-16', '--stale-days', '30']);
fixture('a decimal CLI threshold above the supported date span remains quiet', staleRow, undefined,
  singleOpen(oldOpen1, U1 + ' ' + oldAsked), ['--today', '2026-11-16', '--stale-days', '9'.repeat(400)]);
fixture('old partial row stays open without a stale warning',
  withRows([doneRow(U2, 'partial', oldAsked)]), undefined,
  clean({ rows: 1, open: 1, partial: 1 }, {
    open: ['PENDING_OPEN ' + U2 + ' partial ' + oldAsked + ' second question'],
    oldest: U2 + ' ' + oldAsked,
  }));
fixture('answered row never warns', undefined,
  withRows([doneRow(U2, 'answered', '2026-10-01 09:00', 'yes', '2026-10-01 10:00')]), oneAnswered);

fixture('stale warnings keep table order ahead of all open rows',
  withRows([openRow(U3, '2026-11-02 09:00'), openRow(U1, oldAsked), doneRow(U2, 'partial')]), undefined,
  clean({ rows: 3, open: 3, partial: 1, stale: 2 }, {
    warnings: ['PENDING_STALE id=' + U3 + ' asked=2026-11-02 09:00', stale1],
    open: ['PENDING_OPEN ' + U3 + ' open 2026-11-02 09:00 first question', oldOpen1, partial2],
    oldest: U1 + ' ' + oldAsked,
  }));
fixture('missing open table cannot establish a missing superseding row',
  null, withRows([supRow(U1, U2)]), failed(missingFile('open', 'missing-open.md')));
fixture('undecodable open table cannot establish a missing superseding row',
  Buffer.from([0xff]), withRows([supRow(U1, U2)]), failed(problem('UTF8_INVALID', 'open', 0, 'the file is not valid UTF-8')));
fixture('undecodable open table does not hide a self reference',
  Buffer.from([0xff]), withRows([supRow(U1, U1)]), failed(
    problem('UTF8_INVALID', 'open', 0, 'the file is not valid UTF-8'),
    problem('SUPERSEDE_SELF', 'closed', 7, 'the row supersedes itself'),
  ));
fixture('read failure does not hide a confirmed supersede cycle',
  null, withRows([supRow(U1, U2), supRow(U2, U1)]), failed(
    missingFile('open', 'missing-open.md'),
    problem('SUPERSEDE_CYCLE', 'closed', 7, 'the supersede chain loops back'),
    problem('SUPERSEDE_CYCLE', 'closed', 8, 'the supersede chain loops back'),
  ));

const failures = [];
const skips = [];
let pass = 0;

function run(args, entry = TOOL, nodeArgs = [], timeout) {
  const r = spawnSync(process.execPath, [...nodeArgs, entry, ...args], { encoding: 'utf8', cwd: tmp, timeout });
  assert.ifError(r.error);
  assert.equal(r.signal, null);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function check(name, verify) {
  try {
    verify();
    pass += 1;
  } catch (error) {
    failures.push(name + ' (' + error.message + ')');
  }
}

function checkFixture(f, index) {
  const openPath = path.join(tmp, f.open === null ? 'missing-open.md' : 'open-' + index + '.md');
  const closedPath = path.join(tmp, f.closed === null ? 'missing-closed.md' : 'closed-' + index + '.md');
  if (f.open !== null) fs.writeFileSync(openPath, f.open);
  if (f.closed !== null) fs.writeFileSync(closedPath, f.closed);
  const args = ['--open', openPath, '--closed', closedPath, '--today', '2026-11-18', ...f.args];
  assert.deepEqual(run(args), f.expected);
}

const badArgument = failed(problem('ARGS', 'args', 0, 'unknown option'));
const help = response(0, 'usage: node pending-answers-check.mjs [--open <file>] [--closed <file>] [--today YYYY-MM-DD] [--stale-days N] [--verbose]');
const cli = [
  ['unknown argument exits 2', ['--nope'], badArgument],
  ['missing value exits 2', ['--open'], failed(problem('ARGS', 'args', 0, 'missing value'))],
  ['bad --today exits 2', ['--today', 'tomorrow'], failed(problem('ARGS', 'args', 0, 'invalid date'))],
  ['bad --stale-days exits 2', ['--stale-days', 'x'], failed(problem('ARGS', 'args', 0, 'invalid stale days'))],
  ['--help exits 0', ['--help'], help],
  ['-h exits 0', ['-h'], help],
  ['no tables in the working directory exits 2', [], failed(
    missingFile('open', 'pending-answers.md'),
    missingFile('closed', 'pending-answers-closed.md'),
  )],
];

function defaultFiles() {
  fs.writeFileSync(path.join(tmp, 'pending-answers.md'), withRows([openRow()]));
  fs.writeFileSync(path.join(tmp, 'pending-answers-closed.md'), withRows([doneRow()]));
  assert.deepEqual(run(['--today', '2026-11-18']), basicPair);
}

function unexpectedException() {
  const preload = path.join(tmp, 'throw-once.cjs');
  // Exercise the fallback with a deterministic exception and a multiline detail.
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    'const path = require("node:path");',
    'const open = fs.openSync;',
    'fs.openSync = (file, ...args) => {',
    '  if (typeof file === "string" && path.basename(file) === "throw-input.md") {',
    '    throw { get message() { throw "forced failure\\nsecond line"; } };',
    '  }',
    '  return open(file, ...args);',
    '};',
  ].join('\n'));
  const file = path.join(tmp, 'throw-input.md');
  fs.writeFileSync(file, EMPTY);
  const args = ['--open', file];
  assert.deepEqual(run(args, TOOL, ['--require', preload]),
    failed(problem('EXCEPTION', 'none', 0, 'unexpected exception')));
}

const dateOptions = { today: '2026-11-18' };
const checkTables = (options) => analyze(bytesOf(allOpen), bytesOf(allClosed), options);
const diagnostics = (file, line, code, detail) => ({ file, line, code, detail });
const argumentError = (detail) => diagnostics('args', 0, 'ARGS', detail);
const localOpenRow = {
  file: 'open', line: 7, id: U1, asked: T0, question: 'first question', recommend: 'suggestion',
  status: 'open', answer: '', answeredAt: '', ref: 'ref-1', supersededBy: null,
};
const oldOpenRow = { ...localOpenRow, asked: oldAsked };
const answeredRow = {
  file: 'closed', line: 7, id: U2, asked: T0, question: 'second question', recommend: 'suggestion',
  status: 'answered', answer: 'yes', answeredAt: T1, ref: 'ref-2', supersededBy: null,
};
const partialRow = { ...answeredRow, file: 'open', line: 8, status: 'partial' };
const supersededRow = {
  file: 'closed', line: 9, id: U5, asked: T0, question: 'question', recommend: 'suggestion',
  status: 'superseded:' + U3, answer: '', answeredAt: '', ref: 'ref-3', supersededBy: U3,
};
const allRows = [
  oldOpenRow, partialRow, { ...answeredRow, id: U3 },
  { ...answeredRow, line: 8, id: U4, status: 'withdrawn' }, supersededRow,
];
const oldWarning = diagnostics('open', 7, 'PENDING_STALE', 'id=' + U1 + ' asked=' + oldAsked);
const emptyQuestion = diagnostics('open', 7, 'EMPTY_QUESTION', 'the Question cell is empty');
const invalidDate = 'today must be a YYYY-MM-DD calendar date string';
const invalidThreshold = 'staleDays must be a non-negative safe integer';
const invalidOptionsType = 'options must be a plain object';

function moduleResult(rows, counts, errors = [], warnings = []) {
  return { errors, warnings, rows, counts };
}

const mixedResult = moduleResult(allRows, allCounts, [], [oldWarning]);
const rowsWithEmptyQuestion = [{ ...oldOpenRow, question: '' }, ...allRows.slice(1)];
const openCounts = { ...zeroCounts, rows: 1, open: 1 };
const skippedStale = { ...allCounts, stale: null };
const revoked = Proxy.revocable({}, {});
revoked.revoke();
const throwingKeys = new Proxy({}, { ownKeys() { throw new Error('cannot list keys'); } });
const throwingProperty = new Proxy({ today: T0 }, {
  getOwnPropertyDescriptor() { throw new Error('cannot inspect property'); },
});
const disappearingProperty = new Proxy({ today: T0 }, { getOwnPropertyDescriptor: () => undefined });
let readErrorGetterCalls = 0;
const accessorInput = { get error() { readErrorGetterCalls += 1; return 'unexpected read'; } };

const checks = [
  ['module counts every status and stale warning', () => {
    assert.deepEqual(checkTables(dateOptions), mixedResult);
  }],
  ['module retains numeric diagnostics for readable tables with a validation error', () => {
    const open = bytesOf(allOpen.replace('first question', ''));
    assert.deepEqual(analyze(open, bytesOf(allClosed), dateOptions),
      moduleResult(rowsWithEmptyQuestion, allCounts, [emptyQuestion], [oldWarning]));
  }],
  ['module defaults an undefined threshold, and distinguishes zero', () => {
    assert.deepEqual(checkTables({ ...dateOptions, staleDays: undefined }), mixedResult);
    const options = Object.assign(Object.create(null), { today: '2026-11-18', staleDays: 0 });
    const open = bytesOf(withRows([openRow()]));
    assert.deepEqual(analyze(open, bytesOf(EMPTY), options), moduleResult([localOpenRow], openCounts));
    const nextDay = analyze(open, bytesOf(EMPTY), { ...options, today: '2026-11-19' });
    assert.deepEqual(nextDay, moduleResult([localOpenRow], { ...openCounts, stale: 1 }, [],
      [diagnostics('open', 7, 'PENDING_STALE', 'id=' + U1 + ' asked=' + T0)]));
  }],
  ['module defaults to a threshold of 14 days', () => {
    const open = bytesOf(staleRow);
    const closed = bytesOf(EMPTY);
    assert.deepEqual(analyze(open, closed, { today: '2026-11-15' }), moduleResult([oldOpenRow], openCounts));
    assert.deepEqual(analyze(open, closed, { today: '2026-11-16' }),
      moduleResult([oldOpenRow], { ...openCounts, stale: 1 }, [], [oldWarning]));
  }],
  ['module uses defaults when called with only two arguments', () => {
    const SystemDate = globalThis.Date;
    // Fix the local clock while preserving explicit date arguments used by the parser.
    globalThis.Date = class extends SystemDate {
      constructor(...args) {
        super(...(args.length === 0 ? [2026, 10, 18, 12] : args));
      }
    };
    try {
      const expected = moduleResult([oldOpenRow], { ...openCounts, stale: 1 }, [], [oldWarning]);
      assert.deepEqual(analyze(bytesOf(staleRow), bytesOf(EMPTY)), expected);
    } finally {
      globalThis.Date = SystemDate;
    }
  }],
  ['module preserves table errors, rows and null counts when an option and a file both fail', () => {
    const result = analyze(bytesOf(allOpen.replace('first question', '')), { error: 'missing' }, { today: null });
    assert.deepEqual(result, moduleResult(rowsWithEmptyQuestion.slice(0, 2), unknownCounts, [
      argumentError(invalidDate), emptyQuestion, diagnostics('closed', 0, 'FILE_UNREADABLE', 'missing'),
    ]));
  }],
  ['module reports both malformed fields without throwing', () => {
    assert.deepEqual(checkTables({ today: null, staleDays: null }),
      moduleResult(allRows, skippedStale, [argumentError(invalidDate), argumentError(invalidThreshold)]));
  }],
  ['module reports unknown counts when the open file is unreadable', () => {
    assert.deepEqual(analyze({ error: 'missing' }, bytesOf(withRows([doneRow()])), dateOptions),
      moduleResult([answeredRow], unknownCounts, [diagnostics('open', 0, 'FILE_UNREADABLE', 'missing')]));
  }],
  ['module reports numeric counts for two readable empty tables', () => {
    assert.deepEqual(analyze(bytesOf(EMPTY), bytesOf(EMPTY), dateOptions), moduleResult([], zeroCounts));
  }],
  ['module leaves an absent target undecided if the open table is unreadable', () => {
    const closed = bytesOf(withRows([supRow(U5, U3)]));
    const row = { ...supersededRow, line: 7 };
    assert.deepEqual(analyze({ error: 'missing' }, closed, dateOptions),
      moduleResult([row], unknownCounts, [diagnostics('open', 0, 'FILE_UNREADABLE', 'missing')]));
  }],
  ['module leaves an absent target undecided if the closed table is undecodable', () => {
    const open = bytesOf(withRows([supRow(U5, U3)]));
    const row = { ...supersededRow, file: 'open', line: 7 };
    assert.deepEqual(analyze(open, Buffer.from([0xff]), dateOptions), moduleResult([row], unknownCounts, [
      diagnostics('open', 7, 'PLACEMENT', 'the open file holds a closed status (superseded:' + U3 + ')'),
      diagnostics('closed', 0, 'UTF8_INVALID', 'the file is not valid UTF-8'),
    ]));
  }],
];

const invalidOptions = [
  ['timestamp', { today: '2026-11-18 09:00' }, invalidDate],
  ['slash date', { today: '2026/11/18' }, invalidDate],
  ['impossible date', { today: '2026-02-30' }, invalidDate],
  ['coercible date object', { today: new String('2026-11-18') }, invalidDate],
  ['null date', { today: null }, invalidDate],
  ['nonnumeric threshold', { ...dateOptions, staleDays: 'bad' }, invalidThreshold],
  ['numeric string threshold', { ...dateOptions, staleDays: '0' }, invalidThreshold],
  ['null threshold', { ...dateOptions, staleDays: null }, invalidThreshold],
  ['NaN threshold', { ...dateOptions, staleDays: NaN }, invalidThreshold],
  ['infinite threshold', { ...dateOptions, staleDays: Infinity }, invalidThreshold],
  ['unsafe integer threshold', { ...dateOptions, staleDays: Number.MAX_SAFE_INTEGER + 1 }, invalidThreshold],
  ['negative threshold', { ...dateOptions, staleDays: -1 }, invalidThreshold],
  ['fractional threshold', { ...dateOptions, staleDays: 0.5 }, invalidThreshold],
  ['boolean threshold', { ...dateOptions, staleDays: true }, invalidThreshold],
  ['null options', null, invalidOptionsType],
  ['array options', [], invalidOptionsType],
  ['primitive options', 14, invalidOptionsType],
  ['unknown option', { ...dateOptions, staledays: 0 }, 'unknown option: staledays'],
  ['accessor option', { get today() { throw new Error('getter called'); } }, 'today must be a data property'],
  ['revoked proxy options', revoked.proxy, 'options could not be inspected'],
  ['throwing option keys', throwingKeys, 'options could not be inspected'],
  ['throwing option descriptor', throwingProperty, 'options could not be inspected'],
  ['disappearing option descriptor', disappearingProperty, 'today must be a data property'],
];
for (const [name, options, detail] of invalidOptions) {
  checks.push(['module rejects ' + name, () => {
    assert.deepEqual(checkTables(options), moduleResult(allRows, skippedStale, [argumentError(detail)]));
  }]);
}

const cannotRead = 'cannot read the file';
const uninspectableView = Object.setPrototypeOf(new Uint8Array([0x23]), revoked.proxy);
const invalidInputs = [
  ['byte view with an uninspectable prototype', uninspectableView, 'FILE_UNREADABLE', cannotRead],
  ['missing', undefined, 'FILE_UNREADABLE', cannotRead],
  ['wrong byte type', new Uint8Array([0x23]), 'FILE_UNREADABLE', cannotRead],
  ['malformed read error', { error: Object.create(null) }, 'FILE_UNREADABLE', cannotRead],
  ['read-error accessor', accessorInput, 'FILE_UNREADABLE', cannotRead],
  ['revoked proxy input', revoked.proxy, 'FILE_UNREADABLE', cannotRead],
  ['throwing read-error descriptor', throwingProperty, 'FILE_UNREADABLE', cannotRead],
  ['invalid UTF-8', Buffer.from([0xff]), 'UTF8_INVALID', 'the file is not valid UTF-8'],
];
for (const [name, input, code, detail] of invalidInputs) {
  for (const side of ['open', 'closed']) {
    checks.push(['module reports unknown counts for ' + name + ' on the ' + side + ' side', () => {
      const open = side === 'open' ? input : bytesOf(staleRow);
      const closed = side === 'closed' ? input : bytesOf(withRows([doneRow()]));
      const errors = [diagnostics(side, 0, code, detail)];
      const expected = side === 'open' ? moduleResult([answeredRow], unknownCounts, errors)
        : moduleResult([oldOpenRow], unknownCounts, errors, [oldWarning]);
      assert.deepEqual(analyze(open, closed, dateOptions), expected);
      assert.equal(readErrorGetterCalls, 0);
    }]);
  }
}

checks.push(['review: ignore private files', () => {
  const ignore = fs.readFileSync(path.join(HERE, '..', '.gitignore'), 'utf8').split(/\r?\n/);
  for (const pattern of ['/.review/', '*.bak', '*.orig', '*~']) assert.ok(ignore.includes(pattern), pattern);
}]);
checks.push(['review: same normalized and default paths rejected', () => {
  const file = path.join(tmp, 'pending-answers-closed.md');
  fs.writeFileSync(file, EMPTY);
  for (const args of [['--open', file], ['--open', file, '--closed', path.join(tmp, '.', 'pending-answers-closed.md')]]) {
    const result = run(args);
    assert.equal(result.status, 2);
    assert.match(result.stdout, /PENDING_ERROR SAME_INPUT /);
  }
}]);
checks.push(['review: every repeated file option value must be readable', () => {
  const open = path.join(tmp, 'repeat-open.md');
  const closed = path.join(tmp, 'repeat-closed.md');
  fs.writeFileSync(open, withRows([openRow()]));
  fs.writeFileSync(closed, withRows([doneRow()]));
  const unreadable = failed(problem('ARGS', 'args', 0, 'unreadable file'));
  const absent = path.join(tmp, 'repeat-absent.md');
  for (const args of [
    ['--open', absent, '--open', open, '--closed', closed],
    ['--open', '', '--open', open, '--closed', closed],
    ['--open', open, '--closed', absent, '--closed', closed],
    ['--open', open, '--closed', '', '--closed', closed],
    ['--closed', absent, '--open', open, '--closed', closed],
  ]) {
    assert.deepEqual(run([...args, '--today', '2026-11-18']), unreadable, JSON.stringify(args));
  }
  const verbose = run(['--open', absent, '--open', open, '--closed', closed, '--verbose']);
  assert.equal(verbose.status, 2);
  assert.ok(verbose.stdout.includes('unreadable file: ' + JSON.stringify(absent)));
  for (const args of [
    ['--open', closed, '--open', open, '--closed', closed],
    ['--open', open, '--closed', open, '--closed', closed],
    ['--open', open, '--open', open, '--closed', closed, '--closed', closed],
  ]) {
    assert.deepEqual(run([...args, '--today', '2026-11-18']), basicPair, JSON.stringify(args));
  }
}]);
checks.push(['review: default file errors hide paths and verbose reveals them', () => {
  const file = path.join(tmp, 'absent-private.md');
  const result = run(['--open', file]);
  assert.match(result.stdout, /PENDING_ERROR FILE_UNREADABLE file=open/);
  assert.ok(!result.stdout.includes(file));
  assert.ok(run(['--open', file, '--verbose']).stdout.includes(file));
}]);
checks.push(['review: each duplicate date is validated', () => {
  const result = run(['--today', '2026-12-32', '--today', '2026-12-02']);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /PENDING_ERROR ARGS /);
}]);
checks.push(['review: long sequential supersede chain', () => {
  const id = (n) => `q-${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const lines = Array.from({ length: 3999 }, (_, i) => supRow(id(i), id(i + 1)));
  lines.push(doneRow(id(3999)));
  const input = bytesOf(withRows(lines));
  const start = performance.now();
  const result = analyze(bytesOf(EMPTY), input, dateOptions);
  const elapsed = performance.now() - start;
  assert.equal(result.errors.length, 0);
  assert.equal(result.counts.superseded, 3999);
  assert.ok(elapsed < 1000, `elapsed ${elapsed.toFixed(1)} ms`);
}]);
checks.push(['review: zero-byte files report missing headers', () => {
  const result = analyze(Buffer.alloc(0), Buffer.alloc(0), dateOptions);
  assert.deepEqual(result.errors.map((e) => e.code), ['HEADER_MISSING', 'HEADER_MISSING']);
}]);
checks.push(['review: Korean and space filenames work on disk', () => {
  const open = path.join(tmp, '열린 질문.md');
  const closed = path.join(tmp, '닫힌 질문.md');
  fs.writeFileSync(open, withRows([openRow()]));
  fs.writeFileSync(closed, withRows([doneRow()]));
  assert.deepEqual(run(['--open', open, '--closed', closed, '--today', '2026-11-18']), basicPair);
}]);
checks.push(['review: local date just after midnight differs from UTC', () => {
  const oldTZ = process.env.TZ;
  const SystemDate = globalThis.Date;
  process.env.TZ = 'Asia/Seoul';
  globalThis.Date = class extends SystemDate {
    constructor(...args) { super(...(args.length ? args : ['2026-11-17T15:01:00Z'])); }
  };
  try {
    const result = analyze(bytesOf(withRows([openRow(U1, '2026-11-17 09:00')])), bytesOf(EMPTY), { staleDays: 0 });
    assert.equal(result.warnings.length, 1);
  } finally {
    globalThis.Date = SystemDate;
    if (oldTZ === undefined) delete process.env.TZ; else process.env.TZ = oldTZ;
  }
}]);
checks.push(['review: README instructions match requirements', () => {
  for (const name of ['README.md', 'README.ko.md']) {
    const doc = fs.readFileSync(path.join(HERE, '..', name), 'utf8');
    assert.ok(doc.includes('node pending-answers-check.mjs --today 2026-11-18'));
    assert.ok(doc.includes('SAME_INPUT'));
    assert.ok(doc.includes('--verbose'));
    assert.ok(doc.includes('trim()'));
  }
}]);

checks.push(['r2: argument errors hide values unless verbose', () => {
  const cases = [
    [['private-positional-marker'], 'private-positional-marker', 'extra positional argument'],
    [['--private-option-marker'], '--private-option-marker', 'unknown option'],
    [['--today', 'private-date-marker'], 'private-date-marker', 'invalid date'],
    [['--stale-days', 'private-number-marker'], 'private-number-marker', 'invalid stale days'],
    [['--open', '--private-next-marker'], '--private-next-marker', 'missing value'],
  ];
  for (const [args, secret, reason] of cases) {
    const normal = run(args);
    assert.equal(normal.status, 2);
    assert.match(normal.stdout, new RegExp('PENDING_ERROR ARGS .*' + reason));
    assert.ok(!normal.stdout.includes(secret));
    const verbose = run([...args, '--verbose']);
    assert.equal(verbose.status, 2);
    assert.ok(verbose.stdout.includes(secret));
    assert.match(verbose.stdout, /PENDING_OPEN_SUMMARY open=unknown/);
  }
}]);
checks.push(['r2: table diagnostics hide supplied path values unless verbose', () => {
  const secret = path.join(tmp, 'private-marker', 'value');
  const input = path.join(tmp, 'invalid-table.md');
  const badRow = rowText([secret, secret, 'q', '-', secret, '', '', 'ref']);
  fs.writeFileSync(input, withRows([badRow, badRow]));
  const other = path.join(tmp, 'valid-table.md');
  fs.writeFileSync(other, EMPTY);
  const args = ['--open', input, '--closed', other];
  const normal = run(args);
  assert.equal(normal.status, 2);
  for (const code of ['ID_FORMAT', 'ID_DUPLICATE', 'TIME_FORMAT', 'STATUS_VALUE']) assert.ok(normal.stdout.includes(code));
  assert.ok(!normal.stdout.includes(secret));
  assert.ok(run([...args, '--verbose']).stdout.includes(secret));
}]);
checks.push(['r2: distinct case-sensitive file identities stay distinct', () => {
  const preload = path.join(tmp, 'case-identities.cjs');
  const lower = path.join(tmp, 'case-probe.md');
  const upper = path.join(tmp, 'CASE-PROBE.md');
  const lowerData = path.join(tmp, 'lower-data.md');
  const upperData = path.join(tmp, 'upper-data.md');
  fs.writeFileSync(lowerData, EMPTY);
  fs.writeFileSync(upperData, EMPTY);
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    `const lower = ${JSON.stringify(lower)}, upper = ${JSON.stringify(upper)};`,
    `const lowerData = ${JSON.stringify(lowerData)}, upperData = ${JSON.stringify(upperData)};`,
    'const stat = fs.statSync, open = fs.openSync, real = fs.realpathSync.native;',
    'const actual = file => file === lower ? lowerData : file === upper ? upperData : file;',
    'fs.statSync = (file, ...args) => stat(actual(file), ...args);',
    'fs.openSync = (file, ...args) => open(actual(file), ...args);',
    'fs.realpathSync.native = (file, ...args) => file === lower || file === upper ? file : real(file, ...args);',
  ].join('\n'));
  assert.deepEqual(run(['--open', lower, '--closed', upper], TOOL, ['--require', preload]), clean());
}]);
checks.push(['CLI rejects a directory in either input slot without exposing its path', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'not-a-table-'));
  const file = path.join(tmp, 'regular-table.md');
  const preload = path.join(tmp, 'directory-open.cjs');
  fs.writeFileSync(file, EMPTY);
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    `const directory = ${JSON.stringify(dir)};`,
    'const open = fs.openSync;',
    'fs.openSync = (file, ...args) => {',
    '  if (file === directory) process.exit(99);',
    '  return open(file, ...args);',
    '};',
  ].join('\n'));
  for (const [open, closed, which] of [[dir, file, 'open'], [file, dir, 'closed']]) {
    const args = ['--open', open, '--closed', closed];
    const nodeArgs = ['--require', preload];
    assert.deepEqual(run(args, TOOL, nodeArgs), failed(problem('FILE_UNREADABLE', which, 0, 'cannot read the file')),
      'the directory must be rejected without calling openSync');
    assert.deepEqual(run([...args, '--verbose'], TOOL, nodeArgs), failed(problem('FILE_UNREADABLE', which, 0, 'input is not a regular file')));
  }
  assert.deepEqual(run(['--open', dir, '--closed', dir], TOOL, ['--require', preload]),
    failed(problem('SAME_INPUT', 'args', 0, 'open and closed inputs refer to the same file')));
}]);
// The test frame skips a case before it runs, so the missing tool is probed once here.
// Only ENOENT counts as missing. Any other error, signal, or status stays a failure inside the case.
const mkfifoMissing = process.platform !== 'win32'
  && spawnSync('mkfifo', [path.join(tmp, 'probe.fifo')], { encoding: 'utf8', timeout: 5000 }).error?.code === 'ENOENT';
checks.push(['CLI rejects a POSIX FIFO without blocking', () => {
  const fifo = path.join(tmp, 'input.fifo');
  const file = path.join(tmp, 'fifo-table.md');
  const closed = path.join(tmp, 'fifo-closed.md');
  const preload = path.join(tmp, 'fifo-open.cjs');
  const created = spawnSync('mkfifo', [fifo], { encoding: 'utf8', timeout: 5000 });
  assert.ifError(created.error);
  assert.equal(created.status, 0, created.stderr);
  fs.writeFileSync(file, EMPTY);
  fs.writeFileSync(closed, EMPTY);
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    `const fifo = ${JSON.stringify(fifo)}, regular = ${JSON.stringify(file)};`,
    'const open = fs.openSync;',
    'fs.openSync = (file, ...args) => {',
    '  if (file === fifo) process.exit(99);',
    '  return open(file === regular ? fifo : file, ...args);',
    '};',
  ].join('\n'));
  const expected = failed(problem('FILE_UNREADABLE', 'open', 0, 'input is not a regular file'));
  const nodeArgs = ['--require', preload];
  assert.deepEqual(run(['--open', fifo, '--closed', closed, '--verbose'], TOOL, nodeArgs, 5000), expected,
    'a FIFO must be rejected before openSync');
  if (fs.constants.O_NONBLOCK !== undefined) {
    // Simulate the checked regular path turning into the FIFO at open time.
    assert.deepEqual(run(['--open', file, '--closed', closed, '--verbose'], TOOL, nodeArgs, 5000), expected);
  }
}, process.platform === 'win32' || mkfifoMissing ? 'requires POSIX mkfifo' : undefined]);
checks.push(['CLI passes O_NONBLOCK to openSync', () => {
  const file = path.join(tmp, 'nonblock-table.md');
  const closed = path.join(tmp, 'nonblock-closed.md');
  const preload = path.join(tmp, 'nonblock-open.cjs');
  fs.writeFileSync(file, EMPTY);
  fs.writeFileSync(closed, EMPTY);
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    `const target = ${JSON.stringify(file)};`,
    'const open = fs.openSync;',
    'let flags;',
    'fs.openSync = (file, ...args) => { if (file === target) flags = args[0]; return open(file, ...args); };',
    'process.on("exit", () => {',
    '  const bit = fs.constants.O_NONBLOCK;',
    '  if ((flags & bit) !== bit) process.exitCode = 98;',
    '});',
  ].join('\n'));
  assert.deepEqual(run(['--open', file, '--closed', closed], TOOL, ['--require', preload]), clean(),
    'openSync must receive the O_NONBLOCK bit');
}, fs.constants.O_NONBLOCK === undefined ? 'O_NONBLOCK unavailable' : undefined]);
checks.push(['CLI verifies the opened input and closes it on rejection', () => {
  const file = path.join(tmp, 'descriptor-check.md');
  const closed = path.join(tmp, 'descriptor-closed.md');
  const preload = path.join(tmp, 'descriptor-check.cjs');
  fs.writeFileSync(file, EMPTY);
  fs.writeFileSync(closed, EMPTY);
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    `const target = ${JSON.stringify(file)};`,
    'const { openSync, fstatSync, closeSync, readFileSync } = fs;',
    'let candidate, didClose = false;',
    'fs.openSync = (file, ...args) => { const fd = openSync(file, ...args); if (file === target) candidate = fd; return fd; };',
    'fs.fstatSync = (fd, ...args) => fd === candidate ? { isFile: () => false } : fstatSync(fd, ...args);',
    'fs.readFileSync = (file, ...args) => { if (file === candidate) throw new Error("unexpected read"); return readFileSync(file, ...args); };',
    'fs.closeSync = fd => { if (fd === candidate) { didClose = true; candidate = undefined; } return closeSync(fd); };',
    'process.on("exit", () => { if (!didClose) process.exitCode = 99; });',
  ].join('\n'));
  assert.deepEqual(run(['--open', file, '--closed', closed, '--verbose'], TOOL, ['--require', preload]),
    failed(problem('FILE_UNREADABLE', 'open', 0, 'input is not a regular file')));
}]);
checks.push(['CLI preserves a read error when closeSync also fails', () => {
  const file = path.join(tmp, 'read-and-close.md');
  const closed = fs.mkdtempSync(path.join(tmp, 'read-and-close-directory-'));
  fs.writeFileSync(file, EMPTY);
  const preload = closeFailurePreload(file, true);
  const args = ['--open', file, '--closed', closed, '--verbose'];
  assert.deepEqual(run(args, TOOL, ['--require', preload]), failed(
    problem('FILE_UNREADABLE', 'open', 0, 'forced read failure'),
    problem('FILE_UNREADABLE', 'closed', 0, 'input is not a regular file'),
  ));
}]);
checks.push(['CLI reports a closeSync failure after a successful read as that input', () => {
  const file = path.join(tmp, 'close-only.md');
  const closed = path.join(tmp, 'close-only-closed.md');
  fs.writeFileSync(file, EMPTY);
  fs.writeFileSync(closed, EMPTY);
  const preload = closeFailurePreload(file, false);
  const args = ['--open', file, '--closed', closed];
  assert.deepEqual(run(args, TOOL, ['--require', preload]),
    failed(problem('FILE_UNREADABLE', 'open', 0, 'cannot read the file')));
  assert.deepEqual(run([...args, '--verbose'], TOOL, ['--require', preload]),
    failed(problem('FILE_UNREADABLE', 'open', 0, 'cannot close the file: forced close failure')));
}]);
checks.push(['CLI keeps the first input error when the second input fails to close', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'close-second-directory-'));
  const file = path.join(tmp, 'close-second.md');
  fs.writeFileSync(file, EMPTY);
  const preload = closeFailurePreload(file, false);
  assert.deepEqual(run(['--open', dir, '--closed', file, '--verbose'], TOOL, ['--require', preload]), failed(
    problem('FILE_UNREADABLE', 'open', 0, 'input is not a regular file'),
    problem('FILE_UNREADABLE', 'closed', 0, 'cannot close the file: forced close failure'),
  ));
}]);

// The child exits 99 when the target descriptor is never closed, so skipping closeSync cannot pass.
function closeFailurePreload(file, failRead) {
  const preload = file + '.cjs';
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    `const target = ${JSON.stringify(file)}, failRead = ${failRead};`,
    'const { openSync, readFileSync, closeSync } = fs;',
    'let candidate, didClose = false;',
    'fs.openSync = (file, ...args) => { const fd = openSync(file, ...args); if (file === target) candidate = fd; return fd; };',
    'fs.readFileSync = (file, ...args) => {',
    '  if (file === candidate && failRead) throw new Error("forced read failure");',
    '  return readFileSync(file, ...args);',
    '};',
    'fs.closeSync = fd => {',
    '  closeSync(fd);',
    '  if (fd === candidate) { candidate = undefined; didClose = true; throw new Error("forced close failure"); }',
    '};',
    'process.on("exit", () => { if (!didClose) process.exitCode = 99; });',
  ].join('\n'));
  return preload;
}

checks.push(['r2: hard links share a file identity', () => {
  const file = path.join(tmp, 'hardlink-source.md');
  const alias = path.join(tmp, 'hardlink-alias.md');
  fs.writeFileSync(file, EMPTY);
  fs.linkSync(file, alias);
  const result = run(['--open', file, '--closed', alias]);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /PENDING_ERROR SAME_INPUT /);
}]);
checks.push(['r2: duplicate edges reuse long chain results', () => {
  const id = (n) => `q-${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const lines = Array.from({ length: 2000 }, (_, i) => supRow(id(i), id(i + 1)));
  lines.push(doneRow(id(2000), 'withdrawn'));
  for (let i = 0; i < 2000; i += 1) lines.push(supRow(id(0), id(1)));
  const start = performance.now();
  const result = analyze(bytesOf(EMPTY), bytesOf(withRows(lines)), dateOptions);
  assert.equal(result.errors.filter((e) => e.code === 'ID_DUPLICATE').length, 2000);
  assert.equal(result.errors.filter((e) => e.code === 'SUPERSEDE_CYCLE').length, 0);
  assert.ok(performance.now() - start < 1000, 'duplicate chain took over 1 second');
}]);

const isWindows = process.platform === 'win32';
const linkType = isWindows ? 'junction' : 'dir';
const linkName = isWindows ? 'Windows directory junction' : 'POSIX directory symlink';
checks.push(['CLI runs through a ' + linkName, () => {
  const prefix = isWindows ? '.junction-test-' : '.symlink-test-';
  const linkFixture = fs.mkdtempSync(path.join(path.dirname(TOOL), prefix));
  const target = path.join(linkFixture, 'target');
  const alias = path.join(linkFixture, 'alias');
  const directEntry = path.join(target, path.basename(TOOL));
  const linkedEntry = path.join(alias, path.basename(TOOL));
  try {
    fs.mkdirSync(target);
    fs.copyFileSync(TOOL, directEntry);
    fs.symlinkSync(target, alias, linkType);
    assert.notEqual(linkedEntry, fs.realpathSync.native(linkedEntry));
    const input = path.join(target, 'input.md');
    fs.writeFileSync(input, EMPTY);
    const same = run(['--open', input, '--closed', path.join(alias, 'input.md')]);
    assert.equal(same.status, 2);
    assert.match(same.stdout, /PENDING_ERROR SAME_INPUT /);
    fs.unlinkSync(input);
    assert.deepEqual(run(['--nope'], directEntry), badArgument);
    assert.deepEqual(run(['--nope'], linkedEntry), badArgument);
  } finally {
    if (fs.readdirSync(linkFixture).includes('alias')) fs.unlinkSync(alias);
    if (fs.existsSync(path.join(target, 'input.md'))) fs.unlinkSync(path.join(target, 'input.md'));
    if (fs.existsSync(directEntry)) fs.unlinkSync(directEntry);
    if (fs.existsSync(target)) fs.rmdirSync(target);
    fs.rmdirSync(linkFixture);
  }
}]);

try {
  fixtures.forEach((f, index) => check(f.name, () => checkFixture(f, index)));
  for (const [name, args, expected] of cli) {
    check(name, () => assert.deepEqual(run(args), expected));
  }
  check('default file names in the working directory', defaultFiles);
  check('unexpected exception has a complete failure response', unexpectedException);
  for (const [name, verify, skipReason] of checks) {
    if (skipReason) skips.push(name + ' (' + skipReason + ')');
    else check(name, verify);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

for (const failure of failures) console.log('FAIL ' + failure);
for (const skip of skips) console.log('SKIP ' + skip);
const total = pass + failures.length + skips.length;
console.log('pass=' + pass + ' fail=' + failures.length + ' skip=' + skips.length + ' total=' + total);
process.exitCode = failures.length === 0 ? 0 : 1;
