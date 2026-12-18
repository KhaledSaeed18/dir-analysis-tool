import { escapeControlKeepingWhitespace } from '../format/text.ts';
import {
    CATEGORIES,
    type AnalysisResult,
    type BaselineComparison,
    type ComparisonResult,
    type StatDelta,
} from '../types.ts';

/**
 * Quotes a CSV cell when needed (RFC 4180) and neutralizes spreadsheet
 * formula injection: text starting with `=`, `+`, `-`, `@`, tab, or carriage
 * return is prefixed with an apostrophe so it is never evaluated. Other control
 * characters are escaped because CSV is often printed; JSON keeps exact names.
 */
export function csvCell(value: string | number | null | undefined): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value);
    let text = escapeControlKeepingWhitespace(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csv(header: string[], rows: Array<Array<string | number | null>>): string {
    // CRLF line endings and a UTF-8 byte order mark keep Excel happy with non-ASCII paths.
    return `﻿${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/**
 * Flattens an analysis into one table. The `section` column tells rows apart:
 * summary, type, extension, largest-directory, largest-file, large-file,
 * duplicate, empty-file, empty-directory, stale-file, and error.
 */
export function renderAnalysisCsv(result: AnalysisResult): string {
    const rows: Array<Array<string | number | null>> = [];
    const s = result.summary;
    rows.push(['summary', result.root, s.bytes, s.files, null, null]);
    for (const c of CATEGORIES) {
        rows.push(['type', c, result.types[c].bytes, result.types[c].files, null, null]);
    }
    for (const e of result.extensions) {
        rows.push(['extension', e.extension, e.bytes, e.files, null, null]);
    }
    for (const d of result.largestDirectories) {
        rows.push(['largest-directory', d.path, d.bytes, d.files, null, null]);
    }
    for (const f of result.largestFiles) {
        rows.push(['largest-file', f.path, f.bytes, 1, f.modified, null]);
    }
    for (const f of result.largeFiles?.items ?? []) {
        rows.push(['large-file', f.path, f.bytes, 1, f.modified, null]);
    }
    result.duplicates?.items.forEach((group, i) => {
        for (const path of group.files) {
            rows.push(['duplicate', path, group.bytes, 1, null, `${i + 1}:${group.hash}`]);
        }
    });
    for (const f of result.emptyFiles?.items ?? []) {
        rows.push(['empty-file', f.path, 0, 1, f.modified, null]);
    }
    for (const d of result.emptyDirectories?.items ?? []) {
        rows.push(['empty-directory', d, 0, 0, null, null]);
    }
    for (const f of result.staleFiles?.items ?? []) {
        rows.push(['stale-file', f.path, f.bytes, 1, f.modified, null]);
    }
    for (const e of result.errors) rows.push(['error', e.path, null, null, null, e.code]);
    return csv(['section', 'item', 'bytes', 'files', 'modified', 'group'], rows);
}

/** Flattens a comparison: one row per added, removed, or changed file. */
export function renderComparisonCsv(result: ComparisonResult): string {
    const rows: Array<Array<string | number | null>> = [];
    for (const f of result.added.items) rows.push(['added', f.path, null, f.bytes, f.bytes]);
    for (const f of result.removed.items) rows.push(['removed', f.path, f.bytes, null, -f.bytes]);
    for (const c of result.changed.items) {
        rows.push(['changed', c.path, c.leftBytes, c.rightBytes, c.delta]);
    }
    return csv(['change', 'path', 'left_bytes', 'right_bytes', 'delta'], rows);
}

/**
 * Flattens a comparison of baselines: one `summary` row, one `type` row per
 * category, one `extension` row per changed extension, and one `settings-changed`
 * row per scan setting that differs.
 */
export function renderBaselineComparisonCsv(result: BaselineComparison): string {
    const row = (section: string, item: string, d: StatDelta): Array<string | number | null> => [
        section,
        item,
        d.leftBytes,
        d.rightBytes,
        d.delta,
        d.leftFiles,
        d.rightFiles,
        d.filesDelta,
    ];
    const left = result.left.summary;
    const right = result.right.summary;
    const rows = [
        row('summary', result.right.name, {
            leftBytes: left.bytes,
            rightBytes: right.bytes,
            delta: result.delta.bytes,
            leftFiles: left.files,
            rightFiles: right.files,
            filesDelta: result.delta.files,
        }),
        ...CATEGORIES.map((c) => row('type', c, result.types[c])),
        ...result.extensions.map((e) => row('extension', e.extension, e)),
        ...result.settingsChanged.map((name) => [
            'settings-changed',
            name,
            ...Array.from({ length: 6 }, () => null),
        ]),
    ];
    return csv(
        [
            'section',
            'item',
            'left_bytes',
            'right_bytes',
            'delta',
            'left_files',
            'right_files',
            'files_delta',
        ],
        rows
    );
}
