import { Option, type Command } from '../command.ts';
import { compactBaselineComparison, compactComparison } from '../../core/compact.ts';
import { compare, type CompareOptions } from '../../core/compare.ts';
import { stringifyJson } from '../../format/text.ts';
import {
    renderBaselineComparisonAs,
    renderComparisonAs,
    type RenderOptions,
} from '../../reporters/index.ts';
import { compareWithBaselines, isBaselineFile } from '../baselines.ts';
import type { Context } from '../context.ts';
import { terminalWidth } from '../io.ts';
import { listLimit, runAnalysis } from './analyze.ts';
import {
    addCompactOption,
    addOutputOptions,
    addScanOptions,
    explicitOptions,
    integer,
    read,
    resolveDisplay,
    resolveScanSettings,
    type DisplaySettings,
} from '../options.ts';
import { ProgressLine } from '../progress.ts';
import { formatCount } from '../../format/text.ts';
import type { ComparisonResult } from '../../types.ts';

const EXAMPLES = `
Examples:
  $ dat compare dist-before dist-after       what changed between two builds
  $ dat compare ./a ./b --content            also detect same-size content changes
  $ dat compare old new -f markdown          a table for a pull request comment
  $ dat compare old new --json | jq .delta
  $ dat compare old new --compact            bounded one-line JSON for scripts and agents
  $ dat compare base.json dist               totals since dat dist --save-baseline base.json
`;

export function registerCompare(program: Command, ctx: Context): void {
    const command = program
        .command('compare')
        .description('compare two directories, or the totals of one with a saved baseline')
        .argument('<left>', 'the directory to compare from, or a file from --save-baseline')
        .argument('<right>', 'the directory (or saved baseline) to compare with it');
    addScanOptions(command);
    command
        .addOption(
            new Option('--content', 'compare same-size files by content, byte by byte').helpGroup(
                'Report options:'
            )
        )
        .addOption(
            new Option(
                '-n, --top <n>',
                'items per list (default: 10; 0 lists none); JSON and CSV list every file, --compact cuts them to this many (10 with 0)'
            )
                .argParser(integer(0))
                .helpGroup('Report options:')
        );
    addOutputOptions(command, ['pretty', 'json', 'markdown', 'csv']);
    addCompactOption(command);
    command.addHelpText('after', EXAMPLES);
    command.action(async (left: string, right: string, _options: unknown, cmd: Command) => {
        const cli = explicitOptions(cmd);
        const { config } = await ctx.loadConfig(cli, ctx.io.cwd);
        const display = resolveDisplay(cli, config);
        const top = read.number(cli['top']) ?? config.top;
        if (display.output !== undefined) await ctx.checkOutput(display.output);
        const render: RenderOptions = {
            style: ctx.outputStyle(display.color, display.output !== undefined),
            units: display.units,
            width: terminalWidth(ctx.io),
            limit: top ?? 10,
            types: display.types,
            extensions: false,
        };

        const paths = [ctx.resolvePath(left), ctx.resolvePath(right)] as const;
        const saved = [await isBaselineFile(paths[0]), await isBaselineFile(paths[1])] as const;
        let text: string;
        if (saved[0] || saved[1]) {
            const result = await compareWithBaselines(
                ctx,
                paths,
                saved,
                cli,
                (directory, options) => runAnalysis(ctx, directory, options, display)
            );
            text = display.compact
                ? stringifyJson(compactBaselineComparison(result, { limit: listLimit(top) }))
                : renderBaselineComparisonAs(display.format, result, render);
        } else {
            const result = await compareDirectories(ctx, paths, display, {
                ...resolveScanSettings(cli, config),
                content: cli['content'] === true,
                top: top ?? 10,
            });
            text = display.compact
                ? stringifyJson(compactComparison(result, { limit: listLimit(top) }))
                : renderComparisonAs(display.format, result, render);
        }
        if (display.output) {
            const file = await ctx.writeFile(display.output, text);
            ctx.info(
                `${ctx.err.green('✔')} Comparison written to ${ctx.displayPath(file)}`,
                display.quiet
            );
        } else {
            await ctx.stdout(text.endsWith('\n') ? text : `${text}\n`);
        }
    });
}

async function compareDirectories(
    ctx: Context,
    [left, right]: readonly [string, string],
    display: DisplaySettings,
    options: CompareOptions
): Promise<ComparisonResult> {
    const progress = new ProgressLine(
        ctx.io.stderr,
        display.progress && ctx.io.stderr.isTTY === true,
        ctx.err,
        display.units
    );
    try {
        return await compare(left, right, {
            ...options,
            signal: ctx.io.signal,
            ...(progress.enabled
                ? {
                      onProgress: (p) =>
                          progress.update(
                              p.phase === 'scan'
                                  ? `Scanning · ${formatCount(p.files)} files`
                                  : `Comparing contents · ${formatCount(p.files)} of ${formatCount(p.total ?? 0)}`
                          ),
                  }
                : {}),
        });
    } finally {
        progress.clear();
    }
}
