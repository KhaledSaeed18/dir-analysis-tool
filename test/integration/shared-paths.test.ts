import type * as FsPromises from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyze } from '../../src/core/analyze.ts';
import type { AnalysisResult } from '../../src/types.ts';
import { fixture, isWindows } from '../helpers/fixture.ts';

/**
 * Paths whose `stat` and `lstat` answer late. Shared data (hard links, a
 * folder or file reached through followed symlinks) used to be counted under
 * whichever path answered first, so a slow path lost; these tests make the
 * path that should win the slow one.
 */
const slow: string[] = [];

vi.mock('node:fs/promises', async (importOriginal) => {
    const fs = await importOriginal<typeof FsPromises>();
    const delay =
        (original: typeof fs.stat) =>
        async (...args: Parameters<typeof fs.stat>): Promise<unknown> => {
            const path = String(args[0]);
            if (slow.some((part) => path.includes(part))) await sleep(40);
            return original(...args);
        };
    return { ...fs, stat: delay(fs.stat), lstat: delay(fs.lstat) };
});

afterEach(() => {
    slow.length = 0;
});

function filePaths(result: AnalysisResult): string[] {
    return result.largestFiles.map((f) => f.path).sort();
}

describe.skipIf(isWindows)('which path counts shared data', () => {
    it.each([['/a/'], ['/b/']])(
        'counts hard links under the path that sorts first (slow: %s)',
        async (marker) => {
            const root = await fixture({
                'a/one.txt': 'shared data',
                'b/two.txt': { hardlink: 'a/one.txt' },
            });
            slow.push(marker);
            const result = await analyze(root, {});
            expect(result.summary.files).toBe(1);
            expect(result.summary.hardlinks).toBe(1);
            expect(filePaths(result)).toEqual(['a/one.txt']);
            expect(result.largestDirectories.map((d) => d.path)).toEqual(['a']);
        }
    );

    it('enters a folder through its real path before any symlink to it', async () => {
        const root = await fixture({
            'real/x.txt': 'x',
            'a-link': { symlink: 'real' },
        });
        slow.push('/real');
        const result = await analyze(root, { followSymlinks: true });
        expect(filePaths(result)).toEqual(['real/x.txt']);
        expect(result.summary.directories).toBe(1);
    });

    it('enters a folder outside the root through the symlink that sorts first', async () => {
        const outside = await fixture({ 'shared/f.txt': 'f' });
        const root = await fixture({
            'b-link': { symlink: `${outside}/shared` },
            'a-link': { symlink: `${outside}/shared` },
        });
        slow.push('a-link');
        const result = await analyze(root, { followSymlinks: true });
        expect(filePaths(result)).toEqual(['a-link/f.txt']);
        expect(result.summary.symlinks).toBe(2);
    });

    it('claims a folder for its link even when another link walks into it', async () => {
        const outside = await fixture({ 'top/inner/f.txt': 'f', 'top/g.txt': 'g' });
        const root = await fixture({
            'a-top': { symlink: `${outside}/top` },
            'b-inner': { symlink: `${outside}/top/inner` },
        });
        slow.push('b-inner');
        const result = await analyze(root, { followSymlinks: true });
        // Both links are entered in the same round; inner belongs to b-inner.
        expect(filePaths(result)).toEqual(['a-top/g.txt', 'b-inner/f.txt']);
    });

    it('counts a file under its real path before a symlink to it', async () => {
        const root = await fixture({
            'z.txt': 'data',
            'a-file': { symlink: 'z.txt' },
        });
        slow.push('z.txt');
        const result = await analyze(root, { followSymlinks: true });
        expect(filePaths(result)).toEqual(['z.txt']);
        expect(result.summary.files).toBe(1);
        expect(result.summary.hardlinks).toBe(0);
    });

    it('counts a file outside the root under the symlink that sorts first', async () => {
        const outside = await fixture({ 'f.txt': 'data' });
        const root = await fixture({
            'b-file': { symlink: `${outside}/f.txt` },
            'a-file': { symlink: `${outside}/f.txt` },
        });
        slow.push('a-file');
        const result = await analyze(root, { followSymlinks: true });
        expect(filePaths(result)).toEqual(['a-file']);
    });

    it('gives the same report on every run, whichever paths answer late', async () => {
        const outside = await fixture({ 'lib/a.js': 'a', 'lib/b.js': 'bb' });
        const root = await fixture({
            'pkg/one/index.js': 'one',
            'pkg/one/lib': { symlink: `${outside}/lib` },
            'pkg/two/lib': { symlink: `${outside}/lib` },
            'pkg/two/copy.js': { hardlink: 'pkg/one/index.js' },
        });
        const stable = ({ startedAt: _s, durationMs: _d, ...rest }: AnalysisResult) => rest;
        const runs = [];
        for (const marker of [[], ['/one'], ['/two'], ['index.js']]) {
            slow.length = 0;
            slow.push(...marker);
            runs.push(stable(await analyze(root, { followSymlinks: true, tree: true })));
        }
        for (const run of runs.slice(1)) expect(run).toEqual(runs[0]);
        expect(filePaths(await analyze(root, { followSymlinks: true }))).toEqual([
            'pkg/one/index.js',
            'pkg/one/lib/a.js',
            'pkg/one/lib/b.js',
        ]);
    });
});
