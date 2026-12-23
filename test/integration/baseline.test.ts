import { chmod, mkdir, readFile, rename, truncate, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/core/analyze.ts';
import {
    baselineScanSettings,
    compareBaselines,
    createBaseline,
    loadBaseline,
    parseBaseline,
} from '../../src/core/baseline.ts';
import { compactAnalysis, compactBaselineComparison } from '../../src/core/compact.ts';
import { compare } from '../../src/core/compare.ts';
import { renderBaselineComparisonCsv } from '../../src/reporters/csv.ts';
import { renderBaselineComparisonMarkdown } from '../../src/reporters/markdown.ts';
import { renderBaselineComparison } from '../../src/reporters/pretty.ts';
import type { Baseline, BaselineComparison } from '../../src/types.ts';
import { cli, json, type CliResult } from '../helpers/cli.ts';
import { bytes, fixture, isRoot, isWindows, populate, type Tree } from '../helpers/fixture.ts';
import { assertValidReport } from '../helpers/report-schema.ts';

const BEFORE: Tree = {
    'dist/app.js': bytes(5000, 1),
    'dist/app.js.map': bytes(9000, 2),
    'dist/style.css': bytes(700, 3),
    'dist/img/logo.png': bytes(2000, 4),
    'dist/LICENSE': 'MIT',
};

/** A working folder holding `dist` and, beside it, `base.json` saved from it with `args`. */
async function saved(args: string[] = [], tree: Tree = BEFORE): Promise<string> {
    const cwd = await fixture(tree);
    const result = await cli(['dist', '--save-baseline', 'base.json', '-q', ...args], { cwd });
    expect(result).toMatchObject({ code: 0, stderr: '' });
    return cwd;
}

async function read(cwd: string, file = 'base.json'): Promise<Baseline> {
    const data: unknown = JSON.parse(await readFile(join(cwd, file), 'utf8'));
    assertValidReport(data);
    return parseBaseline(data);
}

async function diff(cwd: string, ...args: string[]): Promise<BaselineComparison> {
    const result = await cli(['compare', 'base.json', 'dist', '--json', ...args], { cwd });
    expect(result).toMatchObject({ code: 0, stderr: '' });
    return json<BaselineComparison>(result);
}

describe('--save-baseline', () => {
    it('saves the totals next to the normal report, without any path', async () => {
        const cwd = await fixture(BEFORE);
        const result = await cli(
            ['dist', '--save-baseline', 'new/base.json', '--json', '--no-config'],
            { cwd }
        );
        expect(result.code).toBe(0);
        expect(result.stderr).toBe(`✔ Baseline written to ${join('new', 'base.json')}\n`);
        const report = json<Awaited<ReturnType<typeof analyze>>>(result);
        const baseline = await read(cwd, join('new', 'base.json'));
        expect(baseline).toEqual(createBaseline(report));
        expect(baseline).toMatchObject({ baselineVersion: 1, name: 'dist' });
        expect(baseline.summary).toEqual(report.summary);

        const text = await readFile(join(cwd, 'new', 'base.json'), 'utf8');
        for (const name of [basename(cwd), 'app.js', 'img', 'logo', 'LICENSE']) {
            expect(text).not.toContain(name);
        }
    });

    it('is written even when a budget fails', async () => {
        const cwd = await fixture(BEFORE);
        const result = await cli(['dist', '--save-baseline', 'b.json', '-b', 'files=0'], { cwd });
        expect(result.code).toBe(2);
        expect((await read(cwd, 'b.json')).summary.files).toBe(5);
    });

    it('warns when later scans would count the file, unless they skip it', async () => {
        const cwd = await fixture(BEFORE);
        const warning = 'is inside the scanned folder, so later scans count it too';
        const inside = await cli(['.', '--save-baseline', 'base.json', '-q'], { cwd });
        expect(inside.stderr).toContain(`warning base.json ${warning}`);
        const compared = await cli(['compare', 'base.json', '.'], { cwd });
        expect(compared.stderr).toContain('is inside the scanned folder and counted in its totals');

        const args = ['.', '--save-baseline', 'base.json', '-q', '-e', '/base.json'];
        expect((await cli(args, { cwd })).stderr).toBe('');
        const clean = await cli(['compare', 'base.json', '.'], { cwd });
        expect(clean.stderr).toBe('');
        expect(clean.stdout).toContain('Same totals.');
    });

    it('fails before the scan when the file cannot be written, and needs a name', async () => {
        const cwd = await fixture({ ...BEFORE, 'out/keep': 'x' });
        const directory = await cli(['missing', '--save-baseline', 'out'], { cwd });
        expect(directory.code).toBe(1);
        expect(directory.stderr).toContain('Cannot write the baseline to out: it is a directory');
        expect(directory.stderr).toContain(join('out', 'baseline.json'));
        expect((await cli(['dist', '--save-baseline'], { cwd })).code).toBe(1);
        expect((await cli(['watch', 'dist', '--save-baseline', 'b.json'], { cwd })).code).toBe(1);
    });

    it.skipIf(isWindows || isRoot)('discloses unreadable paths on both occasions', async () => {
        const cwd = await fixture({ ...BEFORE, 'dist/secret/key': 'x' });
        await chmod(join(cwd, 'dist', 'secret'), 0);
        try {
            const save = await cli(['dist', '--save-baseline', 'base.json', '-q'], { cwd });
            expect(save.stderr).toContain("The baseline leaves out 1 path that couldn't be read.");
            const pretty = await cli(['compare', 'base.json', 'dist'], { cwd });
            expect(pretty.stdout).toContain('! The left side leaves out 1 unreadable path.');
            expect(pretty.stdout).toContain('! The right side leaves out 1 unreadable path.');
        } finally {
            await chmod(join(cwd, 'dist', 'secret'), 0o755);
        }
    });
});

describe('dat compare with a baseline', () => {
    it('finds no change right after saving', async () => {
        const result = await diff(await saved());
        expect(result.mode).toBe('summary');
        expect(result.delta).toEqual({ bytes: 0, diskBytes: 0, files: 0, directories: 0 });
        expect(result.extensions).toEqual([]);
        expect(result.settingsChanged).toEqual([]);
        expect(Object.values(result.types).every((t) => t.delta === 0)).toBe(true);
    });

    it('measures the same change as comparing the two directories', async () => {
        const cwd = await saved();
        await populate(cwd, { old: { dir: true } });
        await rename(join(cwd, 'dist'), join(cwd, 'old', 'dist'));
        await populate(cwd, {
            'dist/app.js': bytes(6000, 1),
            'dist/style.css': bytes(700, 9),
            'dist/img/logo.webp': bytes(900, 4),
            'dist/img/icons/a.svg': bytes(100, 5),
            'dist/LICENSE': 'MIT',
        });
        const result = await diff(cwd);
        const full = await compare(join(cwd, 'old', 'dist'), join(cwd, 'dist'));
        expect(result.delta).toEqual(full.delta);
        expect(result.left.summary).toEqual(full.left.summary);
        expect(result.right.summary).toEqual(full.right.summary);
        for (const [category, d] of Object.entries(result.types)) {
            const key = category as keyof typeof full.left.types;
            expect(d).toEqual({
                leftFiles: full.left.types[key].files,
                rightFiles: full.right.types[key].files,
                filesDelta: full.right.types[key].files - full.left.types[key].files,
                leftBytes: full.left.types[key].bytes,
                rightBytes: full.right.types[key].bytes,
                delta: full.right.types[key].bytes - full.left.types[key].bytes,
            });
        }
        // Unchanged extensions (.css and none) are left out; the rest go by absolute change.
        expect(result.extensions.map((e) => [e.extension, e.delta, e.filesDelta])).toEqual([
            ['.map', -9000, -1],
            ['.png', -2000, -1],
            ['.js', 1000, 0],
            ['.webp', 900, 1],
            ['.svg', 100, 1],
        ]);
        // Nothing in the document claims to know which files changed.
        expect(Object.keys(result)).not.toEqual(expect.arrayContaining(['added']));
    });

    it('works after the folder moved, and on either side', async () => {
        const cwd = await saved();
        await rename(join(cwd, 'dist'), join(cwd, 'moved'));
        await populate(cwd, { 'moved/extra.js': bytes(10) });
        const forward = json<BaselineComparison>(
            await cli(['compare', 'base.json', 'moved', '--json'], { cwd })
        );
        expect(forward).toMatchObject({ left: { name: 'dist' }, right: { name: 'moved' } });
        expect(forward.delta).toMatchObject({ bytes: 10, files: 1 });
        const back = json<BaselineComparison>(
            await cli(['compare', 'moved', 'base.json', '--json'], { cwd })
        );
        expect(back).toMatchObject({ left: { name: 'moved' }, right: { name: 'dist' } });
        expect(back.delta).toMatchObject({ bytes: -10, files: -1 });
    });

    it.each([
        ['an exclude pattern', ['-e', '*.map']],
        ['a depth limit', ['--max-depth', '0']],
        ['a size filter', ['--min-size', '1kB', '--max-size', '8kB']],
        ['.gitignore', ['-g']],
        ['every option off or on', ['--all', '-L', '--count-hardlinks']],
        ['an age', ['--newer-than', '30d']],
    ])('scans with the settings it was saved with: %s', async (_name, args) => {
        const cwd = await saved(args, {
            ...BEFORE,
            'dist/.gitignore': '*.css\n',
            'dist/node_modules/x.js': bytes(50),
            'dist/ancient.js': { size: 4000, mtime: '2001-01-01T00:00:00Z' },
        });
        // A config added later changes plain scans, not this comparison.
        await writeFile(join(cwd, '.dir-analyzer.json'), '{"exclude":["*.js"],"maxDepth":0}');
        const result = await diff(cwd);
        expect(result.delta).toEqual({ bytes: 0, diskBytes: 0, files: 0, directories: 0 });
        expect(result.right.settings).toEqual(result.left.settings);
        expect(result.right.summary).toEqual(result.left.summary);
        expect(result.left.summary.files).toBeGreaterThan(0);
    });

    it('refuses options that would count something else', async () => {
        const cwd = await saved();
        const flags = await cli(
            ['compare', 'base.json', 'dist', '-e', '*.map', '-a', '--no-gitignore'],
            { cwd }
        );
        expect(flags.code).toBe(1);
        expect(flags.stdout).toBe('');
        expect(flags.stderr).toContain(
            "error --exclude, --all, --gitignore can't be used with a baseline"
        );
        const content = await cli(['compare', 'base.json', 'dist', '--content'], { cwd });
        expect(content.code).toBe(1);
        expect(content.stderr).toContain('--content needs two directories');
        const missing = await cli(['compare', 'base.json', 'nowhere'], { cwd });
        expect(missing.code).toBe(1);
        expect(missing.stderr).toContain('No such directory');
    });

    it('compares two baselines, and says when their settings differ', async () => {
        const cwd = await saved();
        await cli(['dist', '--save-baseline', 'same.json'], { cwd });
        await cli(['dist', '-g', '-e', '*.map', '--save-baseline', 'other.json'], { cwd });
        const same = json<BaselineComparison>(
            await cli(['compare', 'base.json', 'same.json', '--json'], { cwd })
        );
        expect(same.settingsChanged).toEqual([]);

        const args = ['compare', 'base.json', 'other.json'];
        const other = json<BaselineComparison>(await cli([...args, '--json'], { cwd }));
        expect(other.settingsChanged).toEqual(['exclude', 'gitignore']);
        expect(other.delta.bytes).toBe(-9000);
        const note =
            'Not like for like: the sides were scanned with different settings (exclude, gitignore).';
        expect((await cli(args, { cwd })).stdout).toContain(`! ${note}`);
        expect((await cli([...args, '-f', 'markdown'], { cwd })).stdout).toContain(`> ⚠️ ${note}`);
        expect((await cli([...args, '-f', 'csv'], { cwd })).stdout).toContain(
            'settings-changed,gitignore,,,,,,'
        );
    });
});

describe('baseline comparison formats', () => {
    async function changed(): Promise<(...args: string[]) => Promise<CliResult>> {
        const cwd = await saved();
        await populate(cwd, { 'dist/app.js': bytes(6000, 1), 'dist/a.ts': 'x', 'dist/b.md': 'yy' });
        return (...args) => cli(['compare', 'base.json', 'dist', ...args], { cwd });
    }

    it('pretty: totals, types, extensions, and what cannot be known', async () => {
        const run = await changed();
        const { stdout } = await run();
        expect(stdout).toContain('dat compare  totals only');
        expect(stdout).toMatch(/left {3}dist {2}\d{4}-\d\d-\d\d \d\d:\d\d UTC, dat \d/);
        expect(stdout).toMatch(/Files\s+5\s+7\s+\+2/);
        expect(stdout).toContain('By type');
        expect(stdout).toContain('By extension  3 extensions changed');
        expect(stdout).toContain(
            "A baseline doesn't list files, so which ones changed isn't known"
        );
        expect((await run('-n', '1')).stdout).toContain('… 2 more');
        const none = (await run('-n', '0')).stdout;
        expect(none).toContain('… 3 not listed (--top 0)');
        expect(none).not.toContain('.ts ');
    });

    it('markdown, csv and compact', async () => {
        const run = await changed();
        const md = (await run('-f', 'markdown', '-n', '1')).stdout;
        expect(md).toContain('## Directory comparison (totals only)');
        expect(md).toContain('| `.js` | 4.88 KiB | 5.86 KiB | +1000 B | 0 |');
        expect(md).toContain('<sub>…and 2 more</sub>');
        expect((await run('-f', 'markdown', '-n', '0')).stdout).toContain(
            '3 changed extensions not listed (--top 0)'
        );
        const csv = (await run('-f', 'csv')).stdout.split('\r\n');
        expect(csv[0]).toContain('section,item,left_bytes,right_bytes,delta,left_files');
        expect(csv[1]).toBe('summary,dist,16703,17706,1003,5,7,2');
        expect(csv).toContain('extension,.js,5000,6000,1000,1,1,0');

        const compact = await run('--compact', '-n', '1');
        expect(compact.stdout.trim().split('\n')).toHaveLength(1);
        expect(json(compact)).toMatchObject({
            extensions: [{ extension: '.js' }],
            compact: { limit: 1, truncated: true, omitted: { extensions: 2 } },
        });
        expect(json(await run('--compact'))).toMatchObject({
            compact: { truncated: false, omitted: {} },
        });
        expect((await run('-f', 'html')).code).toBe(1);
    });

    it('renders a compact result with the full count, and compacts it again', async () => {
        const root = await fixture({ 'a.js': 'a', 'b.ts': 'bb', 'c.md': 'ccc' });
        const empty = await fixture({});
        const full = compareBaselines(
            createBaseline(await analyze(empty)),
            createBaseline(await analyze(root))
        );
        const compact = compactBaselineComparison(full, { limit: 2 });
        expect(full.extensions).toHaveLength(3);
        expect(full.compact).toBeUndefined();
        expect(compactBaselineComparison(compact, { limit: 1 }).compact?.omitted).toEqual({
            extensions: 2,
        });
        expect(renderBaselineComparison(compact)).toContain('… 1 more');
        expect(renderBaselineComparisonMarkdown(compact)).toContain('…and 1 more');
        expect(() => compactBaselineComparison(full, { limit: -1 })).toThrow(/limit/);
    });

    it('escapes names that come from the file', async () => {
        const root = await fixture({ 'a.js': 'a' });
        const before = createBaseline(await analyze(root));
        const evil = '\u001b[2J|`<b>\u202e';
        const hostile = parseBaseline({
            ...before,
            name: `=cmd${evil}`,
            tool: { name: 'dir-analysis-tool', version: evil },
            extensions: [{ extension: `=.x${evil}\n`, files: 1, bytes: 1 }],
        });
        const result = compareBaselines(hostile, before);
        const pretty = renderBaselineComparison(result);
        const md = renderBaselineComparisonMarkdown(result);
        const csv = renderBaselineComparisonCsv(compareBaselines(before, hostile));
        for (const text of [pretty, md, csv]) {
            expect(text).not.toContain('\u001b');
            expect(text).not.toContain('\u202e');
        }
        // A pipe must not split the cell, nor a backtick close the code span early.
        expect(md).toContain('\\|');
        expect(md).toMatch(/`` =\.x.*``/);
        expect(csv).toContain("summary,'=cmd");
    });
});

describe('baseline files', () => {
    async function valid(): Promise<Record<string, unknown>> {
        const root = await fixture({ 'a.js': 'abc', 'b.png': 'de' });
        return { ...createBaseline(await analyze(root)) };
    }
    const patch = (base: Record<string, unknown>, key: string, value: object) => ({
        ...base,
        [key]: { ...(base[key] as object), ...value },
    });

    it('reads what it wrote, with a byte order mark or unknown fields', async () => {
        const base = await valid();
        const cwd = await fixture({ 'b.json': `\uFEFF${JSON.stringify({ ...base, future: 1 })}` });
        expect(await loadBaseline(join(cwd, 'b.json'))).toEqual(base);
    });

    it('treats a missing file type as empty', async () => {
        const base = await valid();
        const types = { ...(base['types'] as Record<string, unknown>) };
        delete types['fonts'];
        expect(parseBaseline({ ...base, types }).types.fonts).toEqual({ files: 0, bytes: 0 });
        delete types['images'];
        expect(() => parseBaseline({ ...base, types })).toThrow("types don't add up");
    });

    it('rejects anything out of place, naming it', async () => {
        const base = await valid();
        const twice = { extension: '.js', files: 1, bytes: 1 };
        const cases: Array<[unknown, string]> = [
            [null, 'the document should be an object'],
            [[], 'the document should be an object'],
            [{}, 'it has no baselineVersion'],
            [{ schemaVersion: 3 }, 'it is a dat report'],
            [{ ...base, baselineVersion: 2 }, 'it has version 2, and this dat reads version 1'],
            [{ ...base, baselineVersion: '1' }, 'its baselineVersion is invalid'],
            [{ ...base, tool: null }, 'tool should be an object'],
            [{ ...base, name: 5 }, 'name should be text'],
            [{ ...base, createdAt: 'yesterday' }, 'createdAt should be an ISO 8601 time'],
            [{ ...base, createdAt: '2026-13-01T00:00:00Z' }, 'createdAt should be an ISO 8601'],
            [patch(base, 'summary', { bytes: -1 }), 'summary.bytes should be a whole number'],
            [patch(base, 'summary', { files: 1.5 }), 'summary.files should be a whole number'],
            [patch(base, 'summary', { errors: null }), 'summary.errors should be a whole number'],
            [patch(base, 'settings', { exclude: 'x' }), 'settings.exclude should be a list'],
            [patch(base, 'settings', { exclude: [1] }), 'settings.exclude[0] should be text'],
            [patch(base, 'settings', { gitignore: 1 }), 'settings.gitignore should be true or'],
            [patch(base, 'settings', { maxDepth: '1' }), 'settings.maxDepth should be a whole'],
            [patch(base, 'settings', { modifiedAfter: '30d' }), 'settings.modifiedAfter should be'],
            [patch(base, 'types', { hats: { files: 0, bytes: 0 } }), 'unknown file type, "hats"'],
            [patch(base, 'types', { code: 3 }), 'types.code should be an object'],
            [{ ...base, extensions: {} }, 'extensions should be a list'],
            [{ ...base, extensions: [] }, "extensions don't add up to the totals"],
            [{ ...base, extensions: [twice, twice] }, 'extensions lists ".js" twice'],
        ];
        for (const [data, message] of cases) expect(() => parseBaseline(data)).toThrow(message);
    });

    it('explains a file that is not a baseline, with exit code 1 and no scan', async () => {
        const cwd = await fixture({ 'notes.txt': 'hello', 'big.json': '', dir: { dir: true } });
        await truncate(join(cwd, 'big.json'), 64 * 1024 * 1024 + 1);
        const text = await cli(['compare', 'notes.txt', 'dir'], { cwd });
        expect(text).toMatchObject({ code: 1, stdout: '' });
        expect(text.stderr).toContain('notes.txt is not a usable baseline: it is not JSON.');
        expect(text.stderr).toContain('dat <directory> --save-baseline <file>');
        const big = await cli(['compare', 'dir', 'big.json'], { cwd });
        expect(big.stderr).toContain('big.json: it is too large');
        const report = await cli(['dir', '--json', '-o', 'report.json'], { cwd });
        expect(report.code).toBe(0);
        const wrong = await cli(['compare', 'report.json', 'dir'], { cwd });
        expect(wrong.stderr).toContain('it is a dat report');
    });

    it('cannot be created from a result whose extensions were cut', async () => {
        const root = await fixture({ 'a.js': 'abc', 'b.png': 'de' });
        const result = await analyze(root);
        expect(() => createBaseline(compactAnalysis(result, { limit: 1 }))).toThrow(/compact/);
        expect(createBaseline(compactAnalysis(result, { limit: 5 })).extensions).toHaveLength(2);
    });

    it('does not share objects with the result it came from', async () => {
        const root = await fixture({ 'a.js': 'abc' });
        const result = await analyze(root, { exclude: ['x'] });
        const baseline = createBaseline(result);
        baseline.summary.bytes = 9;
        baseline.settings.exclude.push('y');
        expect(result.summary.bytes).toBe(3);
        expect(baselineScanSettings(createBaseline(result)).exclude).toEqual(['x']);
    });

    it('names a baseline by its folder when the path ends in a separator', async () => {
        const root = await fixture({});
        await mkdir(join(root, 'site'));
        expect(createBaseline(await analyze(`${join(root, 'site')}/`)).name).toBe('site');
    });

    it('counts prototype-property file names under other in analyze, compare, and baselines (#65)', async () => {
        const cwd = await fixture({
            'dir/constructor': 'hello',
            'dir/__proto__': 'world',
        });
        const analysis = await analyze(join(cwd, 'dir'));
        expect(analysis.summary.files).toBe(2);
        expect(analysis.types.other.files).toBe(2);

        const sameTree = await cli(['compare', 'dir', 'dir', '--no-config'], { cwd });
        expect(sameTree).toMatchObject({ code: 0, stderr: '' });
        expect(sameTree.stdout).toContain('No differences.');

        const save = await cli(['dir', '--save-baseline', 'base.json', '-q', '--no-config'], {
            cwd,
        });
        expect(save).toMatchObject({ code: 0, stderr: '' });

        const fromBaseline = await cli(['compare', 'base.json', 'dir', '--no-config'], { cwd });
        expect(fromBaseline).toMatchObject({ code: 0, stderr: '' });
        expect(fromBaseline.stdout).toContain('Same totals.');
    });
});
