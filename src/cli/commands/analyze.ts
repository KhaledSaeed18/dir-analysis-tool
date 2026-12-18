import type { Command } from '../command.ts';
import { analyze, type AnalyzeOptions } from '../../core/analyze.ts';
import { compactAnalysis } from '../../core/compact.ts';
import { describeSkip, formatBudgetActual, formatBudgetValue } from '../../core/budgets.ts';
import { renderAnalysisCsv } from '../../reporters/csv.ts';
import { renderAnalysisHtml } from '../../reporters/html.ts';
import { renderAnalysisAs } from '../../reporters/index.ts';
import type { AnalysisResult, BudgetResult } from '../../types.ts';
import { escapeControl, stringifyJson } from '../../format/text.ts';
import { joinRelative } from '../../core/paths.ts';
import type { Context } from '../context.ts';
import { DatError } from '../../errors.ts';
import { ExitCode, terminalWidth } from '../io.ts';
import { saveBaseline } from '../baselines.ts';
import {
    addCompactOption,
    addFileReportOptions,
    addOutputOptions,
    addReportOptions,
    addScanOptions,
    applyLegacyLargeFiles,
    explicitOptions,
    resolveAnalyzeOptions,
    resolveDisplay,
    type DisplaySettings,
} from '../options.ts';
import { ProgressLine } from '../progress.ts';

const EXAMPLES = `
Examples:
  $ dat                                  analyze the current directory
  $ dat ~/Downloads -l 500MB             list files of 500 MB or more
  $ dat . -d                             find duplicate files and reclaimable space
  $ dat . --stale 2y --top 20            files untouched for two years
  $ dat . -t --tree-depth 2              size tree, two levels deep
  $ dat . -g -x                          honor .gitignore, show extensions
  $ dat . -b "size<=200MB" -b "duplicates=0"
                                         enforce budgets in CI (exit code 2 on failure)
  $ dat . -f markdown >> "$GITHUB_STEP_SUMMARY"
  $ dat . --json | jq '.largestFiles[0]'
  $ dat . -d --compact                   bounded one-line JSON for scripts and agents
  $ dat . --html report.html             self-contained HTML report
  $ dat dist --save-baseline base.json   save the totals; later: dat compare base.json dist
`;

export function registerAnalyze(program: Command, ctx: Context): void {
    const command = program
        .command('analyze', { isDefault: true })
        .description('analyze a directory (the default command)')
        .argument('[directory]', 'directory to analyze', '.');
    addScanOptions(command);
    addReportOptions(command);
    addOutputOptions(command);
    addCompactOption(command);
    addFileReportOptions(command);
    command.addHelpText('after', EXAMPLES);
    command.action(async (directory: string, _options: unknown, cmd: Command) => {
        const cli = explicitOptions(cmd);
        applyLegacyLargeFiles(cli, (message) => ctx.warn(message));
        const target = ctx.resolvePath(directory);
        const { config } = await ctx.loadConfig(cli, target);
        const display = resolveDisplay(cli, config);
        const options = resolveAnalyzeOptions(cli, config);
        await checkOutputs(ctx, display);
        const result = await runAnalysis(ctx, target, options, display);
        await emit(ctx, result, display, listLimit(options.top));
        reportBudgets(ctx, result, display);
    });
}

export async function runAnalysis(
    ctx: Context,
    target: string,
    options: AnalyzeOptions,
    display: DisplaySettings,
    analyzer: (path: string, options: AnalyzeOptions) => Promise<AnalysisResult> = analyze
): Promise<AnalysisResult> {
    const progress = new ProgressLine(
        ctx.io.stderr,
        display.progress && ctx.io.stderr.isTTY === true,
        ctx.err,
        display.units
    );
    try {
        return await analyzer(target, {
            ...options,
            signal: ctx.io.signal,
            ...(progress.enabled ? { onProgress: (p) => progress.analysis(p) } : {}),
        });
    } finally {
        progress.clear();
    }
}

/** The files a run writes, with the name each error message uses. */
function outputFiles(
    ctx: Context,
    display: DisplaySettings
): { html?: string; csv?: string; baseline?: string; output?: string } {
    const today = new Date().toISOString().slice(0, 10);
    // HTML in a terminal is noise: write it to a file instead.
    const output =
        display.output ??
        (display.format === 'html' && ctx.io.stdout.isTTY
            ? `directory-analysis-${today}.html`
            : undefined);
    return {
        ...(display.html !== undefined
            ? { html: display.html === true ? `directory-analysis-${today}.html` : display.html }
            : {}),
        ...(display.csv !== undefined
            ? { csv: display.csv === true ? 'directory-analysis.csv' : display.csv }
            : {}),
        ...(display.baseline === undefined ? {} : { baseline: display.baseline }),
        ...(output === undefined ? {} : { output }),
    };
}

/** Fails before the scan when a report file can't be written, instead of after it. */
export async function checkOutputs(ctx: Context, display: DisplaySettings): Promise<void> {
    const files = outputFiles(ctx, display);
    const seen = new Map<string, string>();
    for (const [path, what] of [
        [files.html, 'the HTML report'],
        [files.csv, 'the CSV export'],
        [files.baseline, 'the baseline'],
        [files.output, 'the report'],
    ] as const) {
        if (path === undefined) continue;
        await ctx.checkOutput(path, what);
        // Written one after the other, the last file would replace the first.
        const absolute = ctx.resolvePath(path);
        const other = seen.get(absolute);
        if (other !== undefined) {
            throw new DatError(
                `Cannot write ${other} and ${what} to the same file, ${ctx.displayPath(absolute)}.`
            );
        }
        seen.set(absolute, what);
    }
}

export async function emit(
    ctx: Context,
    result: AnalysisResult,
    display: DisplaySettings,
    limit: number
): Promise<void> {
    const files = outputFiles(ctx, display);
    if (files.html) {
        const file = await ctx.writeFile(
            files.html,
            renderAnalysisHtml(result, { units: display.units }),
            'the HTML report'
        );
        ctx.info(
            `${ctx.err.green('✔')} HTML report written to ${ctx.displayPath(file)}`,
            display.quiet
        );
    }
    if (files.csv) {
        const file = await ctx.writeFile(files.csv, renderAnalysisCsv(result), 'the CSV export');
        ctx.info(`${ctx.err.green('✔')} CSV written to ${ctx.displayPath(file)}`, display.quiet);
    }
    if (files.baseline !== undefined) {
        await saveBaseline(ctx, files.baseline, result, display.quiet);
    }
    const output = files.output;

    const text = display.compact
        ? stringifyJson(compactAnalysis(result, { limit }))
        : renderAnalysisAs(display.format, result, {
              style: ctx.outputStyle(display.color, output !== undefined),
              units: display.units,
              width: terminalWidth(ctx.io),
              limit,
              types: display.types,
              extensions: display.extensions,
          });
    if (output) {
        const file = await ctx.writeFile(output, text);
        ctx.info(`${ctx.err.green('✔')} Report written to ${ctx.displayPath(file)}`, display.quiet);
    } else {
        await ctx.stdout(text.endsWith('\n') ? text : `${text}\n`);
    }
}

export function reportBudgets(
    ctx: Context,
    result: AnalysisResult,
    display: DisplaySettings
): void {
    const failed = result.budgets?.filter((b) => !b.passed) ?? [];
    if (failed.length === 0) return;
    ctx.exitCode = ExitCode.BudgetFailed;
    // Pretty output already shows budgets on the terminal; say it on stderr for every other case.
    if (display.format === 'pretty' && !display.output) return;
    for (const budget of failed) {
        const rule = escapeControl(budget.rule);
        ctx.io.stderr.write(
            `${ctx.err.red('budget failed')} ${rule} (${budgetCause(ctx, result, budget, display)})\n`
        );
    }
}

/** Failing folders of a pattern named on stderr; the JSON report lists all of them. */
const STDERR_FAILURES = 5;

/** Why a budget failed: its measured value, why its folder has no totals, or which folders failed. */
function budgetCause(
    ctx: Context,
    result: AnalysisResult,
    budget: BudgetResult,
    display: DisplaySettings
): string {
    const scope = budget.scope === undefined ? '' : escapeControl(budget.scope);
    if (budget.unmatched === 'missing') {
        const also = budget.skippedBy
            ? `, not scanned either: ${describeSkip(budget.skippedBy, escapeControl)}`
            : '';
        const similar =
            budget.similar === undefined
                ? ''
                : `; did you mean ${escapeControl(budget.similar)}?${also}`;
        return `folder not found: ${scope}${similar}`;
    }
    if (budget.unmatched === 'not-a-directory') {
        const skip = budget.skippedBy ? `; ${describeSkip(budget.skippedBy, escapeControl)}` : '';
        return `not a folder: ${scope}${skip}`;
    }
    if (budget.unmatched === 'not-scanned') {
        if (budget.skippedBy) {
            return `folder not scanned: ${describeSkip(budget.skippedBy, escapeControl)}`;
        }
        const path = ctx.displayPath(joinRelative(result.root, budget.scope!));
        return `folder not scanned; dat explain ${path} with the same options says why`;
    }
    if (budget.matched === 0) return `no folder matches ${escapeControl(budget.pattern ?? '')}`;
    const failures = budget.failures ?? [];
    if (budget.matched !== undefined && failures.length > 0) {
        const listed = failures
            .slice(0, STDERR_FAILURES)
            .map(
                (f) =>
                    `${escapeControl(f.path)} ${formatBudgetValue(budget, f.actual, display.units)}`
            );
        if (failures.length > STDERR_FAILURES) {
            listed.push(`and ${failures.length - STDERR_FAILURES} more`);
        }
        const of = `${failures.length} of ${budget.matched} ${budget.matched === 1 ? 'folder' : 'folders'}`;
        return `${of}: ${listed.join(', ')}`;
    }
    const counted =
        budget.measuredAt === undefined ? '' : `, counted as ${escapeControl(budget.measuredAt)}`;
    return `actual ${formatBudgetActual(budget, display.units)}${counted}`;
}

/** Items printed per list: the --top value, or 10 when the top lists are turned off. */
export function listLimit(top: number | undefined): number {
    return top !== undefined && top > 0 ? top : 10;
}
