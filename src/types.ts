/**
 * Public result types. Every result is plain, JSON-serializable data: what the
 * library returns is exactly what `--format json` prints.
 *
 * Paths inside results are relative to `root` and always use `/` separators,
 * so reports are identical across operating systems.
 */

import type { ByteUnits } from './format/bytes.ts';
import type { ExplainReason } from './core/explain.ts';

export const CATEGORIES = [
    'code',
    'documents',
    'images',
    'videos',
    'audio',
    'archives',
    'fonts',
    'data',
    'other',
] as const;

export type Category = (typeof CATEGORIES)[number];

export interface SizeStat {
    files: number;
    bytes: number;
}

export interface FileEntry {
    path: string;
    bytes: number;
    /** Last modification time, ISO 8601. */
    modified: string;
}

export interface DirectoryEntry {
    path: string;
    /** Total apparent size of everything below this directory. */
    bytes: number;
    /** Total number of files below this directory. */
    files: number;
}

export interface ExtensionStat extends SizeStat {
    /** Lowercased extension including the dot, or `""` for files without one. */
    extension: string;
}

export interface DuplicateGroup {
    /** SHA-256 of the file contents, hex encoded. */
    hash: string;
    /** Size of each copy. */
    bytes: number;
    /** Space reclaimable by keeping one copy: `bytes * (files.length - 1)`. */
    wastedBytes: number;
    files: string[];
    /** Copies not listed in `files`; present only on a group cut by compact output. */
    omittedFiles?: number;
}

export interface ItemList<T> {
    /** Number of matching items. */
    count: number;
    /** Combined size of the matching items. */
    bytes: number;
    items: T[];
}

export interface ScanError {
    path: string;
    /** Node.js error code, for example `EACCES` or `ELOOP`. */
    code: string;
    message: string;
}

export interface TreeNode {
    name: string;
    path: string;
    type: 'directory' | 'file';
    bytes: number;
    files: number;
    children?: TreeNode[];
    /** Children not shown because of the per-level limit. */
    omitted?: SizeStat & { entries: number };
}

export type BudgetMetric =
    | 'size'
    | 'disk'
    | 'files'
    | 'dirs'
    | 'largest'
    | 'large'
    | 'duplicates'
    | 'wasted'
    | 'empty'
    | 'stale'
    | 'errors';

export type BudgetOperator = '<' | '<=' | '>' | '>=' | '=' | '!=';

/**
 * Why a scoped rule's folder has no totals: nothing exists at the path, it is
 * not a folder, or it is a folder the scan did not enter (excluded, ignored,
 * beyond the depth limit, or under a symlink that was not followed).
 */
export type BudgetUnmatched = 'missing' | 'not-a-directory' | 'not-scanned';

/** A folder that failed a pattern rule. */
export interface BudgetFailure {
    /** Relative to the root, with `/` separators. */
    path: string;
    actual: number;
}

export interface BudgetResult {
    /** The rule as written, for example `size<=500MB`, `dist:size<=2MB`, or `apps/web-*:size<=2MB`. */
    rule: string;
    /** Folder rules only: the folder measured, relative to the root, with `/` separators. */
    scope?: string;
    /** Pattern rules only: the folder pattern, relative to the root. Each matching folder is judged. */
    pattern?: string;
    metric: BudgetMetric;
    operator: BudgetOperator;
    limit: number;
    /**
     * The measured value; 0 when `unmatched` is set. For a pattern, the value of the
     * folder furthest past the limit, or closest to it when all pass; 0 with no match.
     */
    actual: number;
    /** For a pattern: at least one folder matched and every match passed. */
    passed: boolean;
    /** Folder rules only, when the folder has no totals in this scan; the rule then fails. */
    unmatched?: BudgetUnmatched;
    /**
     * With `unmatched: "not-scanned"`: the rule that skipped the folder, as
     * `dat explain <folder> --json` reports it with the same options. Also with
     * `"not-a-directory"` for a symbolic link to a folder that the scan did not follow (no `-L`),
     * and with `"missing"` + `similar` when that folder wasn't scanned either: then it explains
     * the `similar` path.
     */
    skippedBy?: ExplainReason;
    /**
     * With `unmatched: "missing"`: the folder on disk whose path differs only in letter case
     * (folder rules match case-sensitively), for example `dist` for `Dist`, on every OS.
     * When it wasn't scanned either, `skippedBy` says why.
     */
    similar?: string;
    /**
     * Folder rules only, with `--follow-symlinks`: the scanned folder whose totals were used
     * when the rule's path leads to a folder the scan entered under another path (a real
     * path, or the link that sorts first). `scope` stays the path the rule names.
     */
    measuredAt?: string;
    /** Pattern rules only: how many scanned folders matched. 0 fails the rule. */
    matched?: number;
    /** Pattern rules only: every matching folder that failed, sorted by path. Never cut. */
    failures?: BudgetFailure[];
}

export interface Summary {
    /** Apparent size: the sum of file lengths. */
    bytes: number;
    /** Allocated size on disk (block usage). Equals `bytes` where the platform does not report blocks. */
    diskBytes: number;
    files: number;
    directories: number;
    /** Size of the largest file. */
    largestFileBytes: number;
    symlinks: number;
    /** Extra hard links skipped so that shared data is counted once. */
    hardlinks: number;
    /** Entries skipped by exclusion rules (default excludes, --exclude, .gitignore). */
    excluded: number;
    /** Files skipped by size or date filters. */
    filtered: number;
    /** Paths that could not be read. */
    errors: number;
}

export interface ToolInfo {
    name: string;
    version: string;
}

export interface AnalysisSettings {
    exclude: string[];
    defaultExcludes: boolean;
    gitignore: boolean;
    maxDepth: number | null;
    followSymlinks: boolean;
    countHardlinks: boolean;
    minSize: number | null;
    maxSize: number | null;
    modifiedAfter: string | null;
    modifiedBefore: string | null;
}

export interface AnalysisResult {
    schemaVersion: 3;
    tool: ToolInfo;
    /** Absolute path of the analyzed directory. */
    root: string;
    startedAt: string;
    durationMs: number;
    settings: AnalysisSettings;
    summary: Summary;
    /** Every category is always present, including empty ones. */
    types: Record<Category, SizeStat>;
    /** Sorted by size, largest first. */
    extensions: ExtensionStat[];
    largestDirectories: DirectoryEntry[];
    largestFiles: FileEntry[];
    largeFiles?: ItemList<FileEntry> & { threshold: number };
    duplicates?: ItemList<DuplicateGroup> & { files: number; wastedBytes: number };
    emptyFiles?: ItemList<FileEntry>;
    emptyDirectories?: { count: number; items: string[] };
    staleFiles?: ItemList<FileEntry> & { modifiedBefore: string };
    tree?: TreeNode;
    budgets?: BudgetResult[];
    /** At most 100 entries; `summary.errors` has the full count. */
    errors: ScanError[];
    /** Present only in compact output (`--compact`, `compactAnalysis`): what was cut. */
    compact?: CompactInfo;
}

/** Lists that compact output can cut, named by their JSON path. */
export type CompactList =
    | 'extensions'
    | 'errors'
    | 'largeFiles.items'
    | 'duplicates.items'
    | 'duplicates.items[].files'
    | 'emptyFiles.items'
    | 'emptyDirectories.items'
    | 'staleFiles.items';

/** Lists that compact comparison output can cut, named by their JSON path. */
export type ComparisonCompactList = 'added.items' | 'removed.items' | 'changed.items';

/**
 * What compact output cut. `List` names the lists that can be cut:
 * {@link CompactList} for an analysis, {@link ComparisonCompactList} for a comparison.
 */
export interface CompactInfo<List extends string = CompactList> {
    /** Maximum number of items kept in each list. */
    limit: number;
    /** Whether any list was cut. */
    truncated: boolean;
    /**
     * Items not listed, per cut list, in document order. A list that is absent
     * here was not cut. `duplicates.items[].files` is the sum over listed groups.
     */
    omitted: Partial<Record<List, number>>;
}

export interface ChangedFile {
    path: string;
    leftBytes: number;
    rightBytes: number;
    delta: number;
}

export interface DirectoryDelta {
    path: string;
    leftBytes: number;
    rightBytes: number;
    delta: number;
}

export interface ComparisonSide {
    root: string;
    summary: Summary;
    types: Record<Category, SizeStat>;
}

export interface ComparisonResult {
    schemaVersion: 3;
    tool: ToolInfo;
    startedAt: string;
    durationMs: number;
    /** How `changed` was decided: by size only, or by size and then by content. */
    mode: 'size' | 'content';
    left: ComparisonSide;
    right: ComparisonSide;
    delta: { bytes: number; diskBytes: number; files: number; directories: number };
    /** Every added file, whatever `top` is; the CLI cuts pretty, Markdown and compact output. */
    added: ItemList<FileEntry>;
    /** Every removed file, whatever `top` is. */
    removed: ItemList<FileEntry>;
    /** Every changed file, whatever `top` is. */
    changed: { count: number; delta: number; items: ChangedFile[] };
    unchanged: number;
    /** At most `top` directories with the largest size change, largest absolute change first. */
    directories: DirectoryDelta[];
    /** Present only in compact output (`compare --compact`, `compactComparison`): what was cut. */
    compact?: CompactInfo<ComparisonCompactList>;
}

/**
 * The totals of one scan, saved to compare with later (`--save-baseline`,
 * `createBaseline`). It holds no file or folder names besides `name`, and no
 * absolute path, so it can be committed.
 */
export interface Baseline {
    /** Version of this file format, independent of the report's `schemaVersion`. */
    baselineVersion: 1;
    /** What wrote the file. */
    tool: ToolInfo;
    /** When the scan started, ISO 8601. */
    createdAt: string;
    /** Name of the scanned folder, without the folders above it. */
    name: string;
    /** The scan settings in effect. A comparison scans the other side with the same ones. */
    settings: AnalysisSettings;
    summary: Summary;
    types: Record<Category, SizeStat>;
    /** Every extension, largest first. */
    extensions: ExtensionStat[];
}

/** One side of a {@link BaselineComparison}: a baseline without its breakdowns. */
export type BaselineSide = Pick<Baseline, 'tool' | 'createdAt' | 'name' | 'settings' | 'summary'>;

/** File counts and sizes on both sides. The differences are net. */
export interface StatDelta {
    leftFiles: number;
    rightFiles: number;
    /** `rightFiles - leftFiles`. */
    filesDelta: number;
    leftBytes: number;
    rightBytes: number;
    /** `rightBytes - leftBytes`. */
    delta: number;
}

export interface ExtensionDelta extends StatDelta {
    /** Lowercased extension including the dot, or `""` for files without one. */
    extension: string;
}

/** Lists that a compact baseline comparison can cut. */
export type BaselineCompactList = 'extensions';

/**
 * Two sets of totals compared (`compare` with a baseline, `compareBaselines`).
 * Unlike a {@link ComparisonResult} it can't say which files were added,
 * removed, or changed: every difference is a net one.
 */
export interface BaselineComparison {
    schemaVersion: 3;
    tool: ToolInfo;
    /** Always `"summary"`; a comparison of two directories has `"size"` or `"content"`. */
    mode: 'summary';
    left: BaselineSide;
    right: BaselineSide;
    /**
     * Scan settings that differ between the sides, so part of the change may come from what was
     * counted. Empty when a folder is compared with a baseline, which reuses its settings.
     */
    settingsChanged: Array<keyof AnalysisSettings>;
    delta: { bytes: number; diskBytes: number; files: number; directories: number };
    /** Every category is always present. */
    types: Record<Category, StatDelta>;
    /** Every extension whose file count or size differs, largest absolute size change first. */
    extensions: ExtensionDelta[];
    /** Present only in compact output: what was cut. */
    compact?: CompactInfo<BaselineCompactList>;
}

export type { ByteUnits };
