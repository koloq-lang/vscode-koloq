// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * A TOML reader that keeps positions: every key and every value
 * carries its offsets in the text, so that the manifest's checks can underline what they
 * refuse. It reads what `koloq.toml` uses — tables, inline tables, arrays, strings,
 * integers, floats, booleans, dates — and goes on after an error, skipping to the next
 * line, so a file being typed still gets its other checks.
 */

/** Offsets `[start, end)` in the text. */
export type Span = [number, number];

export type TomlValue =
  | { kind: 'string'; value: string; span: Span }
  | { kind: 'integer'; value: number; span: Span }
  | { kind: 'float'; value: number; span: Span }
  | { kind: 'boolean'; value: boolean; span: Span }
  | { kind: 'datetime'; value: string; span: Span }
  | { kind: 'array'; items: TomlValue[]; span: Span }
  | TomlTable;

export interface TomlTable {
  kind: 'table';
  entries: Map<string, TomlEntry>;
  /** The header (`[a.b]`) or the inline table (`{ … }`); the key path for a dotted key. */
  span: Span;
  /** Defined by an inline table: closed, nothing can be added to it later. */
  inline: boolean;
}

export interface TomlEntry {
  key: string;
  /** Where the key is written: the last part of a dotted key, or of a header. */
  keySpan: Span;
  value: TomlValue;
}

export interface TomlError {
  message: string;
  span: Span;
}

export interface TomlDocument {
  root: TomlTable;
  errors: TomlError[];
}

class ParseError extends Error {
  constructor(message: string, readonly span: Span) {
    super(message);
  }
}

function newTable(span: Span, inline = false): TomlTable {
  return { kind: 'table', entries: new Map(), span, inline };
}

const BARE_KEY = /[A-Za-z0-9_-]/;

/** Reads `text`; never throws. */
export function parseToml(text: string): TomlDocument {
  return new Reader(text).read();
}

class Reader {
  private pos = 0;
  private readonly errors: TomlError[] = [];
  private readonly root = newTable([0, 0]);
  private current: TomlTable = this.root;
  /** Tables made by a header, which a second header may not define again. */
  private readonly headed = new Set<TomlTable>();

  constructor(private readonly text: string) {}

  read(): TomlDocument {
    while (this.pos < this.text.length) {
      try {
        this.skipBlank();
        if (this.pos >= this.text.length) {
          break;
        }
        const c = this.text[this.pos];
        if (c === '\n' || c === '\r') {
          this.pos++;
          continue;
        }
        if (c === '#') {
          this.skipComment();
          continue;
        }
        if (c === '[') {
          this.header();
        } else {
          this.keyValue(this.current);
        }
        this.endOfLine();
      } catch (e) {
        if (!(e instanceof ParseError)) {
          throw e;
        }
        this.errors.push({ message: e.message, span: e.span });
        this.skipLine();
      }
    }
    return { root: this.root, errors: this.errors };
  }

  // --- lines -------------------------------------------------------------

  private skipBlank(): void {
    while (this.pos < this.text.length && (this.text[this.pos] === ' ' || this.text[this.pos] === '\t')) {
      this.pos++;
    }
  }

  /** Blanks, comments and line breaks (inside arrays). */
  private skipBlankLines(): void {
    for (;;) {
      this.skipBlank();
      const c = this.text[this.pos];
      if (c === '#') {
        this.skipComment();
      } else if (c === '\n' || c === '\r') {
        this.pos++;
      } else {
        return;
      }
    }
  }

  private skipComment(): void {
    while (this.pos < this.text.length && this.text[this.pos] !== '\n') {
      this.pos++;
    }
  }

  private skipLine(): void {
    while (this.pos < this.text.length && this.text[this.pos] !== '\n') {
      this.pos++;
    }
    if (this.pos < this.text.length) {
      this.pos++;
    }
  }

  private endOfLine(): void {
    this.skipBlank();
    const c = this.text[this.pos];
    if (c === '#') {
      this.skipComment();
    } else if (c !== undefined && c !== '\n' && c !== '\r') {
      throw new ParseError('expected the end of the line', [this.pos, this.lineEnd()]);
    }
  }

  private lineEnd(): number {
    const n = this.text.indexOf('\n', this.pos);
    return n < 0 ? this.text.length : n;
  }

  // --- headers and keys ------------------------------------------------------

  private header(): void {
    const start = this.pos;
    const isArray = this.text.startsWith('[[', this.pos);
    this.pos += isArray ? 2 : 1;
    const keys = this.keyPath();
    this.skipBlank();
    const close = isArray ? ']]' : ']';
    if (!this.text.startsWith(close, this.pos)) {
      throw new ParseError(`expected '${close}'`, [start, this.lineEnd()]);
    }
    this.pos += close.length;
    const span: Span = [start, this.pos];
    let table = this.root;
    keys.forEach(([key, keySpan], i) => {
      const last = i === keys.length - 1;
      const existing = table.entries.get(key);
      if (last && isArray) {
        const element = newTable(span);
        if (!existing) {
          table.entries.set(key, { key, keySpan, value: { kind: 'array', items: [element], span } });
        } else if (existing.value.kind === 'array') {
          existing.value.items.push(element);
        } else {
          throw new ParseError(`'${key}' is already defined`, keySpan);
        }
        table = element;
        return;
      }
      if (!existing) {
        const next = newTable(last ? span : keySpan);
        table.entries.set(key, { key, keySpan, value: next });
        table = next;
      } else if (existing.value.kind === 'table' && !existing.value.inline) {
        table = existing.value;
        if (last) {
          if (this.headed.has(table)) {
            throw new ParseError(`[${keys.map(k => k[0]).join('.')}] is defined twice`, span);
          }
          table.span = span;
        }
      } else if (existing.value.kind === 'array' && existing.value.items.length > 0
                 && existing.value.items[existing.value.items.length - 1].kind === 'table') {
        table = existing.value.items[existing.value.items.length - 1] as TomlTable;
      } else {
        throw new ParseError(`'${key}' is already defined`, keySpan);
      }
    });
    this.headed.add(table);
    this.current = table;
  }

  private keyPath(): [string, Span][] {
    const keys: [string, Span][] = [];
    for (;;) {
      this.skipBlank();
      keys.push(this.key());
      this.skipBlank();
      if (this.text[this.pos] !== '.') {
        return keys;
      }
      this.pos++;
    }
  }

  private key(): [string, Span] {
    const start = this.pos;
    const c = this.text[this.pos];
    if (c === '"' || c === "'") {
      const s = this.string();
      if (s.kind !== 'string') {
        throw new ParseError('expected a key', [start, this.pos]);
      }
      return [s.value, [start, this.pos]];
    }
    while (this.pos < this.text.length && BARE_KEY.test(this.text[this.pos])) {
      this.pos++;
    }
    if (this.pos === start) {
      throw new ParseError('expected a key', [start, Math.max(start + 1, this.lineEnd())]);
    }
    return [this.text.slice(start, this.pos), [start, this.pos]];
  }

  private keyValue(table: TomlTable): void {
    const keys = this.keyPath();
    this.skipBlank();
    if (this.text[this.pos] !== '=') {
      const [, span] = keys[keys.length - 1];
      throw new ParseError(`expected '=' after the key '${keys.map(k => k[0]).join('.')}'`, span);
    }
    this.pos++;
    this.skipBlank();
    const value = this.value();
    let target = table;
    keys.slice(0, -1).forEach(([key, keySpan]) => {
      const existing = target.entries.get(key);
      if (!existing) {
        const next = newTable(keySpan);
        target.entries.set(key, { key, keySpan, value: next });
        target = next;
      } else if (existing.value.kind === 'table' && !existing.value.inline) {
        target = existing.value;
      } else {
        throw new ParseError(`'${key}' is already defined`, keySpan);
      }
    });
    const [key, keySpan] = keys[keys.length - 1];
    if (target.entries.has(key)) {
      throw new ParseError(`'${key}' is already defined`, keySpan);
    }
    target.entries.set(key, { key, keySpan, value });
  }

  // --- values --------------------------------------------------------------

  private value(): TomlValue {
    const start = this.pos;
    const c = this.text[this.pos];
    if (c === '"' || c === "'") {
      return this.string();
    }
    if (c === '[') {
      return this.array();
    }
    if (c === '{') {
      return this.inlineTable();
    }
    const m = /^[^\s,\]}#]+/.exec(this.text.slice(this.pos, this.lineEnd()));
    if (!m) {
      throw new ParseError('expected a value', [start, Math.max(start + 1, this.lineEnd())]);
    }
    let word = m[0];
    // A date and a time may be separated by a space: `1979-05-27 07:32:00`.
    const rest = /^ \d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?/.exec(this.text.slice(this.pos + word.length));
    if (/^\d{4}-\d{2}-\d{2}$/.test(word) && rest) {
      word += rest[0];
    }
    this.pos += word.length;
    const span: Span = [start, this.pos];
    if (word === 'true' || word === 'false') {
      return { kind: 'boolean', value: word === 'true', span };
    }
    if (/^\d{4}-\d{2}-\d{2}|^\d{2}:\d{2}/.test(word)) {
      return { kind: 'datetime', value: word, span };
    }
    const plain = word.replace(/_/g, '');
    if (/^[+-]?(0x[0-9a-fA-F]+|0o[0-7]+|0b[01]+|\d+)$/.test(plain)) {
      const negative = plain.startsWith('-');
      const digits = plain.replace(/^[+-]/, '');
      const n = digits.startsWith('0o') ? parseInt(digits.slice(2), 8)
        : digits.startsWith('0b') ? parseInt(digits.slice(2), 2) : Number(digits);
      return { kind: 'integer', value: negative ? -n : n, span };
    }
    if (/^[+-]?(\d+(\.\d+)?([eE][+-]?\d+)?|inf|nan)$/.test(plain)) {
      return { kind: 'float', value: Number(plain.replace('inf', 'Infinity')), span };
    }
    throw new ParseError(`'${word}' is not a value (a string needs quotes)`, span);
  }

  private string(): TomlValue {
    const start = this.pos;
    const quote = this.text[this.pos];
    const triple = this.text.startsWith(quote.repeat(3), this.pos);
    const delimiter = triple ? quote.repeat(3) : quote;
    this.pos += delimiter.length;
    if (triple && this.text[this.pos] === '\n') {
      this.pos++;
    } else if (triple && this.text.startsWith('\r\n', this.pos)) {
      this.pos += 2;
    }
    let out = '';
    for (;;) {
      if (this.pos >= this.text.length || (!triple && (this.text[this.pos] === '\n' || this.text[this.pos] === '\r'))) {
        throw new ParseError('this string is not closed', [start, this.pos]);
      }
      if (this.text.startsWith(delimiter, this.pos)) {
        this.pos += delimiter.length;
        return { kind: 'string', value: out, span: [start, this.pos] };
      }
      const c = this.text[this.pos];
      if (c === '\\' && quote === '"') {
        out += this.escape(start);
      } else {
        out += c;
        this.pos++;
      }
    }
  }

  private escape(start: number): string {
    const c = this.text[this.pos + 1];
    const simple: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\', e: '\x1b' };
    if (c in simple) {
      this.pos += 2;
      return simple[c];
    }
    if (c === 'u' || c === 'U') {
      const n = c === 'u' ? 4 : 8;
      const hex = this.text.slice(this.pos + 2, this.pos + 2 + n);
      if (!new RegExp(`^[0-9a-fA-F]{${n}}$`).test(hex)) {
        throw new ParseError(`\\${c} needs ${n} hexadecimal digits`, [this.pos, this.pos + 2 + n]);
      }
      this.pos += 2 + n;
      return String.fromCodePoint(parseInt(hex, 16));
    }
    if (c === '\n' || c === '\r' || c === ' ' || c === '\t') {
      // A line ending backslash (multi-line strings): the blanks that follow are dropped.
      this.pos++;
      while (this.pos < this.text.length && /\s/.test(this.text[this.pos])) {
        this.pos++;
      }
      return '';
    }
    throw new ParseError(`unknown escape \\${c ?? ''}`, [this.pos, this.pos + 2]);
  }

  private array(): TomlValue {
    const start = this.pos;
    this.pos++;
    const items: TomlValue[] = [];
    for (;;) {
      this.skipBlankLines();
      if (this.text[this.pos] === ']') {
        this.pos++;
        return { kind: 'array', items, span: [start, this.pos] };
      }
      if (this.pos >= this.text.length) {
        throw new ParseError('this array is not closed', [start, start + 1]);
      }
      items.push(this.value());
      this.skipBlankLines();
      if (this.text[this.pos] === ',') {
        this.pos++;
      } else if (this.text[this.pos] !== ']') {
        throw new ParseError("expected ',' or ']'", [this.pos, Math.max(this.pos + 1, this.lineEnd())]);
      }
    }
  }

  private inlineTable(): TomlValue {
    const start = this.pos;
    this.pos++;
    const table = newTable([start, start], true);
    // Built open, so that dotted keys can extend it, then closed.
    table.inline = false;
    this.skipBlank();
    if (this.text[this.pos] === '}') {
      this.pos++;
    } else {
      for (;;) {
        this.skipBlank();
        this.keyValue(table);
        this.skipBlank();
        const c = this.text[this.pos];
        if (c === ',') {
          this.pos++;
        } else if (c === '}') {
          this.pos++;
          break;
        } else {
          throw new ParseError("expected ',' or '}'", [this.pos, Math.max(this.pos + 1, this.lineEnd())]);
        }
      }
    }
    table.inline = true;
    table.span = [start, this.pos];
    return table;
  }
}
