#!/usr/bin/env node
// Checker for a pair of Markdown tables that track pending questions:
// an open table and a closed table. No dependencies, Node 18 or later.
//
// Usage:
//   node pending-answers-check.mjs [--open <file>] [--closed <file>] [--today YYYY-MM-DD] [--stale-days N] [--verbose]
//
// Defaults: ./pending-answers.md and ./pending-answers-closed.md in the current directory.
// In check mode, require exit 0 and the PENDING_ANSWERS_CHECK success summary.
// Exit 2 reports a format or rule violation, unreadable input, bad arguments or an exception.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HEADER = '| ID | Asked | Question | Recommendation | Status | Answer | Answered | Ref |';
const SEPARATOR = '| --- | --- | --- | --- | --- | --- | --- | --- |';
const COLUMNS = 8;
const PLAIN_STATUSES = ['open', 'answered', 'partial', 'withdrawn'];
const OPEN_STATUSES = ['open', 'partial'];
const ID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const ID_RE = new RegExp(`^q-${ID_PATTERN}$`);
const SUPERSEDE_RE = new RegExp(`^superseded:(q-${ID_PATTERN})$`);
const DEFAULT_STALE_DAYS = 14;
const DAY_MS = 86400000;

function parseTime(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (h > 23 || mi > 59) return null;
  // Date.UTC treats years 0 through 99 as 1900 through 1999.
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  date.setUTCHours(h, mi);
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date.getTime();
}

function parseDay(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  return parseTime(`${text} 00:00`);
}

function localToday() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

function splitRow(line) {
  if (!line.startsWith('|') || !line.endsWith('|') || line.endsWith('\\|')) return null;
  return line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

// GFM accepts a table without outer pipes, so its delimiter row is what marks a table
// even when every line of it holds a single pipe.
function isDelimiterRow(line) {
  const text = line.trim();
  if (!text.includes('|')) return false;
  const inner = text.replace(/^\|/, '').replace(/\|$/, '');
  return inner.split('|').every((cell) => /^:?-+:?$/.test(cell.trim()));
}

function cut(text, max) {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join('')}...` : text;
}

function readErrorDetail(input) {
  try {
    const property = Object.getOwnPropertyDescriptor(input ?? {}, 'error');
    if (typeof property?.value === 'string') return property.value;
  } catch {
    // A proxy may throw while its error property is inspected.
  }
  return 'cannot read the file';
}

function isBufferInput(input) {
  try {
    return ArrayBuffer.isView(input) && Buffer.isBuffer(input);
  } catch {
    // Buffer detection can fail while traversing an altered prototype chain.
    return false;
  }
}

// Parses a Buffer or reports an unreadable input. Error-record getters are not invoked.
function parseTable(input, kind) {
  const errors = [];
  const rows = [];
  const add = (line, code, detail) => errors.push({ file: kind, line, code, detail });
  if (!isBufferInput(input)) {
    add(0, 'FILE_UNREADABLE', readErrorDetail(input));
    return { errors, rows, readable: false };
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
  } catch {
    add(0, 'UTF8_INVALID', 'the file is not valid UTF-8');
    return { errors, rows, readable: false };
  }
  if (text.charCodeAt(0) === 0xfeff) {
    add(1, 'BOM', 'the file starts with a byte order mark');
    text = text.slice(1);
  }
  let state = 'before';
  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const lineNo = index + 1;
    const line = raw.trimEnd();
    const rowLike = /^\s*\|/.test(line);
    if (state === 'before') {
      if (/^\s*(?:`{3,}|~{3,})/.test(line)) {
        add(lineNo, 'FENCE', 'a table file cannot contain a code fence');
        return;
      }
      if (!rowLike) {
        if (/(?<!\\)[|｜].*(?<!\\)[|｜]/su.test(line)) {
          add(lineNo, 'OUTSIDE_ROW', 'a line before the table header repeats the column separator');
        } else if (isDelimiterRow(line)) {
          add(lineNo, 'OUTSIDE_ROW', 'a line before the table header is a table delimiter row');
        }
        return;
      }
      if (line !== HEADER) add(lineNo, 'HEADER', 'the header line differs from the expected one');
      state = 'separator';
      return;
    }
    if (state === 'separator') {
      if (line !== SEPARATOR) add(lineNo, 'SEPARATOR', 'the line under the header is not the expected separator');
      state = rowLike ? 'rows' : 'after';
      return;
    }
    if (state === 'after') {
      if (line.trim() !== '') add(lineNo, 'OUTSIDE_ROW', 'only blank lines may follow the table');
      return;
    }
    if (!rowLike) {
      if (line.trim() !== '') add(lineNo, 'ROW_FORMAT', 'a table row must start with |');
      state = 'after';
      return;
    }
    const cells = splitRow(line);
    if (cells === null) {
      add(lineNo, 'ROW_FORMAT', 'a row must start and end with |');
      return;
    }
    if (cells.length !== COLUMNS) {
      add(lineNo, 'CELL_COUNT', `the row has ${cells.length} cells (expected ${COLUMNS})`);
      return;
    }
    const [id, asked, question, recommend, status, answer, answeredAt, ref] = cells;
    rows.push({ file: kind, line: lineNo, id, asked, question, recommend, status, answer, answeredAt, ref });
  });
  if (state === 'before') add(0, 'HEADER_MISSING', 'there is no table header line');
  if (state === 'separator') add(0, 'SEPARATOR', 'there is no separator line under the header');

  for (const row of rows) {
    const where = row.line;
    if (!ID_RE.test(row.id)) add(where, 'ID_FORMAT', `ID is not q-<lowercase UUIDv4>: ${row.id}`);
    const askedMs = parseTime(row.asked);
    if (askedMs === null) add(where, 'TIME_FORMAT', `Asked is not YYYY-MM-DD HH:mm: ${row.asked}`);
    if (row.question === '') add(where, 'EMPTY_QUESTION', 'the Question cell is empty');
    if (row.recommend === '') add(where, 'EMPTY_RECOMMEND', 'the Recommendation cell is empty (write - if there is none)');
    if (row.ref === '') add(where, 'EMPTY_REF', 'the Ref cell is empty');
    const supersede = SUPERSEDE_RE.exec(row.status);
    const statusValid = PLAIN_STATUSES.includes(row.status) || supersede !== null;
    if (!statusValid) add(where, 'STATUS_VALUE', `Status is not one of open, partial, answered, withdrawn, superseded:<id>: ${row.status}`);
    row.supersededBy = supersede === null ? null : supersede[1];
    if (statusValid) {
      const isOpenStatus = OPEN_STATUSES.includes(row.status);
      if (kind === 'open' && !isOpenStatus) add(where, 'PLACEMENT', `the open file holds a closed status (${row.status})`);
      if (kind === 'closed' && isOpenStatus) add(where, 'PLACEMENT', `the closed file holds an open status (${row.status})`);
    }
    const answeredMs = row.answeredAt === '' ? null : parseTime(row.answeredAt);
    if (row.answeredAt !== '' && answeredMs === null) {
      add(where, 'TIME_FORMAT', `Answered is not YYYY-MM-DD HH:mm: ${row.answeredAt}`);
    }
    if (askedMs !== null && answeredMs !== null && answeredMs < askedMs) {
      add(where, 'ANSWER_BEFORE_ASK', 'Answered is earlier than Asked');
    }
    if (row.status === 'answered' || row.status === 'partial') {
      if (row.answer === '') add(where, 'ANSWER_MISSING', `status is ${row.status} but the Answer cell is empty`);
      if (row.answeredAt === '') add(where, 'ANSWERED_AT_MISSING', `status is ${row.status} but the Answered cell is empty`);
    }
    if (row.status === 'open') {
      if (row.answer !== '') add(where, 'OPEN_HAS_ANSWER', 'status is open but the Answer cell is filled');
      if (row.answeredAt !== '') add(where, 'OPEN_HAS_ANSWERED_AT', 'status is open but the Answered cell is filled');
    }
  }
  return { errors, rows, readable: true };
}

function analyzeOptions(options, errors) {
  const add = (detail) => errors.push({ file: 'args', line: 0, code: 'ARGS', detail });
  const values = Object.create(null);
  try {
    const prototype = typeof options === 'object' && options !== null ? Object.getPrototypeOf(options) : undefined;
    if (prototype !== Object.prototype && prototype !== null) {
      add('options must be a plain object');
      return { todayMs: null };
    }
    for (const key of Reflect.ownKeys(options)) {
      if (key !== 'today' && key !== 'staleDays') {
        add('unknown option: ' + String(key));
        continue;
      }
      const property = Object.getOwnPropertyDescriptor(options, key);
      if (property && Object.hasOwn(property, 'value')) values[key] = property.value;
      else add(key + ' must be a data property');
    }
  } catch {
    add('options could not be inspected');
    return { todayMs: null };
  }
  const { today = localToday(), staleDays = DEFAULT_STALE_DAYS } = values;
  const todayMs = parseDay(today);
  if (todayMs === null) add('today must be a YYYY-MM-DD calendar date string');
  if (!Number.isSafeInteger(staleDays) || staleDays < 0) add('staleDays must be a non-negative safe integer');
  return { todayMs: errors.length === 0 ? todayMs : null, staleDays };
}

// Checks both tables together. Each input is a Buffer or a read-error record.
// Unreadable or undecodable input nulls all counts.
// A missing target is determined from parsed rows when both tables are readable.
// Invalid options, including failed property inspection, report ARGS and leave the stale count unknown.
export function analyze(openInput, closedInput, options = {}) {
  const optionErrors = [];
  const { todayMs, staleDays } = analyzeOptions(options, optionErrors);
  const openTable = parseTable(openInput, 'open');
  const closedTable = parseTable(closedInput, 'closed');
  const bothReadable = openTable.readable && closedTable.readable;
  const errors = [...optionErrors, ...openTable.errors, ...closedTable.errors];
  const warnings = [];
  const rows = [...openTable.rows, ...closedTable.rows];
  const add = (row, code, detail) => errors.push({ file: row.file, line: row.line, code, detail });
  const byId = new Map();
  for (const row of rows) {
    if (byId.has(row.id)) {
      const first = byId.get(row.id);
      add(row, 'ID_DUPLICATE', `ID already used in the ${first.file} file at line ${first.line}: ${row.id}`);
    } else byId.set(row.id, row);
  }
  // Resolve each first-occurrence chain once; only nodes in a cycle point back to themselves.
  const resolved = new Set();
  const cycleIds = new Set();
  const duplicateChains = new Map();
  for (const id of byId.keys()) {
    const chain = [];
    const positions = new Map();
    let next = id;
    while (next !== null && byId.has(next) && !resolved.has(next) && !positions.has(next)) {
      positions.set(next, chain.length);
      chain.push(next);
      next = byId.get(next).supersededBy;
    }
    if (positions.has(next)) {
      for (let i = positions.get(next); i < chain.length; i += 1) cycleIds.add(chain[i]);
    }
    for (const visited of chain) resolved.add(visited);
  }
  for (const row of rows) {
    if (row.status === 'open' && todayMs !== null) {
      const askedMs = parseTime(row.asked);
      if (askedMs !== null) {
        const askedDay = Math.floor(askedMs / DAY_MS) * DAY_MS;
        if ((todayMs - askedDay) / DAY_MS > staleDays) {
          warnings.push({ file: row.file, line: row.line, code: 'PENDING_STALE', detail: `id=${row.id} asked=${row.asked}` });
        }
      }
    }
    if (row.supersededBy === null) continue;
    if (row.supersededBy === row.id) {
      add(row, 'SUPERSEDE_SELF', 'the row supersedes itself');
      continue;
    }
    if (!byId.has(row.supersededBy)) {
      if (bothReadable) add(row, 'SUPERSEDE_MISSING', `no parsed row has the superseding ID: ${row.supersededBy}`);
      continue;
    }
    if (byId.get(row.id) === row) {
      if (cycleIds.has(row.id)) add(row, 'SUPERSEDE_CYCLE', 'the supersede chain loops back');
      continue;
    }
    let byTarget = duplicateChains.get(row.id);
    if (!byTarget) {
      byTarget = new Map();
      duplicateChains.set(row.id, byTarget);
    }
    if (byTarget.has(row.supersededBy)) {
      if (byTarget.get(row.supersededBy)) add(row, 'SUPERSEDE_CYCLE', 'the supersede chain loops back');
      continue;
    }
    const seen = new Set([row.id]);
    let next = row.supersededBy;
    let cycle = false;
    while (next !== null && byId.has(next)) {
      if (next === row.id) {
        cycle = true;
        break;
      }
      if (seen.has(next)) break;
      seen.add(next);
      next = byId.get(next).supersededBy;
    }
    byTarget.set(row.supersededBy, cycle);
    if (cycle) add(row, 'SUPERSEDE_CYCLE', 'the supersede chain loops back');
  }
  const counts = { rows: rows.length, open: 0, partial: 0, closed: 0, answered: 0, withdrawn: 0, superseded: 0, stale: todayMs === null ? null : warnings.length };
  for (const row of rows) {
    if (row.status === 'open') counts.open += 1;
    else if (row.status === 'partial') {
      counts.open += 1;
      counts.partial += 1;
    } else if (row.status === 'answered') {
      counts.closed += 1;
      counts.answered += 1;
    } else if (row.status === 'withdrawn') {
      counts.closed += 1;
      counts.withdrawn += 1;
    } else if (row.supersededBy !== null) {
      counts.closed += 1;
      counts.superseded += 1;
    }
  }
  if (!bothReadable) {
    for (const key of Object.keys(counts)) counts[key] = null;
  }
  return { errors, warnings, rows, counts };
}

// Returns the bytes of a regular file or a read-error record. Problems stay with this input and never throw.
function readInput(file) {
  let fd;
  let input;
  try {
    // Reject non-files before opening, then validate the actual opened object.
    if (!fs.statSync(file).isFile()) return { error: 'input is not a regular file' };
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
    input = fs.fstatSync(fd).isFile() ? fs.readFileSync(fd) : { error: 'input is not a regular file' };
  } catch (error) {
    input = { error: String(error.message ?? error) };
  }
  if (fd !== undefined) {
    try {
      fs.closeSync(fd);
    } catch (error) {
      // A close failure after a successful read becomes this input's diagnostic; an earlier one is kept.
      if (Buffer.isBuffer(input)) input = { error: 'cannot close the file: ' + String(error.message ?? error) };
    }
  }
  return input;
}

const UNKNOWN_SUMMARY = 'rows=unknown open=unknown partial=unknown closed=unknown answered=unknown withdrawn=unknown superseded=unknown stale=unknown';

function errorLine(code, file, line, detail) {
  const oneLine = String(detail).replace(/\r\n|\r|\n/g, '\\n');
  return `PENDING_ERROR ${code} file=${file} line=${line} ${oneLine}`;
}

function report(result, out, verbose) {
  const errors = result.errors;
  for (const e of errors) {
    let detail = e.detail;
    if (!verbose && e.code === 'FILE_UNREADABLE') detail = 'cannot read the file';
    if (!verbose && ['ID_FORMAT', 'ID_DUPLICATE', 'TIME_FORMAT', 'STATUS_VALUE'].includes(e.code)) {
      detail = detail.slice(0, detail.indexOf(': '));
    }
    out.push(errorLine(e.code, e.file, e.line, detail));
  }
  if (errors.length > 0) {
    out.push(`PENDING_ANSWERS_CHECK ${UNKNOWN_SUMMARY} errors=${errors.length} exit=2`);
    out.push('PENDING_OPEN_SUMMARY open=unknown');
    return 2;
  }
  for (const w of result.warnings) out.push(`${w.code} ${w.detail}`);
  const openRows = result.rows.filter((row) => OPEN_STATUSES.includes(row.status));
  for (const row of openRows) out.push(`PENDING_OPEN ${row.id} ${row.status} ${row.asked} ${cut(row.question, 60)}`);
  const c = result.counts;
  out.push(`PENDING_ANSWERS_CHECK rows=${c.rows} open=${c.open} partial=${c.partial} closed=${c.closed} answered=${c.answered} withdrawn=${c.withdrawn} superseded=${c.superseded} stale=${c.stale} errors=0 exit=0`);
  if (openRows.length === 0) out.push('PENDING_OPEN_SUMMARY open=0');
  else {
    // Successful rows have valid, fixed-width timestamps that sort chronologically as strings.
    // A tie keeps the first row in table order.
    const oldest = openRows.reduce((a, b) => (b.asked < a.asked ? b : a));
    out.push(`PENDING_OPEN_SUMMARY open=${openRows.length} oldest=${oldest.id} ${oldest.asked}`);
  }
  return 0;
}

const USAGE = 'usage: node pending-answers-check.mjs [--open <file>] [--closed <file>] [--today YYYY-MM-DD] [--stale-days N] [--verbose]';

function parseArgs(argv) {
  const opts = {
    open: path.resolve('pending-answers.md'),
    closed: path.resolve('pending-answers-closed.md'),
    today: undefined,
    staleDays: DEFAULT_STALE_DAYS,
    help: false,
    verbose: false,
    replacedFiles: [],
  };
  const seenFiles = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--verbose') opts.verbose = true;
    else if (arg === '--open' || arg === '--closed' || arg === '--today' || arg === '--stale-days') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return { error: 'missing value', input: value ?? arg };
      if (arg === '--stale-days') {
        if (!/^\d+$/.test(value)) return { error: 'invalid stale days', input: value };
        // Any larger decimal threshold exceeds the entire supported calendar span.
        opts.staleDays = Math.min(Number(value), Number.MAX_SAFE_INTEGER);
      } else {
        if (arg === '--today' && parseDay(value) === null) return { error: 'invalid date', input: value };
        const key = arg.slice(2);
        if ((arg === '--open' || arg === '--closed') && seenFiles.has(key)) opts.replacedFiles.push(opts[key]);
        seenFiles.add(key);
        opts[key] = value;
      }
      i += 1;
    } else return { error: arg.startsWith('-') ? 'unknown option' : 'extra positional argument', input: arg };
  }
  return { opts };
}

function sameInput(open, closed) {
  try {
    const a = fs.statSync(open, { bigint: true });
    const b = fs.statSync(closed, { bigint: true });
    if (a.ino !== 0n && b.ino !== 0n) return a.dev === b.dev && a.ino === b.ino;
  } catch { /* Compare paths when a file cannot be statted. */ }
  const normalize = (file) => {
    let resolved = path.resolve(file);
    try { resolved = fs.realpathSync.native(resolved); } catch { /* Missing inputs are handled when read. */ }
    return resolved;
  };
  return normalize(open) === normalize(closed);
}

function argumentFailure(failure, argv) {
  const detail = argv.includes('--verbose') ? `${failure.error}: ${JSON.stringify(failure.input)}` : failure.error;
  console.log(errorLine('ARGS', 'args', 0, detail));
  console.log(`PENDING_ANSWERS_CHECK ${UNKNOWN_SUMMARY} errors=1 exit=2`);
  console.log('PENDING_OPEN_SUMMARY open=unknown');
  return 2;
}

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) return argumentFailure(parsed, argv);
  const { opts } = parsed;
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  // A repeated file option uses its last value, but every earlier value must also be readable.
  for (const file of opts.replacedFiles) {
    if (!Buffer.isBuffer(readInput(file))) return argumentFailure({ error: 'unreadable file', input: file }, argv);
  }
  const out = [];
  if (sameInput(opts.open, opts.closed)) {
    const exit = report({ errors: [{ code: 'SAME_INPUT', file: 'args', line: 0, detail: 'open and closed inputs refer to the same file' }] }, out, opts.verbose);
    console.log(out.join('\n'));
    return exit;
  }
  const result = analyze(readInput(opts.open), readInput(opts.closed), { today: opts.today, staleDays: opts.staleDays });
  const exit = report(result, out, opts.verbose);
  console.log(out.join('\n'));
  return exit;
}

function isMain(entry, modulePath) {
  if (!entry) return false;
  const entryPath = path.resolve(entry);
  if (entryPath === modulePath) return true;
  try {
    // The loader may resolve junctions or symlinks before setting import.meta.url.
    return fs.realpathSync.native(entryPath) === fs.realpathSync.native(modulePath);
  } catch {
    return false;
  }
}

if (isMain(process.argv[1], fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.log(errorLine('EXCEPTION', 'none', 0, process.argv.includes('--verbose') ? (error?.stack ?? error) : 'unexpected exception'));
    console.log(`PENDING_ANSWERS_CHECK ${UNKNOWN_SUMMARY} errors=1 exit=2`);
    console.log('PENDING_OPEN_SUMMARY open=unknown');
    process.exitCode = 2;
  }
}
