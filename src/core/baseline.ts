import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { DatError, errorMessage } from '../errors.ts';
import { isRepresentable, parsePointInTime } from '../format/time.ts';
import { TOOL } from '../version.ts';
import {
    CATEGORIES,
    type AnalysisResult,
    type AnalysisSettings,
    type Baseline,
    type BaselineComparison,
    type BaselineSide,
    type Category,
    type ExtensionDelta,
    type ExtensionStat,
    type SizeStat,
    type StatDelta,
    type Summary,
} from '../types.ts';
import { emptyTypeStats } from './classify.ts';
import type { ScanSettings } from './options.ts';
import { comparePaths } from './paths.ts';

/** Version of the saved baseline format, independent of the report's `schemaVersion`. */
export const BASELINE_VERSION = 1;

/** No real baseline comes close; a larger file is something else passed by mistake. */
const MAX_BASELINE_BYTES = 64 * 1024 * 1024;

const SETTINGS: ReadonlyArray<keyof AnalysisSettings> = [
    'exclude',
    'defaultExcludes',
    'gitignore',
    'maxDepth',
    'followSymlinks',
    'countHardlinks',
    'minSize',
    'maxSize',
    'modifiedAfter',
    'modifiedBefore',
];

/**
 * The totals of an analysis, to save and compare with later. Leaves out every
 * path: only the scanned folder's own name is kept.
 *
 * @example
 * ```ts
 * import { analyze, createBaseline } from 'dir-analysis-tool';
 *
 * await writeFile('base.json', JSON.stringify(createBaseline(await analyze('dist'))));
 * ```
 */
export function createBaseline(result: AnalysisResult): Baseline {
    if (result.compact?.omitted.extensions) {
        throw new DatError(
            'A baseline needs every extension, and this result is compact. Create it from the full one.'
        );
    }
    return {
        baselineVersion: BASELINE_VERSION,
        tool: { ...result.tool },
        createdAt: result.startedAt,
        // A file system root has no name of its own.
        name: basename(result.root) || result.root,
        settings: { ...result.settings, exclude: [...result.settings.exclude] },
        summary: { ...result.summary },
        types: byCategory((c) => ({ ...result.types[c] })),
        extensions: result.extensions.map((e) => ({ ...e })),
    };
}

/** Reads a saved baseline. Throws a `DatError` that says what is wrong with the file. */
export async function loadBaseline(file: string): Promise<Baseline> {
    let text: string;
    try {
        const { size } = await stat(file);
        if (size > MAX_BASELINE_BYTES) throw new DatError('it is too large');
        text = await readFile(file, 'utf8');
    } catch (error) {
        throw new DatError(`Cannot read the baseline ${file}: ${errorMessage(error)}`, {
            cause: error,
        });
    }
    let data: unknown;
    try {
        data = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
        throw notABaseline(file, 'it is not JSON');
    }
    try {
        return parseBaseline(data);
    } catch (error) {
        throw notABaseline(file, errorMessage(error));
    }
}

function notABaseline(file: string, problem: string): DatError {
    return new DatError(`${file} is not a usable baseline: ${problem}.`, {
        hint: 'Save one with dat <directory> --save-baseline <file>.',
    });
}

/**
 * Checks parsed JSON and returns it as a baseline, without fields this version
 * doesn't know. A missing file type counts as empty. Throws a `DatError` for
 * anything else out of place, including breakdowns that don't add up to the totals.
 */
export function parseBaseline(data: unknown): Baseline {
    const root = record(data, 'the document');
    const version = root['baselineVersion'];
    if (version === undefined) {
        throw new DatError(
            'schemaVersion' in root || 'explainVersion' in root
                ? 'it is a dat report'
                : 'it has no baselineVersion'
        );
    }
    if (typeof version === 'number' && version > BASELINE_VERSION) {
        throw new DatError(
            `it has version ${version}, and this dat reads version ${BASELINE_VERSION}; update dat`
        );
    }
    if (version !== BASELINE_VERSION) throw new DatError('its baselineVersion is invalid');

    const tool = record(root['tool'], 'tool');
    const summary = parseSummary(record(root['summary'], 'summary'));
    const types = parseTypes(record(root['types'], 'types'));
    const extensions = parseExtensions(root['extensions']);
    checkTotals('types', Object.values(types), summary);
    checkTotals('extensions', extensions, summary);
    return {
        baselineVersion: BASELINE_VERSION,
        tool: {
            name: string(tool['name'], 'tool.name'),
            version: string(tool['version'], 'tool.version'),
        },
        createdAt: date(root['createdAt'], 'createdAt'),
        name: string(root['name'], 'name'),
        settings: parseSettings(record(root['settings'], 'settings')),
        summary,
        types,
        extensions,
    };
}

/**
 * The options that scan a folder as the baseline was scanned, for `analyze`.
 * Date filters are the points in time the baseline recorded, not new ages.
 */
export function baselineScanSettings(baseline: Pick<Baseline, 'settings'>): ScanSettings {
    const s = baseline.settings;
    return {
        exclude: s.exclude,
        defaultExcludes: s.defaultExcludes,
        gitignore: s.gitignore,
        maxDepth: s.maxDepth,
        followSymlinks: s.followSymlinks,
        countHardlinks: s.countHardlinks,
        minSize: s.minSize ?? undefined,
        maxSize: s.maxSize ?? undefined,
        modifiedAfter: s.modifiedAfter ?? undefined,
        modifiedBefore: s.modifiedBefore ?? undefined,
    };
}

/**
 * Compares the totals of two baselines. To compare a folder with a saved one,
 * analyze it with {@link baselineScanSettings} and pass it through
 * {@link createBaseline}. Every difference is a net one: a baseline holds no
 * list of files, so use `compare` on two directories to see which changed.
 *
 * @example
 * ```ts
 * const before = await loadBaseline('base.json');
 * const now = createBaseline(await analyze('dist', baselineScanSettings(before)));
 * console.log(compareBaselines(before, now).delta.bytes);
 * ```
 */
export function compareBaselines(left: Baseline, right: Baseline): BaselineComparison {
    const l = left.summary;
    const r = right.summary;
    return {
        schemaVersion: 3,
        tool: TOOL,
        mode: 'summary',
        left: side(left),
        right: side(right),
        settingsChanged: SETTINGS.filter(
            (key) => JSON.stringify(left.settings[key]) !== JSON.stringify(right.settings[key])
        ),
        delta: {
            bytes: r.bytes - l.bytes,
            diskBytes: r.diskBytes - l.diskBytes,
            files: r.files - l.files,
            directories: r.directories - l.directories,
        },
        types: byCategory((c) => statDelta(left.types[c], right.types[c])),
        extensions: extensionDeltas(left.extensions, right.extensions),
    };
}

function side(baseline: Baseline): BaselineSide {
    const { tool, createdAt, name, settings, summary } = baseline;
    return { tool, createdAt, name, settings, summary };
}

function statDelta(left: SizeStat | undefined, right: SizeStat | undefined): StatDelta {
    const l = left ?? { files: 0, bytes: 0 };
    const r = right ?? { files: 0, bytes: 0 };
    return {
        leftFiles: l.files,
        rightFiles: r.files,
        filesDelta: r.files - l.files,
        leftBytes: l.bytes,
        rightBytes: r.bytes,
        delta: r.bytes - l.bytes,
    };
}

function extensionDeltas(
    left: readonly ExtensionStat[],
    right: readonly ExtensionStat[]
): ExtensionDelta[] {
    const before = new Map(left.map((e) => [e.extension, e]));
    const after = new Map(right.map((e) => [e.extension, e]));
    return [...new Set([...before.keys(), ...after.keys()])]
        .map((extension) => ({
            extension,
            ...statDelta(before.get(extension), after.get(extension)),
        }))
        .filter((e) => e.delta !== 0 || e.filesDelta !== 0)
        .sort(
            (a, b) =>
                Math.abs(b.delta) - Math.abs(a.delta) ||
                Math.abs(b.filesDelta) - Math.abs(a.filesDelta) ||
                comparePaths(a.extension, b.extension)
        );
}

function byCategory<T>(value: (category: Category) => T): Record<Category, T> {
    return {
        code: value('code'),
        documents: value('documents'),
        images: value('images'),
        videos: value('videos'),
        audio: value('audio'),
        archives: value('archives'),
        fonts: value('fonts'),
        data: value('data'),
        other: value('other'),
    };
}

// ---------------------------------------------------------------------------
// Validation. Messages continue "<file> is not a usable baseline: …".
// ---------------------------------------------------------------------------

function invalid(field: string, expected: string): DatError {
    return new DatError(`${field} should be ${expected}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, field: string): Record<string, unknown> {
    if (!isRecord(value)) throw invalid(field, 'an object');
    return value;
}

function string(value: unknown, field: string): string {
    if (typeof value !== 'string') throw invalid(field, 'text');
    return value;
}

function boolean(value: unknown, field: string): boolean {
    if (typeof value !== 'boolean') throw invalid(field, 'true or false');
    return value;
}

function count(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw invalid(field, 'a whole number of at least 0');
    }
    return value;
}

/** An ISO 8601 timestamp, normalized to UTC. */
function date(value: unknown, field: string): string {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
        try {
            return new Date(parsePointInTime(value)).toISOString();
        } catch {
            // Reported below.
        }
    }
    // An age of thousands of years reaches the years that `toISOString` writes with a sign.
    if (typeof value === 'string' && /^[+-]\d{6}-\d{2}-\d{2}T/.test(value)) {
        const time = Date.parse(value);
        if (isRepresentable(time)) return new Date(time).toISOString();
    }
    throw invalid(field, 'an ISO 8601 time');
}

function nullable<T>(
    value: unknown,
    field: string,
    parse: (value: unknown, field: string) => T
): T | null {
    return value === null ? null : parse(value, field);
}

function parseSummary(s: Record<string, unknown>): Summary {
    const read = (key: keyof Summary): number => count(s[key], `summary.${key}`);
    return {
        bytes: read('bytes'),
        diskBytes: read('diskBytes'),
        files: read('files'),
        directories: read('directories'),
        largestFileBytes: read('largestFileBytes'),
        symlinks: read('symlinks'),
        hardlinks: read('hardlinks'),
        excluded: read('excluded'),
        filtered: read('filtered'),
        errors: read('errors'),
    };
}

function parseSettings(s: Record<string, unknown>): AnalysisSettings {
    const field = (key: keyof AnalysisSettings): [unknown, string] => [s[key], `settings.${key}`];
    const [exclude, name] = field('exclude');
    if (!Array.isArray(exclude)) throw invalid(name, 'a list');
    return {
        exclude: exclude.map((pattern, i) => string(pattern, `${name}[${i}]`)),
        defaultExcludes: boolean(...field('defaultExcludes')),
        gitignore: boolean(...field('gitignore')),
        maxDepth: nullable(...field('maxDepth'), count),
        followSymlinks: boolean(...field('followSymlinks')),
        countHardlinks: boolean(...field('countHardlinks')),
        minSize: nullable(...field('minSize'), count),
        maxSize: nullable(...field('maxSize'), count),
        modifiedAfter: nullable(...field('modifiedAfter'), date),
        modifiedBefore: nullable(...field('modifiedBefore'), date),
    };
}

function parseStat(value: unknown, field: string): SizeStat {
    const s = record(value, field);
    return {
        files: count(s['files'], `${field}.files`),
        bytes: count(s['bytes'], `${field}.bytes`),
    };
}

function parseTypes(value: Record<string, unknown>): Record<Category, SizeStat> {
    const types = emptyTypeStats();
    for (const [key, stats] of Object.entries(value)) {
        const category = CATEGORIES.find((c) => c === key);
        if (!category) throw new DatError(`types has an unknown file type, ${JSON.stringify(key)}`);
        types[category] = parseStat(stats, `types.${category}`);
    }
    return types;
}

function parseExtensions(value: unknown): ExtensionStat[] {
    if (!Array.isArray(value)) throw invalid('extensions', 'a list');
    const seen = new Set<string>();
    return value.map((item: unknown, i) => {
        const field = `extensions[${i}]`;
        const extension = string(record(item, field)['extension'], `${field}.extension`);
        if (seen.has(extension)) {
            throw new DatError(`extensions lists ${JSON.stringify(extension)} twice`);
        }
        seen.add(extension);
        return { extension, ...parseStat(item, field) };
    });
}

/** Every file has one type and one extension, so each breakdown adds up to the totals. */
function checkTotals(field: string, stats: readonly SizeStat[], summary: Summary): void {
    let files = 0;
    let bytes = 0;
    for (const item of stats) {
        files += item.files;
        bytes += item.bytes;
    }
    // Beyond 2^53 the order of additions changes the rounding, so the sums can't be compared.
    const exact = summary.bytes <= Number.MAX_SAFE_INTEGER;
    if (files !== summary.files || (exact && bytes !== summary.bytes)) {
        throw new DatError(`${field} don't add up to the totals in summary`);
    }
}
