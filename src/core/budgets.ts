import { lstat, readdir, stat } from 'node:fs/promises';
import { formatBytes, parseSize, unitsOf, type ByteUnits } from '../format/bytes.ts';
import type {
    AnalysisResult,
    BudgetFailure,
    BudgetMetric,
    BudgetOperator,
    BudgetResult,
    BudgetUnmatched,
} from '../types.ts';
import { errorCode } from '../errors.ts';
import { explainPath, type ExplainReason } from './explain.ts';
import type { ScanSettings } from './options.ts';
import { LinearGlob, parseRule } from './gitignore.ts';
import { comparePaths, joinRelative } from './paths.ts';
import { relativePathOf, type DirNode } from './scanner.ts';

/** A feature a metric depends on; requesting the metric turns the feature on. */
export type BudgetFeature = 'largeFiles' | 'duplicates' | 'empty' | 'stale';

interface MetricSpec {
    kind: 'size' | 'count';
    description: string;
    requires?: BudgetFeature;
    read: (result: AnalysisResult) => number;
}

export const BUDGET_METRICS: Readonly<Record<BudgetMetric, MetricSpec>> = {
    size: { kind: 'size', description: 'total apparent size', read: (r) => r.summary.bytes },
    disk: { kind: 'size', description: 'total size on disk', read: (r) => r.summary.diskBytes },
    files: { kind: 'count', description: 'number of files', read: (r) => r.summary.files },
    dirs: {
        kind: 'count',
        description: 'number of directories',
        read: (r) => r.summary.directories,
    },
    largest: {
        kind: 'size',
        description: 'size of the largest file',
        read: (r) => r.summary.largestFileBytes,
    },
    large: {
        kind: 'count',
        description: 'number of large files',
        requires: 'largeFiles',
        read: (r) => r.largeFiles?.count ?? 0,
    },
    duplicates: {
        kind: 'count',
        description: 'number of duplicate groups',
        requires: 'duplicates',
        read: (r) => r.duplicates?.count ?? 0,
    },
    wasted: {
        kind: 'size',
        description: 'space wasted by duplicates',
        requires: 'duplicates',
        read: (r) => r.duplicates?.wastedBytes ?? 0,
    },
    empty: {
        kind: 'count',
        description: 'number of empty files',
        requires: 'empty',
        read: (r) => r.emptyFiles?.count ?? 0,
    },
    stale: {
        kind: 'count',
        description: 'number of stale files',
        requires: 'stale',
        read: (r) => r.staleFiles?.count ?? 0,
    },
    errors: {
        kind: 'count',
        description: 'number of unreadable paths',
        read: (r) => r.summary.errors,
    },
};

export interface Budget {
    rule: string;
    /** The folder a scoped rule such as `dist:size<=2MB` measures, root-relative with `/`. */
    scope?: string;
    /** The folder pattern of a rule such as `apps/web-*:size<=2MB`; each match is judged. */
    pattern?: string;
    metric: BudgetMetric;
    operator: BudgetOperator;
    limit: number;
}

const OPERATORS: Readonly<Record<string, BudgetOperator>> = {
    '<': '<',
    '<=': '<=',
    '>': '>',
    '>=': '>=',
    '=': '=',
    '==': '=',
    '!=': '!=',
};

function isBudgetMetric(value: string): value is BudgetMetric {
    return Object.hasOwn(BUDGET_METRICS, value);
}

const RULE_PATTERN = /^\s*([a-z]+)\s*(<=|>=|!=|==|<|>|=)\s*(\S.*?)\s*$/i;
/** `<folder>:<rule>`; the greedy folder part ends at the last `:` that a rule follows. */
const SCOPED_PATTERN = /^(.*):(\s*[a-z]+\s*(?:<=|>=|!=|==|<|>|=).*)$/is;

/** Metrics a folder or pattern rule can measure. */
export const SCOPED_METRICS: readonly BudgetMetric[] = [
    'size',
    'disk',
    'files',
    'dirs',
    'largest',
    'errors',
    'large',
    'empty',
    'stale',
];

/** Scoped metrics that need per-folder values beyond a folder's totals. */
export type FolderMetric = 'largest' | 'errors' | 'large' | 'empty' | 'stale';

const IS_WINDOWS = process.platform === 'win32';
const GLOB_CHARACTERS = /[*?[]/;

/** What a scoped rule measures: one folder, a folder pattern, or (null) the whole tree. */
type Target = { scope: string } | { pattern: string } | null;

/**
 * Normalizes the folder part of a scoped rule: a root-relative path with `/`
 * separators. With `*`, `?`, or `[` it is a pattern, checked here so a bad one
 * fails before the scan.
 */
function parseTarget(raw: string, rule: string): Target {
    const folder = raw.trim();
    const fail = (reason: string): never => {
        throw new RangeError(`Invalid budget "${rule}": ${reason}`);
    };
    if (folder === '') fail('the folder before ":" is empty.');
    const slashed = IS_WINDOWS ? folder.replaceAll('\\', '/') : folder;
    if (slashed.startsWith('/') || (IS_WINDOWS && /^[a-z]:/i.test(slashed))) {
        fail('the folder must be relative to the analyzed directory.');
    }
    const parts = slashed.split('/').filter((part) => part !== '' && part !== '.');
    if (parts.includes('..')) fail('the folder must be inside the analyzed directory.');
    const path = parts.join('/');
    if (path === '') return null;
    if (!GLOB_CHARACTERS.test(path)) return { scope: path };
    if (path.startsWith('!')) fail('folder patterns cannot start with "!".');
    if (compilePattern(path) === null) fail(`"${path}" is not a valid folder pattern.`);
    return { pattern: path };
}

/** A pattern as a glob anchored at the root; null when it is malformed. */
function compilePattern(pattern: string): LinearGlob | null {
    // Outside Windows a backslash is part of a name, never an escape.
    const rule = parseRule(`/${IS_WINDOWS ? pattern : pattern.replaceAll('\\', '\\\\')}`);
    return rule ? new LinearGlob(rule, false) : null;
}

/**
 * Parses a rule such as `size<=500MB`, `duplicates=0`, or `files < 10000`,
 * optionally for one folder (`dist:size<=2MB`) or for every folder a pattern
 * matches (`apps/web-*:size<=2MB`).
 */
export function parseBudget(rule: string): Budget {
    const scoped = SCOPED_PATTERN.exec(rule);
    if (scoped) {
        const trimmed = rule.trim();
        const target = parseTarget(scoped[1]!, trimmed);
        const { metric, operator, limit } = parseBudget(scoped[2]!);
        if (target === null) return { rule: trimmed, metric, operator, limit };
        if (!SCOPED_METRICS.includes(metric)) {
            throw new RangeError(
                `Budget "${trimmed}": ${metric} can't be scoped to a folder; scoped rules support ${SCOPED_METRICS.join(', ')}.`
            );
        }
        return { rule: trimmed, ...target, metric, operator, limit };
    }
    const match = RULE_PATTERN.exec(rule);
    if (!match) {
        throw new RangeError(
            `Invalid budget "${rule}". Expected <metric><operator><value>, for example size<=500MB.`
        );
    }
    const metric = match[1]!.toLowerCase();
    if (!isBudgetMetric(metric)) {
        throw new RangeError(
            `Unknown budget metric "${match[1]}" in "${rule}". Known metrics: ${Object.keys(BUDGET_METRICS).join(', ')}.`
        );
    }
    const spec = BUDGET_METRICS[metric];
    const operator = OPERATORS[match[2]!]!;
    const raw = match[3]!;
    let limit: number;
    if (spec.kind === 'size') {
        limit = parseSize(raw);
    } else {
        limit = Number(raw.replaceAll(/[_,]/g, ''));
        if (!Number.isInteger(limit) || limit < 0) {
            throw new RangeError(
                `Budget "${rule}": ${metric} needs a whole number (got "${raw}").`
            );
        }
    }
    return { rule: rule.trim(), metric, operator, limit };
}

/** Features that must be enabled for the given budgets to be measurable. */
export function requiredFeatures(budgets: readonly Budget[]): Set<BudgetFeature> {
    const features = new Set<BudgetFeature>();
    for (const budget of budgets) {
        const required = BUDGET_METRICS[budget.metric].requires;
        if (required) features.add(required);
    }
    return features;
}

/**
 * Evaluates whole-tree budgets against a result. A folder or pattern rule needs
 * the folder totals of the scan, so `analyze()` evaluates those; passing one here throws.
 */
export function evaluateBudgets(
    budgets: readonly Budget[],
    result: AnalysisResult
): BudgetResult[] {
    return budgets.map((budget) => {
        if (budget.scope !== undefined || budget.pattern !== undefined) {
            throw new RangeError(
                `Budget "${budget.rule}" is scoped to a folder; scoped budgets are evaluated by analyze().`
            );
        }
        const actual = BUDGET_METRICS[budget.metric].read(result);
        return { ...budget, actual, passed: compare(actual, budget.operator, budget.limit) };
    });
}

/** The folders of a finished scan, after `rollUp`. */
export interface BudgetTree {
    /** Absolute path of the scan root. */
    readonly root: string;
    readonly dirs: readonly DirNode[];
    readonly followSymlinks: boolean;
    /**
     * Each folder's own value of a metric (its files only, not its subfolders'),
     * indexed like `dirs`. Called only when a scoped rule uses the metric.
     */
    own(metric: FolderMetric): ArrayLike<number>;
    /** Why the scan skipped a folder (`dat explain`'s reason), for a failing folder rule. */
    explain?(scope: string): Promise<ExplainReason | null>;
    /**
     * With followSymlinks: the index in `dirs` of the folder an absolute path leads to,
     * when the scan entered it (under whichever path it chose). Undefined otherwise.
     */
    entered?(path: string): Promise<number | undefined>;
}

/**
 * Evaluates every budget: whole-tree, folder, and pattern rules. Scoped rules
 * read totals the scan already has, so no folder is scanned again. A folder
 * the scan has no totals for fails its rule, with the reason in `unmatched`;
 * a pattern fails when no folder matches it, or when any match fails.
 */
export async function evaluateAllBudgets(
    budgets: readonly Budget[],
    result: AnalysisResult,
    tree: BudgetTree
): Promise<BudgetResult[]> {
    const scopes = new Set<string>();
    const patterns = new Set<string>();
    for (const budget of budgets) {
        if (budget.scope !== undefined) scopes.add(budget.scope);
        if (budget.pattern !== undefined) patterns.add(budget.pattern);
    }
    if (scopes.size === 0 && patterns.size === 0) return evaluateBudgets(budgets, result);

    const values = new FolderValues(tree);
    const found = findFolders(tree.dirs, scopes);
    const matches = matchPatterns(tree.dirs, patterns);
    const unmatched = new Map<string, Unmatched>();
    const measuredAt = new Map<string, string>();
    for (const scope of scopes) {
        if (found.has(scope)) continue;
        const lookup = await lookUp(tree, scope);
        if ('index' in lookup) {
            found.set(scope, lookup.index);
            measuredAt.set(scope, relativePathOf(tree.dirs, lookup.index));
        } else {
            unmatched.set(scope, lookup);
        }
    }

    return budgets.map((budget): BudgetResult => {
        const { metric, operator, limit } = budget;
        if (budget.pattern !== undefined) {
            const matched = matches.get(budget.pattern)!;
            const failures: BudgetFailure[] = [];
            // The failure furthest past the limit; with none, the match closest to it.
            let worstFailure: number | null = null;
            let worstDistance = -Infinity;
            let closest: number | null = null;
            let closestDistance = -Infinity;
            for (const { index, path } of matched) {
                const actual = values.read(metric, index);
                const distance = distanceFromLimit(actual, operator, limit);
                if (!compare(actual, operator, limit)) {
                    failures.push({ path, actual });
                    if (distance > worstDistance) {
                        worstDistance = distance;
                        worstFailure = actual;
                    }
                } else if (distance > closestDistance) {
                    closestDistance = distance;
                    closest = actual;
                }
            }
            const worst = worstFailure ?? closest;
            return {
                ...budget,
                actual: worst ?? 0,
                passed: matched.length > 0 && failures.length === 0,
                matched: matched.length,
                failures,
            };
        }
        if (budget.scope === undefined) {
            const actual = BUDGET_METRICS[metric].read(result);
            return { ...budget, actual, passed: compare(actual, operator, limit) };
        }
        const index = found.get(budget.scope);
        if (index === undefined) {
            return { ...budget, actual: 0, passed: false, ...unmatched.get(budget.scope)! };
        }
        const actual = values.read(metric, index);
        const at = measuredAt.get(budget.scope);
        const passed = compare(actual, operator, limit);
        return at === undefined
            ? { ...budget, actual, passed }
            : { ...budget, actual, passed, measuredAt: at };
    });
}

/**
 * How far past the limit a value is: larger is further past (or, for a passing
 * value, closer to) the limit. Ties keep the first folder by path; for `=` and
 * `!=` every passing value ties, and so does every `!=` failure.
 */
function distanceFromLimit(actual: number, operator: BudgetOperator, limit: number): number {
    switch (operator) {
        case '<':
        case '<=':
            return actual - limit;
        case '>':
        case '>=':
            return limit - actual;
        case '=':
            return Math.abs(actual - limit);
        case '!=':
            return 0;
    }
}

/** Subtree values of each folder, computed once per metric and only when a rule needs them. */
class FolderValues {
    readonly #tree: BudgetTree;
    readonly #cache = new Map<'dirs' | FolderMetric, ArrayLike<number>>();

    constructor(tree: BudgetTree) {
        this.#tree = tree;
    }

    read(metric: BudgetMetric, index: number): number {
        const node = this.#tree.dirs[index]!;
        switch (metric) {
            case 'size':
                return node.bytes;
            case 'disk':
                return node.diskBytes;
            case 'files':
                return node.files;
            case 'dirs':
            case 'largest':
            case 'errors':
            case 'large':
            case 'empty':
            case 'stale':
                return this.#subtree(metric)[index]!;
            case 'duplicates':
            case 'wasted':
                // parseBudget rejects these with a scope.
                throw new RangeError(`${metric} can't be scoped to a folder.`);
        }
    }

    #subtree(metric: 'dirs' | FolderMetric): ArrayLike<number> {
        let values = this.#cache.get(metric);
        if (!values) {
            const dirs = this.#tree.dirs;
            values =
                metric === 'dirs'
                    ? countFolders(dirs)
                    : rollUpValues(dirs, this.#tree.own(metric), metric === 'largest');
            this.#cache.set(metric, values);
        }
        return values;
    }
}

/** Adds (or, with `max`, takes the largest of) each folder's own value into its parents. */
function rollUpValues(
    dirs: readonly DirNode[],
    own: ArrayLike<number>,
    max: boolean
): Float64Array {
    const values = Float64Array.from({ length: dirs.length }, (_, i) => own[i] ?? 0);
    for (let i = dirs.length - 1; i > 0; i--) {
        const parent = dirs[i]!.parent;
        if (parent < 0) continue;
        values[parent] = max ? Math.max(values[parent]!, values[i]!) : values[parent]! + values[i]!;
    }
    return values;
}

/** Index of each scanned folder whose root-relative path is one of `scopes`. */
function findFolders(dirs: readonly DirNode[], scopes: ReadonlySet<string>): Map<string, number> {
    const found = new Map<string, number>();
    if (scopes.size === 0) return found;
    // Only folders named like a scope's last segment can match; build paths for those alone.
    const lastSegments = new Set<string>();
    for (const scope of scopes) lastSegments.add(scope.slice(scope.lastIndexOf('/') + 1));
    for (let i = 1; i < dirs.length && found.size < scopes.size; i++) {
        if (!lastSegments.has(dirs[i]!.name)) continue;
        const path = relativePathOf(dirs, i);
        if (scopes.has(path) && !found.has(path)) found.set(path, i);
    }
    return found;
}

interface Match {
    index: number;
    path: string;
}

/** The scanned folders below the root that each pattern matches, sorted by path. */
function matchPatterns(
    dirs: readonly DirNode[],
    patterns: ReadonlySet<string>
): Map<string, Match[]> {
    const matches = new Map<string, Match[]>();
    if (patterns.size === 0) return matches;
    const globs = [...patterns].map((pattern) => {
        const list: Match[] = [];
        matches.set(pattern, list);
        return { glob: compilePattern(pattern)!, list };
    });
    for (let i = 1; i < dirs.length; i++) {
        const name = dirs[i]!.name;
        let path: string | undefined;
        for (const { glob, list } of globs) {
            const text = glob.nameOnly ? name : (path ??= relativePathOf(dirs, i));
            if (glob.required !== '' && !text.includes(glob.required)) continue;
            if (glob.matches(text)) list.push({ index: i, path: path ?? relativePathOf(dirs, i) });
        }
    }
    for (const list of matches.values()) list.sort((a, b) => comparePaths(a.path, b.path));
    return matches;
}

/** Number of folders below each folder; parents always come before their subfolders. */
function countFolders(dirs: readonly DirNode[]): Uint32Array {
    const counts = new Uint32Array(dirs.length);
    for (let i = dirs.length - 1; i > 0; i--) {
        const parent = dirs[i]!.parent;
        if (parent >= 0) counts[parent]! += counts[i]! + 1;
    }
    return counts;
}

/** The rule that skipped `scope` in a scan with these settings, as `dat explain` reports it. */
export async function skipReason(
    root: string,
    scope: string,
    settings: ScanSettings
): Promise<ExplainReason | null> {
    try {
        const explained = await explainPath(root, scope, settings);
        return explained.decision === 'included' ? null : explained.reason;
    } catch {
        return null;
    }
}

/** Why a folder rule's folder has no totals, with the details that explain it. */
type Unmatched = Pick<BudgetResult, 'unmatched' | 'skippedBy' | 'similar'>;

/** A folder rule's folder found under another path (`measuredAt`), or why it has no totals. */
type Lookup = { index: number } | Unmatched;

async function lookUp(tree: BudgetTree, scope: string): Promise<Lookup> {
    // Rules match letter case exactly; another spelling on disk is a suggestion, on every OS.
    const spelling = await diskSpelling(tree.root, scope);
    if (spelling !== null && spelling !== scope) {
        const scanned = findFolders(tree.dirs, new Set([spelling]));
        if (scanned.has(spelling)) return { unmatched: 'missing', similar: spelling };
        if (await isFolderPath(joinRelative(tree.root, spelling))) {
            const skippedBy = (await tree.explain?.(spelling)) ?? null;
            return skippedBy
                ? { unmatched: 'missing', similar: spelling, skippedBy }
                : { unmatched: 'missing', similar: spelling };
        }
    }
    const path = joinRelative(tree.root, scope);
    let isFolder: boolean;
    try {
        const stats = await lstat(path);
        if (stats.isSymbolicLink() && !tree.followSymlinks) {
            // Not a folder to this scan; when it leads to one, say -L would follow it.
            const skippedBy = (await isFolderPath(path)) ? await tree.explain?.(scope) : null;
            return skippedBy
                ? { unmatched: 'not-a-directory', skippedBy }
                : { unmatched: 'not-a-directory' };
        }
        isFolder = stats.isDirectory() || (stats.isSymbolicLink() && (await isFolderPath(path)));
    } catch (error) {
        const code = errorCode(error);
        if (code === 'ENOENT' || code === 'ENOTDIR') return { unmatched: 'missing' };
        isFolder = true;
    }
    if (!isFolder) return { unmatched: 'not-a-directory' };
    // With -L a folder is entered once, under one of the paths that lead to it.
    const index = tree.followSymlinks ? await tree.entered?.(path) : undefined;
    if (index !== undefined) return { index };
    const skippedBy = (await tree.explain?.(scope)) ?? null;
    return skippedBy ? { unmatched: 'not-scanned', skippedBy } : { unmatched: 'not-scanned' };
}

async function isFolderPath(path: string): Promise<boolean> {
    return stat(path).then(
        (stats) => stats.isDirectory(),
        () => false
    );
}

/**
 * How `scope` is spelled on disk: each segment as written when that name exists,
 * otherwise the one name equal to it ignoring letter case (after NFC normalization).
 * Null when a segment has no such name, several, or its folder can't be read.
 */
async function diskSpelling(root: string, scope: string): Promise<string | null> {
    const fold = (name: string): string => name.normalize('NFC').toLowerCase();
    const spelled: string[] = [];
    for (const segment of scope.split('/')) {
        let names: string[];
        try {
            names = await readdir(joinRelative(root, spelled.join('/')));
        } catch {
            return null;
        }
        if (names.includes(segment)) {
            spelled.push(segment);
            continue;
        }
        const folded = fold(segment);
        const same = names.filter((name) => fold(name) === folded);
        if (same.length !== 1) return null;
        spelled.push(same[0]!);
    }
    return spelled.join('/');
}

/**
 * The rule that skipped a folder, in words: what `dat explain` would name.
 * `quote` marks text from the file system or the user (escaped by the caller's format).
 */
export function describeSkip(reason: ExplainReason, quote: (text: string) => string): string {
    const rule = quote(reason.rule ?? '');
    let text: string;
    switch (reason.source) {
        case 'default':
            text = `default exclude ${rule} (--all includes it)`;
            break;
        case 'pattern':
            text = `exclude pattern ${(reason.index ?? 0) + 1} ${rule}`;
            break;
        case 'gitignore':
        case 'info-exclude':
            text = `${quote(`${reason.file ?? ''}:${reason.line ?? ''}`)} ${rule}`;
            break;
        case 'max-depth':
            text = `beyond --max-depth ${String(reason.limit)}`;
            break;
        case 'symlink':
            text =
                reason.code === null
                    ? 'symbolic link not followed (-L follows it)'
                    : `symbolic link that leads nowhere (${reason.code})`;
            break;
        case 'error':
            text = `unreadable${reason.code ? ` (${reason.code})` : ''}`;
            break;
        case 'size':
        case 'date':
        case 'special-file':
        case 'unknown':
            text = 'no single rule identified';
            break;
    }
    return reason.ancestor ? `${text}, at ${quote(reason.at)}` : text;
}

/** How an unmatched folder rule reads in reports, before any details. */
export const UNMATCHED_TEXT: Readonly<Record<BudgetUnmatched, string>> = {
    missing: 'folder not found',
    'not-a-directory': 'not a folder',
    'not-scanned': 'folder not scanned',
};

function compare(actual: number, operator: BudgetOperator, limit: number): boolean {
    switch (operator) {
        case '<':
            return actual < limit;
        case '<=':
            return actual <= limit;
        case '>':
            return actual > limit;
        case '>=':
            return actual >= limit;
        case '=':
            return actual === limit;
        case '!=':
            return actual !== limit;
    }
}

/**
 * Formats a budget's measured value for display. Sizes use the unit system of
 * the rule's own limit, so "size<=500MB" reads "actual 312 MB", not "297 MiB".
 */
export function formatBudgetActual(budget: BudgetResult, units: ByteUnits): string {
    if (budget.unmatched) return UNMATCHED_TEXT[budget.unmatched];
    return formatBudgetValue(budget, budget.actual, units);
}

/** Why a folder rule's folder has no value, with the rule that skipped it or the likely spelling. */
export function describeUnmatched(budget: BudgetResult, quote: (text: string) => string): string {
    const text = UNMATCHED_TEXT[budget.unmatched!];
    if (budget.similar !== undefined) {
        const also = budget.skippedBy
            ? ` not scanned either: ${describeSkip(budget.skippedBy, quote)}`
            : '';
        return `${text} (did you mean ${quote(budget.similar)}?${also})`;
    }
    if (budget.skippedBy) return `${text}: ${describeSkip(budget.skippedBy, quote)}`;
    return text;
}

/** ` (counted as <path>)` for a folder rule measured under another path (`measuredAt`), else ''. */
export function countedAs(budget: BudgetResult, quote: (text: string) => string): string {
    return budget.measuredAt === undefined ? '' : ` (counted as ${quote(budget.measuredAt)})`;
}

/** Formats one value of a budget's metric, in the unit system of the rule's own limit. */
export function formatBudgetValue(budget: BudgetResult, value: number, units: ByteUnits): string {
    if (BUDGET_METRICS[budget.metric].kind === 'count') return value.toLocaleString('en-US');
    return formatBytes(value, unitsOf(budget.limit, units));
}

/**
 * How a budget's outcome reads when it isn't a single measured value: why a
 * folder has none, or how a pattern's folders fared. `null` for a plain value.
 */
export function describeBudget(
    budget: BudgetResult,
    units: ByteUnits,
    quote: (text: string) => string = (text) => text
): string | null {
    if (budget.unmatched) return describeUnmatched(budget, quote);
    if (budget.matched === undefined) return null;
    const failed = budget.failures?.length ?? 0;
    const folders = (n: number): string =>
        `${n.toLocaleString('en-US')} ${n === 1 ? 'folder' : 'folders'}`;
    if (budget.matched === 0) return 'no folder matches';
    if (failed > 0) return `${failed.toLocaleString('en-US')} of ${folders(budget.matched)} failed`;
    const nearest = formatBudgetValue(budget, budget.actual, units);
    return `${folders(budget.matched)} passed; nearest the limit ${nearest}`;
}
