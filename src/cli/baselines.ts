import { realpath, stat } from 'node:fs/promises';
import {
    baselineScanSettings,
    compareBaselines,
    createBaseline,
    loadBaseline,
} from '../core/baseline.ts';
import type { AnalyzeOptions } from '../core/analyze.ts';
import { explainPath, isOutside } from '../core/explain.ts';
import { DatError } from '../errors.ts';
import { plural, stringifyJson } from '../format/text.ts';
import type { AnalysisResult, Baseline, BaselineComparison } from '../types.ts';
import type { Context } from './context.ts';
import { scanFlagsIn } from './options.ts';

/** Writes `--save-baseline`, and warns about what would make a later comparison misleading. */
export async function saveBaseline(
    ctx: Context,
    path: string,
    result: AnalysisResult,
    quiet: boolean
): Promise<void> {
    const baseline = createBaseline(result);
    const file = await ctx.writeFile(path, `${stringifyJson(baseline, 2)}\n`, 'the baseline');
    ctx.info(`${ctx.err.green('✔')} Baseline written to ${ctx.displayPath(file)}`, quiet);
    if (result.summary.errors > 0) {
        ctx.warn(
            `The baseline leaves out ${plural(result.summary.errors, 'path')} that couldn't be read.`
        );
    }
    if (await isCounted(file, result.root, baseline)) {
        ctx.warn(
            `${ctx.displayPath(file)} is inside the scanned folder, so later scans count it too. Save it somewhere else, or exclude it with -e when you save it.`
        );
    }
}

/** A file given to `dat compare` can only be a baseline; anything else is left to the scan. */
export async function isBaselineFile(path: string): Promise<boolean> {
    return stat(path).then(
        (stats) => stats.isFile(),
        () => false
    );
}

/** `dat compare` with a baseline on at least one side (`saved` says which). `scan` measures the other. */
export async function compareWithBaselines(
    ctx: Context,
    paths: readonly [string, string],
    saved: readonly [boolean, boolean],
    cli: Record<string, unknown>,
    scan: (directory: string, options: AnalyzeOptions) => Promise<AnalysisResult>
): Promise<BaselineComparison> {
    if (cli['content'] === true) {
        throw new DatError('--content needs two directories: a baseline holds totals, not files.');
    }
    const flags = scanFlagsIn(cli);
    if (flags.length > 0) {
        throw new DatError(
            `${flags.join(', ')} can't be used with a baseline, which is compared under the scan settings it was saved with.`,
            { hint: 'To count different files, save a new baseline with those options.' }
        );
    }

    const [left, right] = [
        saved[0] ? await loadBaseline(paths[0]) : null,
        saved[1] ? await loadBaseline(paths[1]) : null,
    ];
    if (left && right) return compareBaselines(left, right);

    const baseline = (left ?? right)!;
    const [file, directory] = left ? paths : [paths[1], paths[0]];
    const result = await scan(directory, { ...baselineScanSettings(baseline), top: 0 });
    if (await isCounted(file, result.root, baseline)) {
        ctx.warn(
            `${ctx.displayPath(file)} is inside the scanned folder and counted in its totals.`
        );
    }
    const scanned = createBaseline(result);
    return left ? compareBaselines(left, scanned) : compareBaselines(scanned, baseline);
}

/** Whether a scan of `root` with the baseline's settings counts the baseline file itself. */
async function isCounted(file: string, root: string, baseline: Baseline): Promise<boolean> {
    // Both resolved, so a root reached through a link (macOS /tmp) still matches.
    const [realFile, realRoot] = await Promise.all([realpath(file), realpath(root)]);
    if (isOutside(realRoot, realFile)) return false;
    const { decision } = await explainPath(realRoot, realFile, baselineScanSettings(baseline));
    return decision === 'included';
}
