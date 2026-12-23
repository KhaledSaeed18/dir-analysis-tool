import { describe, expect, it } from 'vitest';
import { formatBytes, parseSize } from '../../src/format/bytes.ts';
import { createStyle, stripAnsi, supportsColor } from '../../src/format/style.ts';
import {
    bar,
    escapeControl,
    escapeControlInLines,
    escapeControlKeepingWhitespace,
    fitPath,
    formatPercent,
    plural,
    stringifyJson,
    truncateMiddle,
    visibleWidth,
} from '../../src/format/text.ts';

describe('escapeControl', () => {
    it('leaves ordinary names untouched, including Unicode and backslashes', () => {
        for (const name of ['src/app.ts', 'C:\\Users\\me', 'ملف/文件 é.txt', 'emoji 😀.png']) {
            expect(escapeControl(name)).toBe(name);
        }
    });

    it('makes every kind of control character visible', () => {
        expect(escapeControl('a\u001b[31mb')).toBe('a\\x1b[31mb');
        expect(escapeControl('a\nb\rc\td')).toBe('a\\nb\\rc\\td');
        expect(escapeControl('\u0000\u0007\u007f')).toBe('\\x00\\x07\\x7f');
        expect(escapeControl('c1\u009b31m')).toBe('c1\\x9b31m');
        expect(escapeControl('line\u2028sep')).toBe('line\\u2028sep');
        expect(escapeControl('rtl\u202egpj.exe')).toBe('rtl\\u202egpj.exe');
        expect(escapeControl('iso\u2066late')).toBe('iso\\u2066late');
    });

    it('can keep the whitespace a quoted CSV cell carries', () => {
        expect(escapeControlKeepingWhitespace('a\tb\r\nc\u001bd')).toBe('a\tb\r\nc\\x1bd');
    });

    it('can keep the line breaks of a multi-line message', () => {
        expect(escapeControlInLines('one\u001b\n  - two\r')).toBe('one\\x1b\n  - two\\r');
    });

    it('escapes before truncating, so a name fits and no raw character survives', () => {
        const fitted = fitPath(`${'a'.repeat(30)}\u001b${'b'.repeat(30)}`, 20);
        expect(fitted).toHaveLength(20);
        expect(fitted).not.toContain('\u001b');
    });

    it('writes terminal-sensitive JSON as escapes that parse back exactly', () => {
        const value = { path: 'a\u001b\u007f\u009b\u2028\u202eb é', n: 1 };
        const text = stringifyJson(value, 2);
        expect(text).toContain('\\u009b');
        expect(text).toContain('\\u202e');
        expect(escapeControlInLines(text)).toBe(text);
        expect(JSON.parse(text)).toEqual(value);
    });
});
import {
    formatAge,
    formatElapsed,
    parseDuration,
    parsePointInTime,
} from '../../src/format/time.ts';

describe('formatBytes', () => {
    it.each([
        [0, 'iec', '0 B'],
        [1023, 'iec', '1023 B'],
        [1024, 'iec', '1 KiB'],
        [1536, 'iec', '1.5 KiB'],
        [10 * 1024 * 1024, 'iec', '10 MiB'],
        [123.4 * 1024 ** 3, 'iec', '123 GiB'],
        [1000, 'si', '1 kB'],
        [1_234_567, 'si', '1.23 MB'],
        [-2048, 'iec', '-2 KiB'],
    ] as const)('formats %d (%s) as %s', (value, units, expected) => {
        expect(formatBytes(value, units)).toBe(expected);
    });

    it('promotes values that round up to the next unit', () => {
        expect(formatBytes(1024 * 1024 - 1)).toBe('1 MiB');
    });

    it('passes through non-finite values', () => {
        expect(formatBytes(Number.NaN)).toBe('NaN');
    });
});

describe('parseSize', () => {
    it.each([
        ['512', 512],
        ['10k', 10 * 1024],
        ['1.5M', 1.5 * 1024 ** 2],
        ['2GiB', 2 * 1024 ** 3],
        ['10kB', 10_000],
        ['500MB', 500_000_000],
        ['1 gb', 1_000_000_000],
        ['.5k', 512],
        ['7b', 7],
    ])('parses %s', (input, expected) => {
        expect(parseSize(input)).toBe(expected);
    });

    it('accepts non-negative numbers', () => {
        expect(parseSize(42.9)).toBe(42);
    });

    it.each(['', 'abc', '10 parsecs', '-5', '1e3', '5constructor'])('rejects %j', (input) => {
        expect(() => parseSize(input)).toThrow(RangeError);
    });

    it('rejects prototype-property unit names as unknown units', () => {
        expect(() => parseSize('5constructor')).toThrow(/Use bytes or a unit/);
    });

    it('rejects negative numbers', () => {
        expect(() => parseSize(-1)).toThrow(RangeError);
    });
});

describe('time', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0).getTime();

    it('parses durations', () => {
        expect(parseDuration('90d')).toBe(90 * 86_400_000);
        expect(parseDuration('2w')).toBe(14 * 86_400_000);
        expect(parseDuration('30min')).toBe(30 * 60_000);
        expect(parseDuration('5m')).toBe(5 * 60_000);
        expect(parseDuration('1y')).toBeGreaterThan(365 * 86_400_000);
        expect(() => parseDuration('soon')).toThrow(RangeError);
    });

    it('resolves ages relative to now', () => {
        expect(parsePointInTime('1d', { now })).toBe(now - 86_400_000);
    });

    it('resolves dates in local time, optionally at the end of the day', () => {
        expect(parsePointInTime('2024-01-31', { now })).toBe(new Date(2024, 0, 31).getTime());
        expect(parsePointInTime('2024-01-31', { now, endOfDay: true })).toBe(
            new Date(2024, 0, 31, 23, 59, 59, 999).getTime()
        );
    });

    it('accepts ISO timestamps and rejects impossible dates', () => {
        expect(parsePointInTime('2024-01-31T10:00:00Z')).toBe(Date.parse('2024-01-31T10:00:00Z'));
        expect(() => parsePointInTime('2024-02-31')).toThrow(RangeError);
        expect(() => parsePointInTime('yesterday-ish')).toThrow(RangeError);
    });

    it('accepts only ages with a unit, YYYY-MM-DD, and ISO 8601 timestamps (#17)', () => {
        expect(parsePointInTime('2024-01-05T10:00:00+02:00')).toBe(
            Date.parse('2024-01-05T08:00:00Z')
        );
        expect(parsePointInTime('2024-01-05T10:00')).toBe(new Date(2024, 0, 5, 10).getTime());
        expect(parsePointInTime('2024-01-05t10:00:00.5z')).toBe(
            Date.parse('2024-01-05T10:00:00.500Z')
        );
        // Date.parse read these as dates in 2000 and 2001, or accepted free text.
        for (const input of ['0', '1', '5', '12', '99', '30', '1.5', '2024', 'March 7']) {
            expect(() => parsePointInTime(input, { now })).toThrow(RangeError);
        }
        expect(() => parsePointInTime('Dec 25, 2024')).toThrow(RangeError);
        expect(() => parsePointInTime('2024-01-05T10:00:00+0200')).toThrow(RangeError);
        expect(() => parsePointInTime('2024-01-05T24:00')).toThrow(/Invalid timestamp/);
        expect(() => parsePointInTime('2024-02-30T10:00Z')).toThrow(/Invalid timestamp/);
        // Years below 100 are themselves, not 19xx.
        expect(new Date(parsePointInTime('0050-03-01')).getFullYear()).toBe(50);
        expect(parsePointInTime('0050-03-01T00:00Z')).toBe(Date.parse('0050-03-01T00:00Z'));
        expect(() => parsePointInTime('2023-02-29')).toThrow(/Invalid date/);
        expect(parsePointInTime('2024-02-29', { endOfDay: true })).toBe(
            new Date(2024, 1, 29, 23, 59, 59, 999).getTime()
        );
    });

    it('explains how to fix a rejected value', () => {
        expect(() => parsePointInTime('12')).toThrow(/add one, for example 12mo/i);
        expect(() => parsePointInTime('2024')).toThrow(/for example 2024-01-01/);
        // An unpadded date used to lose the whole-day rule instead of being rejected.
        expect(() => parsePointInTime('2024-1-5', { endOfDay: true })).toThrow(
            /YYYY-MM-DD, for example 2024-01-05/
        );
        expect(() => parsePointInTime('2024-01-05 10:00')).toThrow(/for example 2024-01-05T10:00/);
        expect(() => parsePointInTime('whenever')).toThrow(/Invalid date or age "whenever"/);
    });

    it('formats elapsed time and ages', () => {
        expect(formatElapsed(840)).toBe('840ms');
        expect(formatElapsed(3200)).toBe('3.2s');
        expect(formatElapsed(125_000)).toBe('2m 05s');
        expect(formatAge(now - 3 * 86_400_000, now)).toBe('3d');
        expect(formatAge(now - 400 * 86_400_000, now)).toBe('1y');
        expect(formatAge(now, now)).toBe('now');
    });
});

describe('style', () => {
    it('detects color support from the environment and the stream', () => {
        expect(supportsColor({ isTTY: true }, {})).toBe(true);
        expect(supportsColor({ isTTY: false }, {})).toBe(false);
        expect(supportsColor({ isTTY: true }, { NO_COLOR: '1' })).toBe(false);
        expect(supportsColor({ isTTY: true }, { TERM: 'dumb' })).toBe(false);
        expect(supportsColor({ isTTY: false }, { FORCE_COLOR: '1' })).toBe(true);
        expect(supportsColor({ isTTY: true }, { FORCE_COLOR: '0' })).toBe(false);
    });

    it('styles only when enabled', () => {
        expect(createStyle(false).red('x')).toBe('x');
        const styled = createStyle(true).red('x');
        expect(styled).not.toBe('x');
        expect(stripAnsi(styled)).toBe('x');
        expect(visibleWidth(createStyle(true).bold('abc'))).toBe(3);
    });
});

describe('text', () => {
    it('truncates in the middle, keeping the end', () => {
        expect(truncateMiddle('short', 10)).toBe('short');
        const result = truncateMiddle('src/very/long/path/to/some/file.ts', 20);
        expect(result).toHaveLength(20);
        expect(result).toContain('…');
        expect(result.endsWith('file.ts')).toBe(true);
    });

    it('draws bars of a fixed width', () => {
        expect(bar(0, 8)).toBe(' '.repeat(8));
        expect(bar(1, 8)).toBe('█'.repeat(8));
        expect(bar(0.5, 8)).toBe(`${'█'.repeat(4)}    `);
        expect(bar(Number.NaN, 4)).toHaveLength(4);
    });

    it('formats percentages and plurals', () => {
        expect(formatPercent(1, 1000)).toBe('<1%');
        expect(formatPercent(0, 0)).toBe('0%');
        expect(formatPercent(1, 4)).toBe('25%');
        expect(plural(1, 'file')).toBe('1 file');
        expect(plural(1200, 'file')).toBe('1,200 files');
        expect(plural(2, 'entry', 'entries')).toBe('2 entries');
    });
});
