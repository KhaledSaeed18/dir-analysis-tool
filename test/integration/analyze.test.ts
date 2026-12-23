import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/core/analyze.ts';
import { AbortError, DatError } from '../../src/errors.ts';
import { bytes, fixture, isRoot, isWindows } from '../helpers/fixture.ts';

const KiB = 1024;

describe('analyze: totals and breakdowns', () => {
    it('honors a nested ignore-all rule while allowing an explicit exception', async () => {
        const root = await fixture({
            'visible.txt': 'visible',
            'hooks/.gitignore': '*\n!keep.txt\n',
            'hooks/generated.txt': 'ignored',
            'hooks/nested/generated.txt': 'ignored too',
            'hooks/keep.txt': 'keep',
        });
        const result = await analyze(root, { gitignore: true });
        expect(result.summary.files).toBe(2);
        expect(result.largestFiles.map((file) => file.path).sort()).toEqual([
            'hooks/keep.txt',
            'visible.txt',
        ]);
    });

    it('counts files, folders, and bytes, and classifies them', async () => {
        const root = await fixture({
            'src/index.ts': 'x'.repeat(100),
            'src/util/helpers.ts': 'x'.repeat(50),
            'docs/guide.md': 'x'.repeat(30),
            'assets/logo.png': bytes(2 * KiB),
            Dockerfile: 'FROM node',
            empty: { dir: true },
        });
        const result = await analyze(root);
        expect(result.schemaVersion).toBe(3);
        expect(result.root).toBe(root);
        expect(result.summary).toMatchObject({
            files: 5,
            directories: 5,
            bytes: 100 + 50 + 30 + 2048 + 9,
            errors: 0,
        });
        expect(result.summary.largestFileBytes).toBe(2048);
        expect(result.types.code).toEqual({ files: 3, bytes: 159 });
        expect(result.types.images).toEqual({ files: 1, bytes: 2048 });
        expect(result.types.documents).toEqual({ files: 1, bytes: 30 });
        expect(result.types.videos).toEqual({ files: 0, bytes: 0 });
        expect(result.extensions[0]).toEqual({ extension: '.png', files: 1, bytes: 2048 });
        expect(result.extensions.find((e) => e.extension === '')).toEqual({
            extension: '',
            files: 1,
            bytes: 9,
        });
        expect(result.errors).toEqual([]);
        expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    });

    it('classifies known build file names before their extensions', async () => {
        const root = await fixture({
            'CMakeLists.txt': 'cmake',
            'notes.txt': 'notes',
        });
        const result = await analyze(root);
        expect(result.types.code).toEqual({ files: 1, bytes: 5 });
        expect(result.types.documents).toEqual({ files: 1, bytes: 5 });
        expect(result.extensions).toContainEqual({ extension: '.txt', files: 2, bytes: 10 });
    });

    it('lists the largest files and folders with posix paths, deterministically', async () => {
        const root = await fixture({
            'a/one.bin': bytes(300),
            'a/two.bin': bytes(300, 2),
            'b/c/three.bin': bytes(500),
            'top.bin': bytes(100),
        });
        const result = await analyze(root, { top: 2 });
        expect(result.largestFiles.map((f) => f.path)).toEqual(['b/c/three.bin', 'a/one.bin']);
        expect(result.largestFiles[0]!.modified).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        // "b" holds nothing but "b/c", so it is folded into it.
        expect(result.largestDirectories).toEqual([
            { path: 'a', bytes: 600, files: 2 },
            { path: 'b/c', bytes: 500, files: 1 },
        ]);
        const again = await analyze(root, { top: 2 });
        expect(again.largestFiles).toEqual(result.largestFiles);
    });

    it('turns the top lists off with top: 0', async () => {
        const root = await fixture({ 'a/x.txt': 'x' });
        const result = await analyze(root, { top: 0 });
        expect(result.largestFiles).toEqual([]);
        expect(result.largestDirectories).toEqual([]);
        expect(result.summary.largestFileBytes).toBe(1);
    });

    it('reports disk usage separately from apparent size', async () => {
        const root = await fixture({ 'f.bin': bytes(10) });
        const result = await analyze(root);
        expect(result.summary.bytes).toBe(10);
        expect(result.summary.diskBytes).toBeGreaterThanOrEqual(isWindows ? 10 : 0);
    });
});

describe('analyze: exclusions', () => {
    it('skips .git and node_modules by default, and includes them on request', async () => {
        const root = await fixture({
            'node_modules/pkg/index.js': 'x',
            '.git/HEAD': 'ref',
            'src/node_modules/inner.js': 'x',
            'src/app.js': 'x',
        });
        const result = await analyze(root);
        expect(result.summary.files).toBe(1);
        expect(result.summary.excluded).toBe(3);
        expect((await analyze(root, { defaultExcludes: false })).summary.files).toBe(4);
    });

    it('excludes files and folders by gitignore-style pattern (v2 ignored file patterns)', async () => {
        const root = await fixture({
            'app.log': 'x',
            'src/deep/debug.log': 'x',
            'src/main.ts': 'x',
            'build/out.js': 'x',
            'docs/a/manual.pdf': 'x',
            'docs/b.pdf': 'x',
        });
        const result = await analyze(root, { exclude: ['*.log', 'build/', 'docs/a/**'] });
        expect(result.largestFiles.map((f) => f.path).sort()).toEqual([
            'docs/b.pdf',
            'src/main.ts',
        ]);
        // Two logs, build/, and the file under docs/a/ (the folder itself is entered).
        expect(result.summary.excluded).toBe(4);
    });

    it('honors nested .gitignore files with negation when asked', async () => {
        const root = await fixture({
            '.gitignore': '*.tmp\nsecret/\n',
            'keep.txt': 'x',
            'a.tmp': 'x',
            'secret/key': 'x',
            'pkg/.gitignore': '!important.tmp\n/local.txt\n',
            'pkg/important.tmp': 'x',
            'pkg/other.tmp': 'x',
            'pkg/local.txt': 'x',
            'pkg/sub/local.txt': 'x',
        });
        const without = await analyze(root);
        expect(without.summary.files).toBe(9);
        const result = await analyze(root, { gitignore: true, top: 20 });
        expect(result.largestFiles.map((f) => f.path).sort()).toEqual([
            '.gitignore',
            'keep.txt',
            'pkg/.gitignore',
            'pkg/important.tmp',
            'pkg/sub/local.txt',
        ]);
    });

    it('applies ancestor .gitignore files when scanning inside a repository', async () => {
        const repo = await fixture({
            '.git/info/exclude': '*.secret\n',
            '.gitignore': 'packages/app/dist/\n',
            'packages/.gitignore': '*.cache\n',
            'packages/app/src/a.ts': 'x',
            'packages/app/src/b.cache': 'x',
            'packages/app/src/c.secret': 'x',
            'packages/app/dist/bundle.js': 'x',
        });
        const result = await analyze(join(repo, 'packages', 'app'), { gitignore: true, top: 20 });
        expect(result.largestFiles.map((f) => f.path)).toEqual(['src/a.ts']);
    });

    it('limits depth', async () => {
        const root = await fixture({ 'top.txt': 'x', 'a/one.txt': 'x', 'a/b/two.txt': 'x' });
        expect((await analyze(root, { maxDepth: 0 })).summary).toMatchObject({
            files: 1,
            directories: 0,
        });
        expect((await analyze(root, { maxDepth: 1 })).summary).toMatchObject({
            files: 2,
            directories: 1,
        });
        expect((await analyze(root)).summary).toMatchObject({ files: 3, directories: 2 });
    });
});

describe('analyze: filters', () => {
    it('filters by size with human units', async () => {
        const root = await fixture({
            small: bytes(100),
            medium: bytes(2 * KiB),
            big: bytes(10 * KiB),
        });
        const result = await analyze(root, { minSize: '1k', maxSize: '5KiB' });
        expect(result.summary).toMatchObject({ files: 1, filtered: 2, bytes: 2048 });
    });

    it('filters by modification time; date-only upper bounds include the whole day (v2 dropped it)', async () => {
        const today = new Date();
        const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        const root = await fixture({
            'old.txt': { content: 'x', mtime: '2020-06-01T12:00:00Z' },
            'new.txt': 'x',
        });
        expect((await analyze(root, { modifiedBefore: ymd })).summary.files).toBe(2);
        expect((await analyze(root, { modifiedBefore: '2021-01-01' })).summary.files).toBe(1);
        expect((await analyze(root, { modifiedAfter: '30d' })).summary.files).toBe(1);
        expect((await analyze(root, { modifiedAfter: new Date('2019-01-01') })).summary.files).toBe(
            2
        );
    });

    it('validates options', async () => {
        const root = await fixture({ a: 'x' });
        await expect(analyze(root, { minSize: '10k', maxSize: '1k' })).rejects.toThrow(DatError);
        await expect(
            analyze(root, { modifiedAfter: '2025-01-02', modifiedBefore: '2025-01-01' })
        ).rejects.toThrow(/later/);
        await expect(analyze(root, { minSize: 'lots' })).rejects.toThrow(/minSize/);
        await expect(analyze(root, { maxDepth: -1 })).rejects.toThrow(/maxDepth/);
        await expect(analyze(root, { top: 1.5 })).rejects.toThrow(/top/);
        await expect(analyze(root, { concurrency: 0 })).rejects.toThrow(/concurrency/);
        await expect(analyze(root, { tree: { depth: 0 } })).rejects.toThrow(/tree depth/);
        await expect(analyze(root, { stale: 'whenever' })).rejects.toThrow(/stale/);
        await expect(analyze(root, { budgets: ['speed<1'] })).rejects.toThrow(
            /Unknown budget metric/
        );
    });

    it('rejects missing roots and files', async () => {
        const root = await fixture({ 'file.txt': 'x' });
        await expect(analyze(join(root, 'nope'))).rejects.toThrow(/No such directory/);
        await expect(analyze(join(root, 'file.txt'))).rejects.toThrow(/Not a directory/);
    });
});

describe('analyze: links', () => {
    it.skipIf(isWindows)('counts hard-linked data once', async () => {
        const root = await fixture({ 'a.bin': bytes(4 * KiB), 'b.bin': { hardlink: 'a.bin' } });
        const result = await analyze(root, { duplicates: true });
        expect(result.summary).toMatchObject({ files: 1, bytes: 4096, hardlinks: 1 });
        expect(result.duplicates?.count).toBe(0);
        const counted = await analyze(root, { countHardlinks: true, duplicates: true });
        expect(counted.summary).toMatchObject({ files: 2, bytes: 8192 });
        expect(counted.duplicates?.count).toBe(0); // links share data; they are not copies
    });

    it.skipIf(isWindows)(
        'does not follow symlinks by default, and follows them safely on request',
        async () => {
            const root = await fixture({
                'real/data.bin': bytes(1000),
                'link.bin': { symlink: 'real/data.bin' },
                alias: { symlink: 'real' },
                'real/loop': { symlink: '..' },
                dangling: { symlink: 'missing' },
            });
            const plain = await analyze(root);
            expect(plain.summary).toMatchObject({
                files: 1,
                bytes: 1000,
                symlinks: 4,
                directories: 1,
            });
            const followed = await analyze(root, { followSymlinks: true });
            expect(followed.summary).toMatchObject({
                files: 1,
                bytes: 1000,
                directories: 1,
                errors: 0,
            });
        }
    );
});

describe('analyze: reports', () => {
    it('lists large files at a threshold', async () => {
        const root = await fixture({ a: bytes(3 * KiB), b: bytes(KiB), c: bytes(5 * KiB) });
        const result = await analyze(root, { largeFiles: '2k' });
        expect(result.largeFiles).toMatchObject({ threshold: 2048, count: 2, bytes: 8 * KiB });
        expect(result.largeFiles?.items.map((f) => f.path)).toEqual(['c', 'a']);
        expect((await analyze(root, { largeFiles: true })).largeFiles?.threshold).toBe(
            100 * KiB * KiB
        );
        expect((await analyze(root, { largeFiles: false })).largeFiles).toBeUndefined();
    });

    it('finds duplicates in stages, ignoring empty files and same-size lookalikes', async () => {
        const large = bytes(600 * KiB, 7);
        const sameEnds = Buffer.from(large);
        // Differs only in the middle, so it survives the sample stage and needs a full hash.
        sameEnds.writeUInt8(sameEnds.readUInt8(300 * KiB) ^ 0xff, 300 * KiB);
        const root = await fixture({
            'a/photo.jpg': large,
            'b/photo-copy.jpg': large,
            'c/photo-copy-2.jpg': large,
            'lookalike.jpg': sameEnds,
            'x.txt': 'hello',
            'y.txt': 'hello',
            'z.txt': 'world',
            empty1: '',
            empty2: '',
        });
        const result = await analyze(root, { duplicates: true });
        const d = result.duplicates!;
        expect(d.count).toBe(2);
        expect(d.files).toBe(5);
        expect(d.wastedBytes).toBe(2 * large.length + 5);
        expect(d.items[0]).toMatchObject({
            bytes: large.length,
            wastedBytes: 2 * large.length,
            files: ['a/photo.jpg', 'b/photo-copy.jpg', 'c/photo-copy-2.jpg'],
        });
        expect(d.items[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
        expect(d.items[1]!.files).toEqual(['x.txt', 'y.txt']);
    });

    it('respects the minimum duplicate size and reports hashing progress', async () => {
        const root = await fixture({ a: 'same', b: 'same', c: bytes(KiB), d: bytes(KiB) });
        const stages = new Set<string>();
        const result = await analyze(root, {
            duplicates: true,
            minDuplicateSize: 100,
            onProgress: (p) => {
                if (p.phase === 'hash') stages.add(p.stage);
            },
        });
        expect(result.duplicates?.items.map((g) => g.files)).toEqual([['c', 'd']]);
        expect(stages.has('full')).toBe(true);
    });

    it('lists empty files and empty folders', async () => {
        const root = await fixture({
            e1: '',
            'sub/e2': '',
            full: 'x',
            hollow: { dir: true },
            'sub/inner': { dir: true },
        });
        const result = await analyze(root, { empty: true });
        expect(result.emptyFiles).toMatchObject({ count: 2 });
        expect(result.emptyFiles?.items.map((f) => f.path)).toEqual(['e1', 'sub/e2']);
        expect(result.emptyDirectories).toEqual({ count: 2, items: ['hollow', 'sub/inner'] });
    });

    it('lists stale files', async () => {
        const root = await fixture({
            'ancient.txt': { content: 'xx', mtime: '2015-01-01T00:00:00Z' },
            'old.txt': { content: 'x', mtime: '2020-01-01T00:00:00Z' },
            'fresh.txt': 'x',
        });
        const result = await analyze(root, { stale: '2021-01-01' });
        expect(result.staleFiles).toMatchObject({ count: 2, bytes: 3 });
        expect(result.staleFiles?.items.map((f) => f.path)).toEqual(['ancient.txt', 'old.txt']);
        expect((await analyze(root, { stale: true })).staleFiles?.count).toBe(2);
        expect((await analyze(root, { stale: new Date('2016-01-01') })).staleFiles?.count).toBe(1);
        expect((await analyze(root, { stale: Date.parse('2030-01-01') })).staleFiles?.count).toBe(
            3
        );
    });

    it('builds a size tree with per-level limits', async () => {
        const root = await fixture({
            'a/big.bin': bytes(500),
            'a/b/c/deep.bin': bytes(50),
            'a/s1': bytes(1),
            'a/s2': bytes(2),
            'a/s3': bytes(3),
            'root.bin': bytes(10),
        });
        const result = await analyze(root, { tree: { depth: 2, limit: 3 } });
        const tree = result.tree!;
        expect(tree).toMatchObject({
            name: '.',
            path: '',
            type: 'directory',
            bytes: 566,
            files: 6,
        });
        expect(tree.children?.map((c) => c.path)).toEqual(['a', 'root.bin']);
        const a = tree.children![0]!;
        expect(a.children?.map((c) => c.name)).toEqual(['big.bin', 'b', 's3']);
        expect(a.omitted).toEqual({ entries: 2, files: 2, bytes: 3 });
        const b = a.children![1]!;
        expect(b.children).toBeUndefined(); // deeper than the tree depth
        expect(b).toMatchObject({ bytes: 50, files: 1 });
    });

    it('evaluates budgets and turns on the reports they need', async () => {
        const root = await fixture({ a: 'same', b: 'same' });
        const result = await analyze(root, { budgets: ['size<=1k', 'duplicates=0', 'files<10'] });
        expect(result.duplicates?.count).toBe(1);
        expect(result.budgets?.map((b) => b.passed)).toEqual([true, false, true]);
        const more = await analyze(root, { budgets: ['large=0', 'empty=0', 'stale=0'] });
        expect(more.largeFiles).toBeDefined();
        expect(more.emptyFiles).toBeDefined();
        expect(more.staleFiles).toBeDefined();
    });
});

describe('analyze: robustness', () => {
    it.skipIf(isWindows || isRoot)('records unreadable directories and keeps going', async () => {
        const root = await fixture({ 'ok.txt': 'x', 'locked/secret.txt': 'x' });
        await chmod(join(root, 'locked'), 0o000);
        try {
            const result = await analyze(root);
            expect(result.summary.files).toBe(1);
            expect(result.summary.errors).toBe(1);
            expect(result.errors).toEqual([
                { path: 'locked', code: 'EACCES', message: 'permission denied' },
            ]);
        } finally {
            await chmod(join(root, 'locked'), 0o755);
        }
    });

    it('can be aborted', async () => {
        const root = await fixture({});
        for (let i = 0; i < 50; i++) {
            await mkdir(join(root, `d${i}`), { recursive: true });
            await writeFile(join(root, `d${i}`, 'f.txt'), 'x');
        }
        const controller = new AbortController();
        controller.abort();
        await expect(analyze(root, { signal: controller.signal })).rejects.toBeInstanceOf(
            AbortError
        );
        const late = new AbortController();
        const promise = analyze(root, { signal: late.signal, concurrency: 1 });
        late.abort();
        await expect(promise).rejects.toBeInstanceOf(AbortError);
    });

    it('reports scan progress', async () => {
        const root = await fixture({ 'a.txt': 'x', 'b/c.txt': 'y' });
        const seen: number[] = [];
        await analyze(root, {
            onProgress: (p) => p.phase === 'scan' && seen.push(p.files),
            progressInterval: 1,
        });
        expect(seen.at(-1)).toBe(2);
    });

    it('handles an empty directory', async () => {
        const root = await fixture({});
        const result = await analyze(root, { duplicates: true, empty: true, tree: true });
        expect(result.summary).toMatchObject({ files: 0, directories: 0, bytes: 0 });
        expect(result.duplicates?.count).toBe(0);
        expect(result.tree).toMatchObject({ files: 0, bytes: 0 });
    });
});

describe('analyze: scoped budgets', () => {
    const tree = {
        'dist/app.js': bytes(3000),
        'dist/assets/logo.png': bytes(2000),
        'dist/assets/icons/a.svg': bytes(500),
        'docs/guide.md': bytes(100),
        'top.txt': bytes(10),
    };

    it('measures each folder from the totals of the one scan', async () => {
        const root = await fixture(tree);
        const result = await analyze(root, {
            tree: { depth: 3 },
            budgets: [
                'dist:size<=5500',
                'dist:size<5500',
                'dist:files=3',
                'dist:dirs=2',
                'dist/assets:size=2500',
                'dist/assets/icons:dirs=0',
                'docs:disk>0',
                'size=5610',
            ],
        });
        expect(result.budgets?.map((b) => [b.rule, b.actual, b.passed])).toEqual([
            ['dist:size<=5500', 5500, true],
            ['dist:size<5500', 5500, false],
            ['dist:files=3', 3, true],
            ['dist:dirs=2', 2, true],
            ['dist/assets:size=2500', 2500, true],
            ['dist/assets/icons:dirs=0', 0, true],
            ['docs:disk>0', expect.any(Number), true],
            ['size=5610', 5610, true],
        ]);
        // The same numbers the tree reports.
        const dist = result.tree?.children?.find((c) => c.name === 'dist');
        expect(dist).toMatchObject({ bytes: 5500, files: 3 });
        expect(result.budgets?.[0]).toEqual({
            rule: 'dist:size<=5500',
            scope: 'dist',
            metric: 'size',
            operator: '<=',
            limit: 5500,
            actual: 5500,
            passed: true,
        });
        expect(result.budgets?.at(-1)).not.toHaveProperty('scope');
        expect(result.budgets?.at(-1)).not.toHaveProperty('unmatched');
    });

    it('judges nested and repeated scopes independently', async () => {
        const root = await fixture(tree);
        const result = await analyze(root, {
            budgets: ['dist/assets:files=2', 'dist:files=3', 'dist/assets:files=2', '.:files=5'],
        });
        expect(result.budgets?.map((b) => b.passed)).toEqual([true, true, true, true]);
    });

    it('fails a folder it did not find, whatever the operator, and says why', async () => {
        const root = await fixture({
            ...tree,
            '.gitignore': 'build/\n',
            'build/out.js': 'x',
            'logs/a.log': 'x',
        });
        const result = await analyze(root, {
            gitignore: true,
            exclude: ['logs/'],
            maxDepth: 1,
            budgets: [
                'nope:files=0',
                'nope/deeper:size<1',
                'top.txt:files=1',
                'top.txt/x:files=0',
                'build:files=0',
                'logs:size<1MB',
                'dist/assets:files>=0',
                'dist:files=1',
            ],
        });
        expect(result.budgets?.map((b) => [b.unmatched, b.actual, b.passed])).toEqual([
            ['missing', 0, false],
            ['missing', 0, false],
            ['not-a-directory', 0, false],
            ['missing', 0, false],
            ['not-scanned', 0, false],
            ['not-scanned', 0, false],
            ['not-scanned', 0, false],
            // dist is scanned, but with depth 1 only its own files count.
            [undefined, 1, true],
        ]);
    });

    it.skipIf(isWindows)(
        'reports a symlinked folder as not a folder, and measures it with -L',
        async () => {
            const root = await fixture({
                ...tree,
                link: { symlink: 'dist' },
                file: { symlink: 'top.txt' },
            });
            const plain = await analyze(root, { budgets: ['link:files=3', 'file:files=1'] });
            expect(plain.budgets?.map((b) => b.unmatched)).toEqual([
                'not-a-directory',
                'not-a-directory',
            ]);
            const followed = await analyze(root, {
                followSymlinks: true,
                budgets: ['dist:files=3', 'link:files>=0', 'file:files=1'],
            });
            // With -L, the folder is entered once, as "dist"; the link's rule reads its totals (3.10).
            expect(
                followed.budgets?.map((b) => [b.unmatched, b.passed, b.actual, b.measuredAt])
            ).toEqual([
                [undefined, true, 3, undefined],
                [undefined, true, 3, 'dist'],
                ['not-a-directory', false, 0, undefined],
            ]);
        }
    );

    it.skipIf(isWindows)('counts hard-linked data in the folder that sorts first', async () => {
        const root = await fixture({
            'a/x.bin': bytes(4 * KiB),
            'b/y.bin': { hardlink: 'a/x.bin' },
        });
        const once = await analyze(root, { budgets: ['a:size=4096', 'b:size=0', 'b:files=0'] });
        expect(once.budgets?.map((b) => b.passed)).toEqual([true, true, true]);
        const every = await analyze(root, {
            countHardlinks: true,
            budgets: ['a:size=4096', 'b:size=4096', 'b:files=1'],
        });
        expect(every.budgets?.map((b) => b.passed)).toEqual([true, true, true]);
    });

    it.skipIf(isWindows)('matches folder names that contain ":"', async () => {
        const root = await fixture({ 'a:b/c.txt': 'xyz' });
        const result = await analyze(root, { budgets: ['a:b:size=3'] });
        expect(result.budgets?.[0]).toMatchObject({ scope: 'a:b', actual: 3, passed: true });
    });

    it('matches names exactly, letter case included', async () => {
        const root = await fixture(tree);
        const result = await analyze(root, { budgets: ['Dist:files=3'] });
        // On a case-insensitive file system the folder exists under another spelling.
        expect(result.budgets?.[0]?.passed).toBe(false);
        expect(['missing', 'not-scanned']).toContain(result.budgets?.[0]?.unmatched);
    });

    it('rejects a metric that cannot be scoped', async () => {
        const root = await fixture(tree);
        await expect(analyze(root, { budgets: ['dist:wasted<1'] })).rejects.toThrow(
            /can't be scoped/
        );
    });
});

describe('analyze: pattern budgets', () => {
    const packages = {
        'packages/a/dist/x.js': bytes(1000),
        'packages/b/dist/x.js': bytes(3000),
        'packages/b/dist/deep/dist/y.js': bytes(500),
        'packages/c/dist/x.js': bytes(2000),
        'packages/c/src/z.ts': bytes(10),
        'packages/dist/top.js': bytes(5),
    };

    it('judges every matching folder on its own and lists those that fail', async () => {
        const root = await fixture(packages);
        const result = await analyze(root, {
            budgets: [
                'packages/*/dist:size<=5000',
                'packages/*/dist:size<=2000',
                'packages/*/dist:size<1000',
                'packages/*/dist:size>=1000',
                'packages/*/dist:files=1',
                'packages/*/dist:size!=3500',
            ],
        });
        const [all, some, none, atLeast, equal, notEqual] = result.budgets!;
        expect(all).toEqual({
            rule: 'packages/*/dist:size<=5000',
            pattern: 'packages/*/dist',
            metric: 'size',
            operator: '<=',
            limit: 5000,
            actual: 3500, // the folder closest to the limit
            passed: true,
            matched: 3,
            failures: [],
        });
        expect(some).toMatchObject({
            actual: 3500,
            passed: false,
            matched: 3,
            failures: [{ path: 'packages/b/dist', actual: 3500 }],
        });
        expect(none).toMatchObject({
            actual: 3500, // the folder furthest past the limit
            failures: [
                { path: 'packages/a/dist', actual: 1000 },
                { path: 'packages/b/dist', actual: 3500 },
                { path: 'packages/c/dist', actual: 2000 },
            ],
        });
        expect(atLeast).toMatchObject({ actual: 1000, passed: true });
        expect(equal).toMatchObject({
            actual: 2,
            passed: false,
            failures: [{ path: 'packages/b/dist', actual: 2 }],
        });
        expect(notEqual).toMatchObject({
            actual: 3500,
            passed: false,
            failures: [{ path: 'packages/b/dist', actual: 3500 }],
        });
    });

    it('matches like a root-anchored gitignore glob', async () => {
        const root = await fixture({
            ...packages,
            'apps/web1/a.txt': 'x',
            'apps/web2/a.txt': 'x',
            'apps/webx/a.txt': 'x',
            '[odd]/a.txt': 'x',
        });
        const result = await analyze(root, {
            budgets: [
                '**/dist:files<0',
                'packages/**/dist:files<0',
                'packages/*:files<0',
                'apps/web?:files<0',
                'apps/web[12]:files<0',
                '[[]odd]:files<0',
                '*:files<0',
            ],
        });
        const failed = result.budgets!.map((b) => b.failures!.map((f) => f.path));
        expect(failed[0]).toEqual([
            'packages/a/dist',
            'packages/b/dist',
            'packages/b/dist/deep/dist',
            'packages/c/dist',
            'packages/dist',
        ]);
        expect(failed[1]).toEqual(failed[0]);
        expect(failed[2]).toEqual(['packages/a', 'packages/b', 'packages/c', 'packages/dist']);
        expect(failed[3]).toEqual(['apps/web1', 'apps/web2', 'apps/webx']);
        expect(failed[4]).toEqual(['apps/web1', 'apps/web2']);
        expect(failed[5]).toEqual(['[odd]']);
        expect(failed[6]).toEqual(['[odd]', 'apps', 'packages']);
    });

    it('fails a pattern that matches no folder', async () => {
        const root = await fixture(packages);
        const result = await analyze(root, {
            budgets: ['apps/*/dist:size<1MB', 'packages/*/dist:files=0'],
        });
        expect(result.budgets?.[0]).toMatchObject({
            actual: 0,
            passed: false,
            matched: 0,
            failures: [],
        });
        expect(result.budgets?.[0]).not.toHaveProperty('unmatched');
    });

    it('sees only the folders the scan entered', async () => {
        const root = await fixture({ ...packages, '.gitignore': 'packages/c/\n' });
        const result = await analyze(root, {
            gitignore: true,
            exclude: ['packages/a/'],
            budgets: ['packages/*/dist:files>=0'],
        });
        expect(result.budgets?.[0]?.matched).toBe(1);
        const shallow = await analyze(root, {
            maxDepth: 2,
            budgets: ['packages/*/dist:files>=0', 'packages/*:files>=0'],
        });
        expect(shallow.budgets?.map((b) => b.matched)).toEqual([0, 4]);
    });
});

describe('analyze: more scoped metrics', () => {
    const OLD = new Date('2015-01-01T00:00:00Z');

    it('measures largest, large, empty and stale per folder and per pattern', async () => {
        const root = await fixture({
            'a/big.bin': bytes(3000),
            'a/sub/bigger.bin': bytes(5000),
            'a/sub/empty.txt': '',
            'a/old.txt': { content: 'old', mtime: OLD },
            'b/small.bin': bytes(100),
            'b/empty.txt': '',
            'b/sub/old.txt': { content: 'o', mtime: OLD },
            'c/none.txt': 'x',
        });
        const result = await analyze(root, {
            largeFiles: 1000,
            stale: '2020-01-01',
            budgets: [
                'a:largest=5000',
                'a/sub:largest=5000',
                'b:largest=100',
                'a:large=2',
                'b:large=0',
                'a:empty=1',
                'b:empty=1',
                'a:stale=1',
                'b/sub:stale=1',
                '*:largest<=5000',
                '*:empty=0',
                '*:stale=0',
            ],
        });
        expect(result.budgets?.map((b) => [b.rule, b.actual, b.passed])).toEqual([
            ['a:largest=5000', 5000, true],
            ['a/sub:largest=5000', 5000, true],
            ['b:largest=100', 100, true],
            ['a:large=2', 2, true],
            ['b:large=0', 0, true],
            ['a:empty=1', 1, true],
            ['b:empty=1', 1, true],
            ['a:stale=1', 1, true],
            ['b/sub:stale=1', 1, true],
            ['*:largest<=5000', 5000, true],
            ['*:empty=0', 1, false],
            ['*:stale=0', 1, false],
        ]);
        expect(result.budgets?.[10]?.failures?.map((f) => f.path)).toEqual(['a', 'b']);
    });

    it('turns on the reports a scoped rule needs', async () => {
        const root = await fixture({ 'a/x.txt': 'x' });
        const result = await analyze(root, { budgets: ['a:large=0', '*:empty=0', 'a:stale=0'] });
        expect(result.largeFiles).toBeDefined();
        expect(result.emptyFiles).toBeDefined();
        expect(result.staleFiles).toBeDefined();
        expect(result.budgets?.every((b) => b.passed)).toBe(true);
    });

    it.skipIf(isWindows || isRoot)(
        'counts unreadable paths in the folder they are in',
        async () => {
            const root = await fixture({
                'a/ok.txt': 'x',
                'a/locked/secret.txt': 'x',
                'b/ok.txt': 'x',
            });
            await chmod(join(root, 'a', 'locked'), 0o000);
            try {
                const result = await analyze(root, {
                    budgets: ['a:errors=1', 'a/locked:errors=1', 'b:errors=0', '*:errors=0'],
                });
                expect(result.budgets?.map((b) => [b.actual, b.passed])).toEqual([
                    [1, true],
                    [1, true],
                    [0, true],
                    [1, false],
                ]);
                expect(result.budgets?.[3]?.failures).toEqual([{ path: 'a', actual: 1 }]);
            } finally {
                await chmod(join(root, 'a', 'locked'), 0o755);
            }
        }
    );
});
