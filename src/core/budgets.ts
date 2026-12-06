import { lstat, stat } from 'node:fs/promises';
import { formatBytes, parseSize, unitsOf, type ByteUnits } from '../format/bytes.ts';
import type {
    AnalysisResult,
    BudgetMetric,
    BudgetOperator,
    BudgetResult,
    BudgetUnmatched,
} from '../types.ts';
import { errorCode } from '../errors.ts';
import { joinRelative } from './paths.ts';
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

/** Metrics a scoped rule can measure: the ones every scanned folder already totals. */
export const SCOPED_METRICS: readonly BudgetMetric[] = ['size', 'disk', 'files', 'dirs'];

const IS_WINDOWS = process.platform === 'win32';

/**
 * Normalizes the folder of a scoped rule to a root-relative path with `/`
 * separators; `''` is the root itself.
 */
function normalizeScope(raw: string, rule: string): string {
    const folder = raw.trim();
    const fail = (reason: string): never => {
        throw new RangeError(`Invalid budget "${rule}": ${reason}`);
    };
    if (folder === '') fail('the folder before ":" is empty.');
    const slashed = IS_WINDOWS ? folder.replaceAll('\\', '/') : folder;
    if (slashed.startsWith('/') || (IS_WINDOWS && /^[a-z]:/i.test(slashed))) {
        fail('the folder must be relative to the analyzed directory.');
    }
    if (/[*?[]/.test(slashed)) {
        fail('folder patterns (*, ?, [) are not supported; name one folder.');
    }
    const parts = slashed.split('/').filter((part) => part !== '' && part !== '.');
    if (parts.includes('..')) fail('the folder must be inside the analyzed directory.');
    return parts.join('/');
}

/**
 * Parses a rule such as `size<=500MB`, `duplicates=0`, or `files < 10000`,
 * optionally scoped to one folder: `dist:size<=2MB`.
 */
export function parseBudget(rule: string): Budget {
    const scoped = SCOPED_PATTERN.exec(rule);
    if (scoped) {
        const scope = normalizeScope(scoped[1]!, rule.trim());
        const budget = parseBudget(scoped[2]!);
        if (scope !== '' && !SCOPED_METRICS.includes(budget.metric)) {
            throw new RangeError(
                `Budget "${rule.trim()}": ${budget.metric} can't be scoped to a folder; scoped rules support ${SCOPED_METRICS.join(', ')}.`
            );
        }
        const { metric, operator, limit } = budget;
        const trimmed = rule.trim();
        return scope === ''
            ? { rule: trimmed, metric, operator, limit }
            : { rule: trimmed, scope, metric, operator, limit };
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
 * Evaluates whole-tree budgets against a result. A scoped rule needs the
 * folder totals of the scan, so `analyze()` evaluates those; passing one here throws.
 */
export function evaluateBudgets(
    budgets: readonly Budget[],
    result: AnalysisResult
): BudgetResult[] {
    return budgets.map((budget) => {
        if (budget.scope !== undefined) {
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
}

/**
 * Evaluates every budget, whole-tree and scoped. Scoped rules read the totals
 * each scanned folder already has, so no folder is scanned again. A folder the
 * scan has no totals for fails its rule, with the reason in `unmatched`.
 */
export async function evaluateAllBudgets(
    budgets: readonly Budget[],
    result: AnalysisResult,
    tree: BudgetTree
): Promise<BudgetResult[]> {
    const scopes = new Set<string>();
    for (const budget of budgets) if (budget.scope !== undefined) scopes.add(budget.scope);
    if (scopes.size === 0) return evaluateBudgets(budgets, result);

    const found = findFolders(tree.dirs, scopes);
    const needsDirs = budgets.some((b) => b.scope !== undefined && b.metric === 'dirs');
    const folderCounts = needsDirs ? countFolders(tree.dirs) : null;
    const unmatched = new Map<string, BudgetUnmatched>();
    for (const scope of scopes) {
        if (!found.has(scope)) unmatched.set(scope, await whyUnmatched(tree, scope));
    }

    return budgets.map((budget) => {
        if (budget.scope === undefined) {
            const actual = BUDGET_METRICS[budget.metric].read(result);
            return { ...budget, actual, passed: compare(actual, budget.operator, budget.limit) };
        }
        const index = found.get(budget.scope);
        if (index === undefined) {
            return { ...budget, actual: 0, passed: false, unmatched: unmatched.get(budget.scope)! };
        }
        const node = tree.dirs[index]!;
        const actual =
            budget.metric === 'size'
                ? node.bytes
                : budget.metric === 'disk'
                  ? node.diskBytes
                  : budget.metric === 'files'
                    ? node.files
                    : folderCounts![index]!;
        return { ...budget, actual, passed: compare(actual, budget.operator, budget.limit) };
    });
}

/** Index of each scanned folder whose root-relative path is one of `scopes`. */
function findFolders(dirs: readonly DirNode[], scopes: ReadonlySet<string>): Map<string, number> {
    // Only folders named like a scope's last segment can match; build paths for those alone.
    const lastSegments = new Set<string>();
    for (const scope of scopes) lastSegments.add(scope.slice(scope.lastIndexOf('/') + 1));
    const found = new Map<string, number>();
    for (let i = 1; i < dirs.length && found.size < scopes.size; i++) {
        if (!lastSegments.has(dirs[i]!.name)) continue;
        const path = relativePathOf(dirs, i);
        if (scopes.has(path) && !found.has(path)) found.set(path, i);
    }
    return found;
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

async function whyUnmatched(tree: BudgetTree, scope: string): Promise<BudgetUnmatched> {
    const path = joinRelative(tree.root, scope);
    try {
        const stats = await lstat(path);
        if (stats.isDirectory()) return 'not-scanned';
        if (stats.isSymbolicLink() && tree.followSymlinks) {
            return (await stat(path)).isDirectory() ? 'not-scanned' : 'not-a-directory';
        }
        return 'not-a-directory';
    } catch (error) {
        const code = errorCode(error);
        return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'not-scanned';
    }
}

/** How an unmatched scoped rule reads in reports, in place of its measured value. */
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
    if (BUDGET_METRICS[budget.metric].kind === 'count') {
        return budget.actual.toLocaleString('en-US');
    }
    return formatBytes(budget.actual, unitsOf(budget.limit, units));
}
