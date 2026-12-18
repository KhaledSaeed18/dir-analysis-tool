import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/core/analyze.ts';
import { createBaseline, parseBaseline } from '../../src/core/baseline.ts';
import { explainSkips } from '../../src/core/explain.ts';
import { parseSize } from '../../src/format/bytes.ts';
import { cli, json } from '../helpers/cli.ts';
import { bytes, fixture } from '../helpers/fixture.ts';

// Problems found by testing the published 3.11.0 as a black box.
const FOOTER = 'Please report unexpected errors';

describe('config files', () => {
    it('reads a config saved with a byte order mark', async () => {
        const root = await fixture({
            '.dir-analyzer.json': '\uFEFF{"exclude":["*.log"],"top":1}',
            'a.log': 'x',
            'b.js': 'x',
            'c.js': 'x',
        });
        const result = await cli([root, '--json']);
        expect(result).toMatchObject({ code: 0, stderr: '' });
        expect(json(result)).toMatchObject({ summary: { files: 3 }, largestFiles: [{}] });
    });
});

describe('dates beyond the range of Date', () => {
    it.each([
        ['--newer-than', '999999y'],
        ['--older-than', '999999999999d'],
        ['--stale', '999999y'],
    ])('%s %s is a plain error', async (flag, value) => {
        const root = await fixture({ a: 'x' });
        const result = await cli([root, flag, value, '--no-config']);
        expect(result).toMatchObject({ code: 1, stdout: '' });
        expect(result.stderr).toContain(`Invalid age "${value}": it is too long`);
        expect(result.stderr).not.toContain(FOOTER);
    });

    it('names the config key', async () => {
        for (const key of ['newerThan', 'olderThan', 'stale']) {
            const root = await fixture({ '.dir-analyzer.json': `{"${key}":"999999y"}` });
            const result = await cli([root]);
            expect(result.code).toBe(1);
            expect(result.stderr).toContain(`"${key}" is invalid: Invalid age`);
            expect(result.stderr).not.toContain(FOOTER);
        }
    });

    it('the library rejects an invalid Date or number, naming the option', async () => {
        const root = await fixture({ a: 'x' });
        for (const when of [new Date(Number.NaN), Number.NaN, Infinity, 1e20]) {
            for (const name of ['modifiedAfter', 'modifiedBefore', 'stale']) {
                await expect(analyze(root, { [name]: when })).rejects.toMatchObject({
                    name: 'DatError',
                    message: `${name}: Invalid date.`,
                });
            }
            await expect(explainSkips(root, { modifiedAfter: when })).rejects.toMatchObject({
                name: 'DatError',
            });
        }
    });

    it('a baseline saved with an age of thousands of years can be read back', async () => {
        const root = await fixture({ a: 'x' });
        const baseline = createBaseline(await analyze(root, { modifiedAfter: '3000y' }));
        expect(baseline.settings.modifiedAfter).toMatch(/^-00/);
        expect(parseBaseline(JSON.parse(JSON.stringify(baseline)))).toEqual(baseline);
        const settings = { ...baseline.settings, modifiedAfter: '-999999-01-01T00:00:00Z' };
        expect(() => parseBaseline({ ...baseline, settings })).toThrow('modifiedAfter should be');
    });
});

describe('empty paths', () => {
    it.each([
        [['']],
        [['compare', '', '.']],
        [['compare', '.', '']],
        [['explain', '']],
        [['explain', '--root', '']],
        [['init', '', '-y']],
        [['watch', '']],
        [['.', '-c', '']],
        [['.', '-o', '']],
        [['.', '--save-baseline', '']],
        [['compare', '.', '.', '-o', '']],
    ])('dat %j fails instead of using the working directory', async (args) => {
        const cwd = await fixture({ a: 'x' });
        const result = await cli(args, { cwd });
        expect(result).toMatchObject({ code: 1, stdout: '' });
        expect(result.stderr).toContain('A path is empty.');
        expect(await readdir(cwd)).toEqual(['a']);
    });
});

describe('two outputs in one file', () => {
    it.each([
        [['--save-baseline', 'x.json', '-o', './x.json'], 'the baseline and the report'],
        [['--html', 'x.html', '-f', 'html', '-o', 'x.html'], 'the HTML report and the report'],
        [['--csv', 'x.csv', '--save-baseline', 'x.csv'], 'the CSV export and the baseline'],
    ])('dat %j is refused before anything is written', async (args, names) => {
        const cwd = await fixture({ a: 'x' });
        const result = await cli(['.', ...args], { cwd });
        expect(result).toMatchObject({ code: 1, stdout: '' });
        expect(result.stderr).toContain(`Cannot write ${names} to the same file, x.`);
        expect(await readdir(cwd)).toEqual(['a']);
    });

    it('different files still work together', async () => {
        const cwd = await fixture({ a: bytes(5) });
        const args = ['.', '--csv', 'x.csv', '--save-baseline', 'b.json', '-o', 'r.txt', '-q'];
        expect((await cli(args, { cwd })).code).toBe(0);
        expect((await readdir(cwd)).toSorted()).toEqual(['a', 'b.json', 'r.txt', 'x.csv']);
        expect(await readFile(join(cwd, 'b.json'), 'utf8')).toContain('"baselineVersion": 1');
    });
});

describe('dat init', () => {
    it('exits with 130 on Ctrl+C, which a terminal delivers as a key', async () => {
        const cwd = await fixture({});
        const stdin = new PassThrough();
        let sent = false;
        const result = await cli(['init'], {
            cwd,
            tty: true,
            stdinTTY: true,
            stdin,
            onStdout: (text) => {
                if (sent || !text.includes('gitignore syntax')) return;
                sent = true;
                setImmediate(() => stdin.write('\u0003'));
            },
        });
        expect(result.code).toBe(130);
        expect(result.stdout).toContain('Cancelled. Nothing was written.');
        expect(await readdir(cwd)).toEqual([]);
    });
});

describe('sizes', () => {
    it('rejects a size too large for a number', () => {
        expect(() => parseSize('9'.repeat(400))).toThrow('it is too large');
        expect(() => parseSize(`${'9'.repeat(308)}PB`)).toThrow('it is too large');
    });
});
