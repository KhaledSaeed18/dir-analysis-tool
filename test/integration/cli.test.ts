import { execFile, spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { AnalysisResult, ComparisonResult } from '../../src/types.ts';
import { VERSION } from '../../src/version.ts';
import { cli, json } from '../helpers/cli.ts';
import { bytes, fixture } from '../helpers/fixture.ts';

const exec = promisify(execFile);

describe('dat (analyze)', () => {
    it('is the default command and prints a readable report', async () => {
        const root = await fixture({ 'a.txt': 'hello', 'src/b.ts': 'x' });
        const result = await cli([root]);
        expect(result.code).toBe(0);
        expect(result.stdout).toContain('Files     2');
        expect(result.stdout).toContain('Largest files');
        expect(result.stdout).not.toContain('\u001B[');
        expect(result.stderr).toBe('');
    });

    it('prints clean JSON on stdout and nothing else (v2 mixed in other text)', async () => {
        const root = await fixture({ 'a.txt': 'hello', 'b.txt': 'hello' });
        const csv = join(root, 'out.csv');
        const result = await cli([root, '--json', '-d', '--csv', csv], { cwd: root });
        expect(result.code).toBe(0);
        const data = json<AnalysisResult>(result);
        expect(data.summary.files).toBe(2);
        expect(data.duplicates?.count).toBe(1);
        expect(data.tree).toBeUndefined(); // only with --tree
        expect(result.stderr).toContain('CSV written');
        expect(await readFile(csv, 'utf8')).toContain('duplicate,');
    });

    it('does not let -l swallow the directory argument', async () => {
        const root = await fixture({ 'big.bin': bytes(2048) });
        const result = await cli(['-l', root, '--json']);
        expect(json<AnalysisResult>(result).largeFiles?.threshold).toBe(100 * 1024 * 1024);
        const sized = await cli(['-l', '1k', root, '--json']);
        expect(json<AnalysisResult>(sized).largeFiles?.count).toBe(1);
    });

    it('reads a bare --large-files number as MiB, like v2', async () => {
        const root = await fixture({ 'big.bin': bytes(2 * 1024 * 1024), 'small.bin': bytes(10) });
        const result = await cli([root, '-l', '1', '--json']);
        expect(json<AnalysisResult>(result).largeFiles).toMatchObject({
            threshold: 1024 * 1024,
            count: 1,
        });
        expect(result.stderr).toContain('read as 1 MiB');
    });

    it('reports a bare number after --stale as a missing unit, not as a date in 2001 (#17)', async () => {
        const root = await fixture({ 'photos/a.jpg': 'x' });
        const result = await cli(['--stale', '12', 'photos', '--no-config'], { cwd: root });
        expect(result.code).toBe(1);
        expect(result.stderr).toMatch(/needs a unit.*12mo/);
        expect(result.stdout).toBe('');
    });

    it('reads a folder named like a number after --stale as the directory', async () => {
        const root = await fixture({ '2024/a.txt': 'x' });
        const result = await cli(['--stale', '2024', '--json', '--no-config'], { cwd: root });
        const report = json<AnalysisResult>(result);
        expect(report.root).toBe(join(root, '2024'));
        // The default age of one year, not 2024-01-01.
        const staleBefore = Date.parse(report.staleFiles!.modifiedBefore);
        expect(Math.abs(Date.now() - staleBefore - 31_556_952_000)).toBeLessThan(60_000);
    });

    it('reads a config largeFiles number as bytes, and warns when it looks like MiB (#23)', async () => {
        const root = await fixture({ '.dir-analyzer.json': '{"largeFiles":15}', 'a.txt': 'x' });
        const result = await cli([root, '--json']);
        expect(json<AnalysisResult>(result).largeFiles?.threshold).toBe(15);
        expect(result.stderr).toMatch(/warning .*"largeFiles": 15 is 15 bytes/);
        const flag = await cli([root, '-l', '15', '--no-config', '--json']);
        expect(json<AnalysisResult>(flag).largeFiles?.threshold).toBe(15 * 1024 ** 2);
    });

    it('still reads a v2 "maxDepth": -1 as unlimited, with a deprecation warning (#24)', async () => {
        const root = await fixture({ '.dir-analyzer.json': '{"maxDepth":-1}', 'a/b/c/d.txt': 'x' });
        const result = await cli([root, '--json']);
        expect(result.code).toBe(0);
        expect(json<AnalysisResult>(result).summary.files).toBe(2);
        expect(result.stderr).toMatch(/warning .*"maxDepth": -1 is deprecated/);
    });

    it('rejects a config date without a unit (#17)', async () => {
        const root = await fixture({ '.dir-analyzer.json': '{"stale":"12"}', 'a.txt': 'x' });
        const result = await cli([root]);
        expect(result.code).toBe(1);
        expect(result.stderr).toMatch(/"stale" is invalid: .*needs a unit/);
    });

    it('applies file exclusions (broken in v2)', async () => {
        const root = await fixture({ 'a.log': 'x', 'b.txt': 'x', 'logs/c.log': 'x' });
        const result = await cli([root, '-e', '*.log', '--json']);
        expect(json<AnalysisResult>(result).summary.files).toBe(1);
    });

    it.each([
        ['--top', 'abc'],
        ['--top', '-1'],
        ['-l', '5 parsecs'],
        ['--min-size', 'big'],
        ['--newer-than', 'whenever'],
        ['--older-than', '12'],
        ['--older-than', 'March 7'],
        ['--older-than', '2024-1-5'],
        ['--stale', '0'],
        ['--budget', 'speed<1'],
        ['--format', 'xml'],
        ['--unknown-flag'],
    ])(
        'rejects %s %s instead of ignoring it (v2 ignored bad values)',
        async (...args: string[]) => {
            const root = await fixture({ a: 'x' });
            const result = await cli([root, ...args]);
            expect(result.code).toBe(1);
            expect(result.stderr).toMatch(/error/i);
            expect(result.stdout).toBe('');
        }
    );

    it('keeps the last value of a repeated numeric option (v2 used it as a radix)', async () => {
        const root = await fixture({
            a: 'a',
            b: 'bb',
            c: 'ccc',
            d: 'dddd',
            e: 'eeeee',
            f: 'ffffff',
        });
        const result = await cli([root, '--top', '3', '--top', '5', '--json']);
        expect(json<AnalysisResult>(result).largestFiles).toHaveLength(5);
    });

    it('fails with a clear message for a missing directory', async () => {
        const result = await cli(['/definitely/not/here']);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('No such directory');
    });

    it('exits with code 2 when a budget fails, and says why on stderr', async () => {
        const root = await fixture({ 'a.bin': bytes(4096) });
        const pass = await cli([root, '-b', 'size<=1MB', '--json']);
        expect(pass.code).toBe(0);
        const fail = await cli([root, '-b', 'size<1k', '-b', 'files<10', '--json']);
        expect(fail.code).toBe(2);
        expect(fail.stderr).toContain('budget failed size<1k (actual 4 KiB)');
        expect(json<AnalysisResult>(fail).budgets).toHaveLength(2);
        const pretty = await cli([root, '-b', 'size<1k']);
        expect(pretty.code).toBe(2);
        expect(pretty.stdout).toContain('Budgets');
    });

    it('checks folder budgets, and says which folder failed and why', async () => {
        const root = await fixture({
            'dist/a.bin': bytes(4096),
            'docs/x.md': 'x',
            'logs/a.log': 'x',
            'top.txt': 'x',
            '.dir-analyzer.json': JSON.stringify({ budgets: ['docs:files=1', 'size<1MB'] }),
        });
        const pass = await cli([root, '-b', 'dist:size<=4KiB', '--json']);
        expect(pass.code).toBe(0);
        expect(json<AnalysisResult>(pass).budgets?.map((b) => b.rule)).toEqual([
            'docs:files=1',
            'size<1MB',
            'dist:size<=4KiB',
        ]);

        const fail = await cli(
            [
                root,
                '-e',
                'logs/',
                '-b',
                'dist:size<4k',
                '-b',
                'nope:files=0',
                '-b',
                'top.txt:files=1',
                '-b',
                'logs:size<1MB',
                '--json',
            ],
            { cwd: root }
        );
        expect(fail.code).toBe(2);
        expect(fail.stderr).toContain('budget failed dist:size<4k (actual 4 KiB)');
        expect(fail.stderr).toContain('budget failed nope:files=0 (folder not found: nope)');
        expect(fail.stderr).toContain('budget failed top.txt:files=1 (not a folder: top.txt)');
        expect(fail.stderr).toContain(
            'budget failed logs:size<1MB (folder not scanned: exclude pattern 1 logs/)'
        );
        const budgets = json<AnalysisResult>(fail).budgets!;
        expect(budgets.map((b) => [b.scope, b.unmatched, b.passed])).toEqual([
            ['docs', undefined, true],
            [undefined, undefined, true],
            ['dist', undefined, false],
            ['nope', 'missing', false],
            ['top.txt', 'not-a-directory', false],
            ['logs', 'not-scanned', false],
        ]);
        expect(budgets[5]!.skippedBy).toMatchObject({ source: 'pattern', rule: 'logs/', index: 0 });
        expect(
            budgets.slice(0, 5).every((b) => b.skippedBy === undefined && b.similar === undefined)
        ).toBe(true);

        const pretty = await cli([root, '-b', 'nope:size<1', '--no-color']);
        expect(pretty.code).toBe(2);
        expect(pretty.stdout).toMatch(/nope:size<1\s+folder not found/);
        expect(pretty.stderr).toBe('');
    });

    it('checks pattern budgets, and names the folders that failed', async () => {
        const files: Record<string, Buffer | string> = {};
        for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
            files[`packages/${name}/dist/x.js`] = bytes(name === 'a' ? 100 : 4096);
        }
        files['.dir-analyzer.json'] = JSON.stringify({ budgets: ['packages/*/dist:files=1'] });
        const root = await fixture(files);
        const pass = await cli([root, '-b', 'packages/*/dist:size<=4KiB', '--json']);
        expect(pass.code).toBe(0);
        expect(json<AnalysisResult>(pass).budgets?.map((b) => b.matched)).toEqual([7, 7]);

        const fail = await cli([
            root,
            '-b',
            'packages/*/dist:size<1k',
            '-b',
            'apps/*:size<1',
            '-b',
            'packages/a/dist:largest<1k',
            '--json',
        ]);
        expect(fail.code).toBe(2);
        expect(fail.stderr).toContain(
            'budget failed packages/*/dist:size<1k (6 of 7 folders: packages/b/dist 4 KiB, packages/c/dist 4 KiB, packages/d/dist 4 KiB, packages/e/dist 4 KiB, packages/f/dist 4 KiB, and 1 more)'
        );
        expect(fail.stderr).toContain('budget failed apps/*:size<1 (no folder matches apps/*)');
        expect(fail.stderr).not.toContain('largest');
        const budgets = json<AnalysisResult>(fail).budgets!;
        expect(budgets[1]).toMatchObject({ pattern: 'packages/*/dist', matched: 7 });
        expect(budgets[1]!.failures).toHaveLength(6);

        const pretty = await cli([root, '-b', 'packages/*/dist:size<1k', '-n', '2', '--no-color']);
        expect(pretty.code).toBe(2);
        expect(pretty.stdout).toMatch(/packages\/\*\/dist:size<1k\s+6 of 7 folders failed/);
        expect(pretty.stdout).toMatch(/packages\/b\/dist\s+actual 4 KiB/);
        expect(pretty.stdout).toContain('… 4 more');
        expect(pretty.stdout).not.toContain('packages/d/dist');
    });

    it.each([
        ['/abs:size<1', /must be relative/],
        ['a/[b:size<1', /not a valid folder pattern/],
        ['dist:duplicates=0', /can't be scoped/],
    ])('rejects the folder budget %s with exit code 1', async (rule, message) => {
        const root = await fixture({ a: 'x' });
        const result = await cli([root, '-b', rule]);
        expect(result.code).toBe(1);
        expect(result.stderr).toMatch(message);
        expect(result.stdout).toBe('');
    });

    it('rejects a folder budget in a config file with exit code 1', async () => {
        const root = await fixture({
            '.dir-analyzer.json': JSON.stringify({ budgets: ['../up:size<1'] }),
        });
        const result = await cli([root, '--json']);
        expect(result.code).toBe(1);
        expect(result.stderr).toMatch(/inside the analyzed directory/);
    });

    it('writes reports to files', async () => {
        const root = await fixture({ 'a.txt': 'x' });
        const result = await cli(
            [root, '-o', 'reports/out.md', '-f', 'markdown', '--html', 'report.html'],
            { cwd: root }
        );
        expect(result.code).toBe(0);
        expect(result.stdout).toBe('');
        expect(await readFile(join(root, 'reports', 'out.md'), 'utf8')).toMatch(
            /^## Directory analysis/
        );
        expect(await readFile(join(root, 'report.html'), 'utf8')).toMatch(/^<!doctype html>/);
        expect(result.stderr).toContain('report.html');
        const quiet = await cli([root, '-q', '-o', 'q.json', '-f', 'json'], { cwd: root });
        expect(quiet.stderr).toBe('');
    });

    it('writes HTML to a file instead of a terminal', async () => {
        const root = await fixture({ 'a.txt': 'x' });
        const result = await cli([root, '-f', 'html'], { cwd: root, tty: true });
        expect(result.stdout).toBe('');
        expect(result.stderr).toMatch(
            /Report written to directory-analysis-\d{4}-\d{2}-\d{2}\.html/
        );
        const piped = await cli([root, '-f', 'html'], { cwd: root });
        expect(piped.stdout).toMatch(/^<!doctype html>/);
    });

    it('shows a progress line only on an interactive stderr', async () => {
        const root = await fixture({ 'a.txt': 'x' });
        const tty = await cli([root, '--json'], { tty: true, env: { NO_COLOR: '1' } });
        expect(() => json(tty)).not.toThrow();
        const none = await cli([root, '--json', '--no-progress'], { tty: true });
        expect(none.stderr).toBe('');
    });

    it('colors output only when asked or when the terminal supports it', async () => {
        const root = await fixture({ 'a.txt': 'x' });
        expect((await cli([root, '--color'])).stdout).toContain('\u001B[');
        expect(
            (
                await cli([root], {
                    tty: true,
                    env: { NO_COLOR: undefined, FORCE_COLOR: undefined, TERM: 'xterm' },
                })
            ).stdout
        ).toContain('\u001B[');
        expect(
            (await cli([root, '--no-color'], { tty: true, env: { NO_COLOR: undefined } })).stdout
        ).not.toContain('\u001B[');
    });
});

describe('configuration', () => {
    it('discovers config from the analyzed directory and lets flags win', async () => {
        const root = await fixture({
            '.dir-analyzer.json': JSON.stringify({ top: 1, exclude: ['*.log'], duplicates: true }),
            'a.txt': 'aaa',
            'b.txt': 'bb',
            'c.log': 'c',
        });
        const fromConfig = json<AnalysisResult>(await cli([root, '--json']));
        expect(fromConfig.largestFiles).toHaveLength(1);
        expect(fromConfig.duplicates).toBeDefined();
        expect(fromConfig.summary.files).toBe(3); // a, b, and the config file itself
        const overridden = json<AnalysisResult>(
            await cli([root, '--json', '--top', '2', '--no-duplicates'])
        );
        expect(overridden.largestFiles).toHaveLength(2);
        expect(overridden.duplicates).toBeUndefined();
        const ignored = json<AnalysisResult>(await cli([root, '--json', '--no-config']));
        expect(ignored.summary.files).toBe(4);
    });

    it('loads an explicit config file (broken in v2)', async () => {
        const root = await fixture({
            'x.txt': 'x',
            'y.txt': 'yy',
            'conf/custom.json': JSON.stringify({ top: 1 }),
        });
        const result = await cli([root, '-c', join(root, 'conf', 'custom.json'), '--json']);
        expect(json<AnalysisResult>(result).largestFiles).toHaveLength(1);
    });

    it('warns about legacy keys and rejects invalid files', async () => {
        const root = await fixture({
            '.dir-analyzer.json': JSON.stringify({ topN: 1 }),
            a: 'a',
            b: 'b',
        });
        const legacy = await cli([root, '--json']);
        expect(legacy.code).toBe(0);
        expect(legacy.stderr).toContain('"topN" is deprecated; use "top" instead');
        await writeFile(join(root, '.dir-analyzer.json'), JSON.stringify({ top: 'lots' }));
        const invalid = await cli([root]);
        expect(invalid.code).toBe(1);
        expect(invalid.stderr).toContain('"top" must be an integer');
    });
});

describe('dat compare', () => {
    it('compares two directories', async () => {
        const root = await fixture({ 'a/x.txt': 'x', 'b/x.txt': 'xx', 'b/y.txt': 'y' });
        const result = await cli(['compare', 'a', 'b', '--json'], { cwd: root });
        expect(result.code).toBe(0);
        const data = json<ComparisonResult>(result);
        expect(data.added.count).toBe(1);
        expect(data.changed.count).toBe(1);
        const pretty = await cli(['compare', 'a', 'b', '--content', '-n', '1'], { cwd: root });
        expect(pretty.stdout).toContain('Added');
        const md = await cli(['compare', 'a', 'b', '-f', 'markdown', '-o', 'diff.md'], {
            cwd: root,
        });
        expect(md.code).toBe(0);
        expect(await readFile(join(root, 'diff.md'), 'utf8')).toContain('## Directory comparison');
        const bad = await cli(['compare', 'a', 'b', '-f', 'html'], { cwd: root });
        expect(bad.code).toBe(1);
    });
});

describe('dat init', () => {
    it('writes a starter config with --yes and refuses to overwrite without --force', async () => {
        const root = await fixture({});
        const first = await cli(['init', root, '--yes']);
        expect(first.code).toBe(0);
        const config = JSON.parse(
            await readFile(join(root, '.dir-analyzer.json'), 'utf8')
        ) as Record<string, unknown>;
        expect(config['$schema']).toContain('schema.json');
        const again = await cli(['init', root, '--yes']);
        expect(again.code).toBe(1);
        expect(again.stderr).toContain('already exists');
        expect((await cli(['init', root, '--yes', '--force'])).code).toBe(0);
        const analyzed = await cli([root, '--json']);
        expect(analyzed.code).toBe(0);
    });

    it('explains how to proceed when not interactive', async () => {
        const root = await fixture({});
        const result = await cli(['init', root]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('--yes');
    });
});

describe('dat (meta)', () => {
    it('prints the version and help', async () => {
        const version = await cli(['--version']);
        expect(version.code).toBe(0);
        expect(version.stdout.trim()).toBe(VERSION);
        const help = await cli(['--help']);
        expect(help.code).toBe(0);
        expect(help.stdout).toContain('Exit codes');
        const analyzeHelp = await cli(['analyze', '--help']);
        expect(analyzeHelp.stdout).toContain('Scan options:');
        expect(analyzeHelp.stdout).toContain('Examples:');
    });

    it('reports interruption with exit code 130', async () => {
        const root = await fixture({ a: 'x' });
        const controller = new AbortController();
        controller.abort();
        const result = await cli([root], { signal: controller.signal });
        expect(result.code).toBe(130);
        expect(result.stderr).toContain('interrupted');
    });

    describe('when the reader closes stdout early (| head, | true)', () => {
        const main = join(import.meta.dirname, '../../src/cli/main.ts');
        /** Runs the real process with its stdout closed before it writes, like `dat ... | true`. */
        const closedStdout = (args: string[]): Promise<{ code: number | null; stderr: string }> =>
            new Promise((resolve, reject) => {
                const child = spawn(process.execPath, [main, ...args], {
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
                child.stdout.destroy();
                let stderr = '';
                child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
                child.on('error', reject);
                child.on('close', (code) => resolve({ code, stderr }));
            });

        it('keeps exit code 2 for a failed budget', async () => {
            const files = Object.fromEntries(
                Array.from({ length: 50 }, (_, i) => [`f${i}.txt`, 'x'])
            );
            const root = await fixture(files);
            for (const args of [
                [root, '-b', 'size<1B', '-j', '-n', '1000'],
                [root, '-b', 'size<1B'],
            ]) {
                const result = await closedStdout([...args, '--no-config']);
                expect(result.code).toBe(2);
                expect(result.stderr).not.toMatch(/EPIPE|error/i);
            }
        });

        it('exits 0 for a passing run and 1 for an error', async () => {
            const root = await fixture({ 'a.txt': 'x' });
            expect((await closedStdout([root, '-j', '--no-config'])).code).toBe(0);
            expect((await closedStdout([join(root, 'missing'), '--no-config'])).code).toBe(1);
        });

        it('stops watching once nobody reads the reports', async () => {
            const root = await fixture({ 'a.txt': 'x' });
            const result = await closedStdout(['watch', root, '--json', '--no-config']);
            expect(result.code).toBe(0);
        });
    });

    it('runs as a real process and exits cleanly when the pipe closes early', async () => {
        const root = await fixture({ 'a.txt': 'x' });
        const main = join(import.meta.dirname, '../../src/cli/main.ts');
        const { stdout } = await exec(process.execPath, [main, root, '--json']);
        expect((JSON.parse(stdout) as AnalysisResult).summary.files).toBe(1);
        const failing = await exec(process.execPath, [main, join(root, 'missing')]).catch(
            (e: { code: number; stderr: string }) => e
        );
        expect(failing).toMatchObject({ code: 1 });
    });
});
