import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/core/analyze.ts';
import { compare } from '../../src/core/compare.ts';
import { createStyle } from '../../src/format/style.ts';
import { escapeControlInLines, escapeControlKeepingWhitespace } from '../../src/format/text.ts';
import { renderAnalysisAs, renderComparisonAs } from '../../src/reporters/index.ts';
import { fixture, isWindows } from '../helpers/fixture.ts';
import { cli } from '../helpers/cli.ts';
import { assertValidReport } from '../helpers/report-schema.ts';

const ESC = '\u001b';
const COLOR = `evil${ESC}[31m.txt`;
const TITLE = `title${ESC}]0;pwned\u0007.log`;
const NEWLINE = 'new\nline.txt';
const BIDI = 'invoice\u202etxt.exe';
const C1 = 'c1\u009b31m.txt';
const EXTENSION = `file.b${ESC}n`;
const FOLDER = `dir${ESC}[2J`;
const NAMES = [COLOR, TITLE, NEWLINE, BIDI, C1, EXTENSION];

const options = {
    style: createStyle(false),
    units: 'iec',
    width: 200,
    limit: 50,
    types: true,
    extensions: true,
} as const;

async function hostileTree(): Promise<string> {
    return fixture({
        ...Object.fromEntries(NAMES.map((name) => [name, 'same content'])),
        [`${FOLDER}/inside.txt`]: 'x',
        [`empty${ESC}[1m`]: '',
        [`hollow${ESC}[1m`]: { dir: true },
    });
}

async function fullAnalysis(root: string) {
    return analyze(root, {
        largeFiles: '1',
        duplicates: true,
        empty: true,
        stale: '0s',
        tree: true,
    });
}

// Windows does not allow these characters in file names.
describe.skipIf(isWindows)('file names with control characters', () => {
    it.each(['pretty', 'markdown'] as const)(
        'are escaped in %s analysis reports',
        async (format) => {
            const root = await hostileTree();
            const text = renderAnalysisAs(format, await fullAnalysis(root), options);
            expect(escapeControlInLines(text)).toBe(text);
            expect(text).toContain('evil\\x1b[31m.txt');
            expect(text).toContain('new\\nline.txt');
            expect(text).toContain('invoice\\u202etxt.exe');
            expect(text).toContain('dir\\x1b[2J');
        }
    );

    it('cannot forge a report line', async () => {
        const root = await fixture({ 'a\n   999 GiB  forged.bin': 'x' });
        const text = renderAnalysisAs('pretty', await fullAnalysis(root), options);
        expect(text.split('\n').filter((line) => line.startsWith('   999 GiB'))).toEqual([]);
    });

    it('are escaped in CSV, apart from the whitespace it quotes', async () => {
        const root = await hostileTree();
        const text = renderAnalysisAs('csv', await fullAnalysis(root), options);
        expect(escapeControlKeepingWhitespace(text)).toBe(text);
        expect(text).toContain('evil\\x1b[31m.txt');
        expect(text).toContain('"new\nline.txt"');
    });

    it('stay exact in JSON, written without raw control characters', async () => {
        const root = await hostileTree();
        const result = await fullAnalysis(root);
        const text = renderAnalysisAs('json', result, options);
        expect(escapeControlInLines(text)).toBe(text);
        const parsed = JSON.parse(text) as typeof result;
        assertValidReport(parsed);
        const paths = parsed.largestFiles.map((file) => file.path);
        for (const name of NAMES) expect(paths).toContain(name);
    });

    it.each(['pretty', 'markdown'] as const)('are escaped in %s comparisons', async (format) => {
        const left = await fixture({ [`gone${ESC}[1m`]: 'x', [`both${ESC}[2m`]: 'x' });
        const right = await fixture({ [`new${ESC}[3m`]: 'x', [`both${ESC}[2m`]: 'changed' });
        const result = await compare(left, right, { top: 10 });
        const text = renderComparisonAs(format, result, options);
        expect(escapeControlInLines(text)).toBe(text);
        expect(text).toContain('gone\\x1b[1m');
        expect(text).toContain('new\\x1b[3m');
        expect(text).toContain('both\\x1b[2m');
    });

    it('are escaped by the CLI, in reports and in errors', async () => {
        const root = await hostileTree();
        const report = await cli([root, '--no-config', '-x', '--no-color', '-n', '20']);
        expect(report.code).toBe(0);
        expect(escapeControlInLines(report.stdout)).toBe(report.stdout);

        const missing = await cli([join(root, `missing${ESC}[31m`), '--no-config', '--no-color']);
        expect(missing.code).toBe(1);
        expect(missing.stderr).toContain('missing\\x1b[31m');
        expect(missing.stderr).not.toContain(ESC);
    });

    it('are escaped in folder budgets, and stay exact in JSON', async () => {
        const folder = `bad${ESC}]0;pwned\u0007\u202e`;
        const root = await fixture({ [`${folder}/in.txt`]: 'x' });
        const rule = `${folder}:files<1`;
        const missing = `gone\nline:files=0`;
        const pretty = await cli([root, '--no-config', '--no-color', '-b', rule, '-b', missing]);
        expect(pretty.code).toBe(2);
        expect(escapeControlInLines(pretty.stdout)).toBe(pretty.stdout);
        expect(pretty.stdout).toContain('bad\\x1b]0;pwned\\x07\\u202e:files<1');
        expect(pretty.stdout).toContain('gone\\nline:files=0');

        const result = await cli([root, '--no-config', '-j', '-b', rule, '-b', missing]);
        expect(result.code).toBe(2);
        expect(result.stderr).toContain(
            'budget failed bad\\x1b]0;pwned\\x07\\u202e:files<1 (actual 1)'
        );
        expect(result.stderr).toContain('(folder not found: gone\\nline)');
        expect(escapeControlInLines(result.stderr)).toBe(result.stderr);
        const budgets = JSON.parse(result.stdout).budgets as Array<{ scope: string }>;
        expect(budgets.map((b) => b.scope)).toEqual([folder, 'gone\nline']);

        const md = renderAnalysisAs(
            'markdown',
            await analyze(root, { budgets: [rule, missing] }),
            options
        );
        expect(escapeControlInLines(md)).toBe(md);
        expect(md).toContain('folder not found');

        // "[" starts a pattern class: an unclosed one is rejected, escaped too.
        const rejected = await cli([root, '--no-config', '-b', `dir${ESC}[2J:files<1`]);
        expect(rejected.code).toBe(1);
        expect(rejected.stderr).toMatch(/not a valid folder pattern/);
        expect(rejected.stderr).not.toContain(ESC);
    });

    it('are escaped in pattern failures, and stay exact in JSON', async () => {
        const root = await hostileTree();
        // "[[]" matches a literal "[", so a pattern can name the hostile folder.
        const rule = `dir${ESC}[[]2J:files<1`;
        const result = await cli([root, '--no-config', '-j', '-b', rule, '-b', '*:files<1']);
        expect(result.code).toBe(2);
        expect(escapeControlInLines(result.stderr)).toBe(result.stderr);
        expect(result.stderr).toContain('dir\\x1b[2J 1');
        const budgets = JSON.parse(result.stdout).budgets as Array<{
            matched: number;
            failures: Array<{ path: string }>;
        }>;
        expect(budgets[0]).toMatchObject({ matched: 1, failures: [{ path: FOLDER }] });
        expect(budgets[1]!.failures.map((f) => f.path)).toContain(FOLDER);

        const pretty = await cli([root, '--no-config', '--no-color', '-b', '*:files<1']);
        expect(pretty.code).toBe(2);
        expect(escapeControlInLines(pretty.stdout)).toBe(pretty.stdout);
        expect(pretty.stdout).toContain('dir\\x1b[2J');
        const md = renderAnalysisAs(
            'markdown',
            await analyze(root, { budgets: ['*:files<1'] }),
            options
        );
        expect(escapeControlInLines(md)).toBe(md);
        expect(md).toContain('dir\\x1b[2J');
    });

    it('are escaped when config warnings quote an untrusted config file', async () => {
        const root = await fixture({
            '.dir-analyzer.json': JSON.stringify({ [`bad${ESC}[31mkey`]: 1 }),
        });
        const result = await cli([root, '--json']);
        expect(result.stderr).toContain('bad\\x1b[31mkey');
        expect(result.stderr).not.toContain(ESC);
    });

    it('are escaped when reporting where a file was written', async () => {
        const root = await fixture({ [`dir${ESC}[1m/keep`]: 'x' });
        const cwd = join(root, `dir${ESC}[1m`);
        const report = await cli([cwd, '--no-config', '-o', join(cwd, `out${ESC}.txt`)]);
        expect(report.code).toBe(0);
        expect(report.stderr).toContain('written');
        expect(report.stderr).not.toContain(ESC);

        const compared = await cli(['compare', cwd, cwd, '--no-config', '-o', join(cwd, 'c.txt')], {
            cwd,
        });
        expect(compared.code).toBe(0);
        expect(compared.stderr).toContain('written');
        expect(compared.stderr).not.toContain(ESC);

        const init = await cli(['init', '--yes'], { cwd });
        expect(init.code).toBe(0);
        expect(init.stderr).toContain('Wrote');
        expect(init.stderr).not.toContain(ESC);
    });

    it('are escaped when the argument parser quotes bad input', async () => {
        for (const args of [
            ['.', `--nope${ESC}`],
            ['.', '--min-size', `x${ESC}`],
        ]) {
            const result = await cli(args);
            expect(result.code).toBe(1);
            expect(result.stderr).not.toContain(ESC);
        }
    });
    it('are escaped when dat watch says its root was removed', async () => {
        const root = join(await fixture({ [`${FOLDER}/a.txt`]: 'x' }), FOLDER);
        const controller = new AbortController();
        let errors = '';
        const running = cli(['watch', root, '--json', '--poll', '1'], {
            signal: controller.signal,
            onStdout: () => void rm(root, { recursive: true, force: true }),
            onStderr: (text) => {
                errors = text;
                if (text.includes('was removed')) controller.abort();
            },
        });
        const result = await running;
        expect(errors).toContain('dir\\x1b[2J');
        expect(escapeControlInLines(result.stderr)).toBe(result.stderr);
    }, 10_000);
    it('are escaped when dat explain -L lists a broken symbolic link', async () => {
        const root = await fixture({ [COLOR]: { symlink: 'missing' } });
        const result = await cli(['explain', '-L', '--no-config'], { cwd: root });
        expect(result.stdout).toContain('symbolic links to nothing (ENOENT)');
        expect(result.stdout).toContain('evil\\x1b[31m.txt');
        expect(escapeControlInLines(result.stdout)).toBe(result.stdout);
    });
});
