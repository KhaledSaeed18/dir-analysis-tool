import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { analyze, type AnalyzeOptions } from '../../src/core/analyze.ts';
import { explainPath } from '../../src/core/explain.ts';
import { LiveAnalysis } from '../../src/core/live.ts';
import { createStyle } from '../../src/format/style.ts';
import { escapeControlInLines } from '../../src/format/text.ts';
import { renderAnalysisAs } from '../../src/reporters/index.ts';
import type { AnalysisResult, BudgetResult } from '../../src/types.ts';
import { cli, json } from '../helpers/cli.ts';
import { fixture, isWindows } from '../helpers/fixture.ts';
import { assertValidReport } from '../helpers/report-schema.ts';

const render = {
    style: createStyle(false),
    units: 'iec',
    width: 200,
    limit: 10,
    types: false,
    extensions: false,
} as const;

function byScope(result: AnalysisResult, scope: string): BudgetResult {
    return result.budgets!.find((b) => b.scope === scope)!;
}

/** Whether this file system finds `PROBE` when the folder is `probe` (macOS and Windows defaults). */
const caseInsensitive = ((): boolean => {
    const probe = mkdtempSync(join(tmpdir(), 'dat-case-'));
    try {
        mkdirSync(join(probe, 'probe'));
        return existsSync(join(probe, 'PROBE'));
    } finally {
        rmSync(probe, { recursive: true, force: true });
    }
})();

describe('unmatched folder rules say why (Task 005)', () => {
    it('name the rule that skipped the folder, as dat explain does with the same options', async () => {
        const root = await fixture({
            '.git/HEAD': 'ref',
            '.gitignore': 'build/\n',
            'logs/l.txt': 'x',
            'build/b.txt': 'x',
            'node_modules/m/i.js': 'x',
            'a/b/c/f.txt': 'x',
            'src/s.ts': 'x',
        });
        const options: AnalyzeOptions = {
            exclude: ['logs/'],
            gitignore: true,
            maxDepth: 2,
            budgets: [
                'logs:size<1MB',
                'build:files<5',
                'node_modules:files<5',
                'a/b/c:files<5',
                'src:files<5',
                'src:files>5',
            ],
        };
        const result = await analyze(root, options);
        assertValidReport(JSON.parse(JSON.stringify(result)));
        for (const scope of ['logs', 'build', 'node_modules', 'a/b/c']) {
            const budget = byScope(result, scope);
            expect(budget.unmatched).toBe('not-scanned');
            const explained = await explainPath(root, scope, options);
            expect(budget.skippedBy).toEqual(explained.reason);
        }
        expect(byScope(result, 'logs').skippedBy).toMatchObject({ source: 'pattern', index: 0 });
        expect(byScope(result, 'build').skippedBy).toMatchObject({
            source: 'gitignore',
            file: '.gitignore',
            line: 1,
        });
        expect(byScope(result, 'node_modules').skippedBy!.source).toBe('default');
        expect(byScope(result, 'a/b/c').skippedBy).toMatchObject({ source: 'max-depth', limit: 2 });
        // Matched rules, passing or failing, gain nothing.
        for (const budget of result.budgets!.filter((b) => b.scope === 'src')) {
            expect(budget.skippedBy).toBeUndefined();
            expect(budget.similar).toBeUndefined();
        }

        const pretty = renderAnalysisAs('pretty', result, render);
        expect(pretty).toContain('folder not scanned: exclude pattern 1 logs/');
        expect(pretty).toContain('folder not scanned: .gitignore:1 build/');
        expect(pretty).toContain(
            'folder not scanned: default exclude node_modules (--all includes it)'
        );
        expect(pretty).toContain('folder not scanned: beyond --max-depth 2');
        const md = renderAnalysisAs('markdown', result, render);
        expect(md).toContain('folder not scanned: exclude pattern 1 `logs/`');
        const html = renderAnalysisAs('html', result, render);
        expect(html).toContain('folder not scanned: exclude pattern 1 <code>logs/</code>');

        const run = await cli([
            root,
            '--no-config',
            '-j',
            '-e',
            'logs/',
            '--gitignore',
            '--max-depth',
            '2',
            ...options.budgets!.flatMap((rule) => ['-b', rule]),
        ]);
        expect(run.code).toBe(2);
        expect(run.stderr).toContain(
            'budget failed logs:size<1MB (folder not scanned: exclude pattern 1 logs/)'
        );
        expect(run.stderr).toContain(
            'budget failed a/b/c:files<5 (folder not scanned: beyond --max-depth 2)'
        );
        expect(run.stderr).not.toContain('dat explain');
        expect(json<AnalysisResult>(run).budgets).toEqual(result.budgets);
    });

    it.skipIf(isWindows)('name a symbolic link that was not followed', async () => {
        // A link to a file stays a plain not-a-directory.
        const root = await fixture({
            'real/f.txt': 'x',
            link: { symlink: 'real' },
            file: { symlink: 'real/f.txt' },
        });
        const plain = await analyze(root, { budgets: ['file:files<5'] });
        expect(plain.budgets![0]).toMatchObject({ unmatched: 'not-a-directory' });
        expect(plain.budgets![0]!.skippedBy).toBeUndefined();
        const result = await analyze(root, { budgets: ['link:files<5'] });
        const budget = byScope(result, 'link');
        // Without -L a link isn't a folder to the scan; skippedBy says -L would follow it.
        expect(budget.unmatched).toBe('not-a-directory');
        expect(budget.skippedBy).toEqual((await explainPath(root, 'link')).reason);
        expect(budget.skippedBy!.source).toBe('symlink');
        expect(renderAnalysisAs('pretty', result, render)).toContain(
            'not a folder: symbolic link not followed (-L follows it)'
        );
    });

    it('suggest the scanned spelling when only the letter case differs', async () => {
        const root = await fixture({ 'dist/d.js': 'x', 'Packages/App/a.js': 'x' });
        const result = await analyze(root, {
            budgets: ['Dist:size<1MB', 'packages/app:files<5'],
        });
        assertValidReport(JSON.parse(JSON.stringify(result)));
        const dist = byScope(result, 'Dist');
        const app = byScope(result, 'packages/app');
        expect(dist.unmatched).toBe('missing');
        expect(app.unmatched).toBe('missing');
        // Folder rules match case-sensitively; the suggestion is the same on every OS.
        expect(dist.similar).toBe('dist');
        expect(app.similar).toBe('Packages/App');
        expect(dist.skippedBy).toBeUndefined();
    });

    it('suggest the spelling in every output', async () => {
        const root = await fixture({ 'dist/d.js': 'x' });
        const result = await analyze(root, { budgets: ['Dist:size<1MB'] });
        expect(renderAnalysisAs('pretty', result, render)).toContain(
            'folder not found (did you mean dist?)'
        );
        expect(renderAnalysisAs('markdown', result, render)).toContain(
            'folder not found (did you mean `dist`?)'
        );
        const run = await cli([root, '--no-config', '-j', '-b', 'Dist:size<1MB']);
        expect(run.stderr).toContain(
            'budget failed Dist:size<1MB (folder not found: Dist; did you mean dist?)'
        );
    });

    it('say why the suggested spelling was not scanned either (3.10)', async () => {
        const root = await fixture({ 'packages/web/dist/a.js': 'x' });
        const options: AnalyzeOptions = { maxDepth: 2, budgets: ['Packages/web/dist:size<5MB'] };
        const result = await analyze(root, options);
        assertValidReport(JSON.parse(JSON.stringify(result)));
        const budget = result.budgets![0]!;
        expect(budget).toMatchObject({ unmatched: 'missing', similar: 'packages/web/dist' });
        expect(budget.skippedBy).toEqual(
            (await explainPath(root, 'packages/web/dist', options)).reason
        );
        expect(budget.skippedBy).toMatchObject({ source: 'max-depth', at: 'packages/web/dist' });
        expect(renderAnalysisAs('pretty', result, render)).toContain(
            'folder not found (did you mean packages/web/dist? not scanned either: beyond --max-depth 2)'
        );
        const run = await cli([
            root,
            '--no-config',
            '-j',
            '--max-depth',
            '2',
            '-b',
            'Packages/web/dist:size<5MB',
        ]);
        expect(run.stderr).toContain(
            '(folder not found: Packages/web/dist; did you mean packages/web/dist?, not scanned either: beyond --max-depth 2)'
        );
    });

    it.skipIf(caseInsensitive)('suggest nothing when several spellings match', async () => {
        const root = await fixture({ 'Dist/a.js': 'x', 'DIST/b.js': 'x' });
        const result = await analyze(root, { budgets: ['dist:files<5'] });
        expect(result.budgets![0]).toMatchObject({ unmatched: 'missing' });
        expect(result.budgets![0]!.similar).toBeUndefined();
    });

    it('keep missing and not-a-directory without details', async () => {
        const root = await fixture({ 'top.txt': 'x', 'src/a.ts': 'x' });
        const result = await analyze(root, { budgets: ['nope:files<1', 'top.txt:files<1'] });
        expect(result.budgets!.map((b) => [b.unmatched, b.skippedBy, b.similar])).toEqual([
            ['missing', undefined, undefined],
            ['not-a-directory', undefined, undefined],
        ]);
    });

    it('give the same reasons in watch mode as in a full scan', async () => {
        const root = await fixture({ 'logs/l.txt': 'x', 'dist/d.js': 'x' });
        const options: AnalyzeOptions = {
            exclude: ['logs/'],
            budgets: ['logs:size<1MB', 'Dist:size<1MB'],
        };
        const created = await LiveAnalysis.create(root, options);
        const watched = created!.update.result;
        const full = await analyze(root, options);
        expect(watched.budgets).toEqual(full.budgets);
        expect(byScope(watched, 'logs').skippedBy!.source).toBe('pattern');
    });
});

describe('dat init budgets with digit-grouping commas', () => {
    function answers(...lines: string[]): PassThrough {
        const stdin = new PassThrough();
        for (const line of lines) stdin.write(`${line}\n`);
        stdin.end();
        return stdin;
    }

    it.each([
        ['files<10,000, size<=1GB', ['files<10,000', 'size<=1GB']],
        ['size<1MB,duplicates=0', ['size<1MB', 'duplicates=0']],
        ['files<1,000,000', ['files<1,000,000']],
    ])('keeps %s as written', async (answer, rules) => {
        const root = await fixture({});
        const result = await cli(['init', root], {
            stdinTTY: true,
            stdin: answers('', '', '', '', '', answer),
        });
        expect(result.code).toBe(0);
        const config = JSON.parse(await readFile(join(root, '.dir-analyzer.json'), 'utf8')) as {
            budgets?: string[];
        };
        expect(config.budgets).toEqual(rules);
    });

    it('still rejects an invalid piece', async () => {
        const root = await fixture({});
        const result = await cli(['init', root], {
            stdinTTY: true,
            stdin: answers('', '', '', '', '', 'files<10,000, nope', 'files<10'),
        });
        expect(result.code).toBe(0);
        expect(result.stdout).toMatch(/Invalid budget "nope"/);
    });
});

describe('the Budgets column', () => {
    it('fits rules up to 48 characters, and gives longer ones one space', async () => {
        const root = await fixture({ 'packages/web/dist/a.js': 'x' });
        const long = 'packages/*/dist/assets/images:largest<=500kB'; // 44 characters
        const result = await analyze(root, { budgets: ['size<1MB', long] });
        const rows = renderAnalysisAs('pretty', result, render)
            .split('\n')
            .filter((line) => /^ {3}[✔✘] /.test(line));
        expect(rows).toHaveLength(2);
        // Both outcomes start one space after the 44-character column.
        expect(rows.map((row) => row.slice(5 + long.length))).toEqual([
            expect.stringMatching(/^ actual/),
            expect.stringMatching(/^ no folder matches/),
        ]);

        const huge = `${'very-long-folder-name/'.repeat(3)}*:files<100`;
        const wide = await analyze(root, { budgets: ['size<1MB', huge] });
        const text = renderAnalysisAs('pretty', wide, render);
        expect(text).toContain(`${huge} no folder matches`);
        expect(text).toContain(`size<1MB${' '.repeat(48 - 'size<1MB'.length)} actual`);
    });
});

// Windows does not allow these characters in file names.
describe.skipIf(isWindows)('hostile names in the reasons', () => {
    const ESC = '\u001b';
    it('are escaped in every output and exact in JSON', async () => {
        const evil = `Ev${ESC}]0;x\u0007il\u202e`;
        const root = await fixture({
            '.git/HEAD': 'ref',
            '.gitignore': `${evil}/\n`,
            [`${evil}/f.txt`]: 'x',
            [`low${ESC}]0;x\u0007/g.txt`]: 'x',
        });
        const rules = [`${evil}:files<5`, `LOW${ESC}]0;x\u0007:files<5`];
        const result = await analyze(root, { gitignore: true, budgets: rules });
        expect(result.budgets![0]!.skippedBy).toMatchObject({ rule: `${evil}/` });
        expect(result.budgets![1]!.similar).toBe(`low${ESC}]0;x\u0007`);
        for (const format of ['pretty', 'markdown'] as const) {
            const text = renderAnalysisAs(format, result, render);
            expect(escapeControlInLines(text)).toBe(text);
            expect(text).toContain('Ev\\x1b]0;x\\x07il\\u202e');
        }
        const html = renderAnalysisAs('html', result, render);
        expect(html).not.toMatch(/<code>[^<]*<script/);
        const run = await cli([
            root,
            '--no-config',
            '--gitignore',
            '-j',
            ...rules.flatMap((r) => ['-b', r]),
        ]);
        expect(run.code).toBe(2);
        expect(escapeControlInLines(run.stderr)).toBe(run.stderr);
        expect(run.stderr).toContain('Ev\\x1b]0;x\\x07il\\u202e/');
        expect(json<AnalysisResult>(run).budgets![0]!.skippedBy!.rule).toBe(`${evil}/`);
    });
});

// Windows needs privileges for symbolic links.
describe.skipIf(isWindows)('folder rules on followed links (3.10)', () => {
    it('measure the folder the scan entered under its real path', async () => {
        const root = await fixture({
            'real/a.txt': 'x',
            'real/sub/b.txt': 'x',
            link: { symlink: 'real' },
        });
        const result = await analyze(root, {
            followSymlinks: true,
            budgets: ['link:files<5', 'link:files<1', 'link/sub:files=1', 'real:files<5'],
        });
        assertValidReport(JSON.parse(JSON.stringify(result)));
        expect(
            result.budgets!.map((b) => [b.scope, b.actual, b.passed, b.measuredAt, b.unmatched])
        ).toEqual([
            ['link', 2, true, 'real', undefined],
            ['link', 2, false, 'real', undefined],
            ['link/sub', 1, true, 'real/sub', undefined],
            ['real', 2, true, undefined, undefined],
        ]);
        expect(renderAnalysisAs('pretty', result, render)).toContain('actual 2 (counted as real)');
        expect(renderAnalysisAs('markdown', result, render)).toContain('2 (counted as `real`)');
        expect(renderAnalysisAs('html', result, render)).toContain(
            'actual 2 (counted as <code>real</code>)'
        );
        const run = await cli([root, '--no-config', '-j', '-L', '-b', 'link:files<1']);
        expect(run.code).toBe(2);
        expect(run.stderr).toContain('budget failed link:files<1 (actual 2, counted as real)');
    });

    it('measure a later link under the link that sorts first', async () => {
        const root = await fixture({
            'real/a.txt': 'x',
            a: { symlink: 'real' },
            b: { symlink: 'real' },
        });
        const result = await analyze(root, {
            followSymlinks: true,
            exclude: ['real/'],
            budgets: ['a:files=1', 'b:files=1'],
        });
        expect(result.budgets!.map((b) => [b.scope, b.passed, b.measuredAt])).toEqual([
            ['a', true, undefined],
            ['b', true, 'a'],
        ]);
    });

    it('still fail a link beyond --max-depth, and a link without -L', async () => {
        const root = await fixture({ 'real/a.txt': 'x', 'x/link': { symlink: '../real' } });
        // real/ excluded: the folder is reachable only through the too-deep link.
        const deep = await analyze(root, {
            followSymlinks: true,
            exclude: ['real/'],
            maxDepth: 1,
            budgets: ['x/link:files<5'],
        });
        expect(deep.budgets![0]).toMatchObject({ unmatched: 'not-scanned' });
        expect(deep.budgets![0]!.measuredAt).toBeUndefined();
        expect(deep.budgets![0]!.skippedBy!.source).toBe('max-depth');
        const plain = await analyze(root, { budgets: ['x/link:files<5'] });
        expect(plain.budgets![0]).toMatchObject({ unmatched: 'not-a-directory' });
        expect(plain.budgets![0]!.skippedBy!.source).toBe('symlink');
    });

    it('suggest the spelling of a link instead of measuring through it', async () => {
        const root = await fixture({ 'real/a.txt': 'x', link: { symlink: 'real' } });
        const result = await analyze(root, { followSymlinks: true, budgets: ['Link:files<5'] });
        expect(result.budgets![0]).toMatchObject({ unmatched: 'missing', similar: 'link' });
        expect(result.budgets![0]!.measuredAt).toBeUndefined();
    });

    it('escape a hostile measuredAt everywhere, and keep it exact in JSON', async () => {
        const ESC = '\u001b';
        const real = `re${ESC}]0;x\u0007al\u202e`;
        const root = await fixture({ [`${real}/a.txt`]: 'x', link: { symlink: real } });
        const result = await analyze(root, { followSymlinks: true, budgets: ['link:files<1'] });
        expect(result.budgets![0]!.measuredAt).toBe(real);
        for (const format of ['pretty', 'markdown'] as const) {
            const text = renderAnalysisAs(format, result, render);
            expect(escapeControlInLines(text)).toBe(text);
        }
        expect(renderAnalysisAs('html', result, render)).toContain('(counted as <code>re');
        const run = await cli([root, '--no-config', '-j', '-L', '-b', 'link:files<1']);
        expect(escapeControlInLines(run.stderr)).toBe(run.stderr);
        expect(run.stderr).toContain('counted as re\\x1b]0;x\\x07al\\u202e');
    });
});
