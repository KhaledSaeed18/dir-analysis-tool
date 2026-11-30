import { describe, expect, it } from 'vitest';
import { compactAnalysis, compactComparison } from '../../src/core/compact.ts';
import type { AnalysisResult, ComparisonResult } from '../../src/types.ts';

function result(): AnalysisResult {
    const file = (path: string, bytes: number) => ({
        path,
        bytes,
        modified: '2026-01-01T00:00:00.000Z',
    });
    return {
        schemaVersion: 3,
        tool: { name: 'dir-analysis-tool', version: '0.0.0' },
        root: '/r',
        startedAt: '2026-01-01T00:00:00.000Z',
        durationMs: 1,
        settings: {
            exclude: [],
            defaultExcludes: true,
            gitignore: false,
            maxDepth: null,
            followSymlinks: false,
            countHardlinks: false,
            minSize: null,
            maxSize: null,
            modifiedAfter: null,
            modifiedBefore: null,
        },
        summary: {
            bytes: 100,
            diskBytes: 100,
            files: 9,
            directories: 1,
            largestFileBytes: 40,
            symlinks: 0,
            hardlinks: 0,
            excluded: 0,
            filtered: 0,
            errors: 250,
        },
        types: {
            code: { files: 0, bytes: 0 },
            documents: { files: 0, bytes: 0 },
            images: { files: 0, bytes: 0 },
            videos: { files: 0, bytes: 0 },
            audio: { files: 0, bytes: 0 },
            archives: { files: 0, bytes: 0 },
            fonts: { files: 0, bytes: 0 },
            data: { files: 0, bytes: 0 },
            other: { files: 9, bytes: 100 },
        },
        extensions: [
            { extension: '.a', files: 3, bytes: 50 },
            { extension: '.b', files: 3, bytes: 30 },
            { extension: '.c', files: 3, bytes: 20 },
        ],
        largestDirectories: [{ path: 'd', bytes: 100, files: 9 }],
        largestFiles: [file('x.a', 40)],
        errors: Array.from({ length: 100 }, (_, i) => ({
            path: `e${i}`,
            code: 'EACCES',
            message: 'permission denied',
        })),
        largeFiles: {
            threshold: 1,
            count: 3,
            bytes: 90,
            items: [file('x', 40), file('y', 30), file('z', 20)],
        },
        duplicates: {
            count: 2,
            files: 7,
            bytes: 50,
            wastedBytes: 35,
            items: [
                { hash: 'h1', bytes: 5, wastedBytes: 20, files: ['a', 'b', 'c', 'd', 'e'] },
                { hash: 'h2', bytes: 5, wastedBytes: 5, files: ['f', 'g'] },
            ],
        },
        emptyDirectories: { count: 1, items: ['hollow'] },
    };
}

describe('compactAnalysis', () => {
    it('cuts lists, keeps totals, and reports cuts in document order', () => {
        const out = compactAnalysis(result(), { limit: 2 });
        expect(out.extensions.map((e) => e.extension)).toEqual(['.a', '.b']);
        expect(out.errors).toHaveLength(2);
        expect(out.largeFiles).toMatchObject({ count: 3, bytes: 90 });
        expect(out.largeFiles?.items).toHaveLength(2);
        expect(out.duplicates?.items[0]).toEqual({
            hash: 'h1',
            bytes: 5,
            wastedBytes: 20,
            files: ['a', 'b'],
            omittedFiles: 3,
        });
        expect(out.duplicates?.items[1]).not.toHaveProperty('omittedFiles');
        expect(out.emptyDirectories).toEqual({ count: 1, items: ['hollow'] });
        expect(out.compact).toEqual({
            limit: 2,
            truncated: true,
            omitted: {
                extensions: 1,
                errors: 248,
                'largeFiles.items': 1,
                'duplicates.items[].files': 3,
            },
        });
        expect(Object.keys(out.compact!.omitted)).toEqual([
            'extensions',
            'errors',
            'largeFiles.items',
            'duplicates.items[].files',
        ]);
        expect(Object.keys(out).at(-1)).toBe('compact');
    });

    it('does not change its input', () => {
        const input = result();
        const copy = structuredClone(input);
        compactAnalysis(input, { limit: 1 });
        expect(input).toEqual(copy);
    });

    it('accepts 0 and rejects other invalid limits', () => {
        const out = compactAnalysis(result(), { limit: 0 });
        expect(out.duplicates?.items).toEqual([]);
        expect(out.compact?.omitted['duplicates.items']).toBe(2);
        for (const limit of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(() => compactAnalysis(result(), { limit })).toThrow(RangeError);
        }
    });

    it('gives the same counts when applied twice', () => {
        const once = compactAnalysis(result(), { limit: 2 });
        const twice = compactAnalysis(once, { limit: 2 });
        expect(twice.compact).toEqual(once.compact);
        const narrower = compactAnalysis(once, { limit: 1 });
        expect(narrower.compact?.omitted).toMatchObject({
            extensions: 2,
            'duplicates.items': 1,
            'duplicates.items[].files': 4,
        });
    });
});

function comparison(added: number, removed: number, changed: number): ComparisonResult {
    const file = (i: number) => ({
        path: `f${String(i).padStart(3, '0')}`,
        bytes: 1000 - i,
        modified: '2026-01-01T00:00:00.000Z',
    });
    const files = (n: number) => Array.from({ length: n }, (_, i) => file(i));
    const summary = {
        bytes: 0,
        diskBytes: 0,
        files: 0,
        directories: 0,
        largestFileBytes: 0,
        symlinks: 0,
        hardlinks: 0,
        excluded: 0,
        filtered: 0,
        errors: 0,
    };
    const empty = { files: 0, bytes: 0 };
    const types = {
        code: empty,
        documents: empty,
        images: empty,
        videos: empty,
        audio: empty,
        archives: empty,
        fonts: empty,
        data: empty,
        other: empty,
    };
    const sum = (n: number) => files(n).reduce((total, f) => total + f.bytes, 0);
    return {
        schemaVersion: 3,
        tool: { name: 'dir-analysis-tool', version: '0.0.0' },
        startedAt: '2026-01-01T00:00:00.000Z',
        durationMs: 1,
        mode: 'size',
        left: { root: '/a', summary, types },
        right: { root: '/b', summary, types },
        delta: { bytes: 0, diskBytes: 0, files: 0, directories: 0 },
        added: { count: added, bytes: sum(added), items: files(added) },
        removed: { count: removed, bytes: sum(removed), items: files(removed) },
        changed: {
            count: changed,
            delta: -changed,
            items: files(changed).map((f) => ({
                path: f.path,
                leftBytes: 2,
                rightBytes: 1,
                delta: -1,
            })),
        },
        unchanged: 4,
        directories: [{ path: 'd', leftBytes: 1, rightBytes: 2, delta: 1 }],
    };
}

describe('compactComparison', () => {
    it('cuts the file lists, keeps every total, and names the cuts in document order', () => {
        const input = comparison(12, 3, 15);
        const out = compactComparison(input, { limit: 10 });
        expect(out.added.items).toEqual(input.added.items.slice(0, 10));
        expect(out.removed.items).toEqual(input.removed.items);
        expect(out.changed.items).toEqual(input.changed.items.slice(0, 10));
        expect([out.added.count, out.added.bytes]).toEqual([12, input.added.bytes]);
        expect([out.changed.count, out.changed.delta]).toEqual([15, -15]);
        expect(out.directories).toEqual(input.directories);
        expect(out.unchanged).toBe(4);
        expect(out.compact).toEqual({
            limit: 10,
            truncated: true,
            omitted: { 'added.items': 2, 'changed.items': 5 },
        });
        expect(Object.keys(out.compact!.omitted)).toEqual(['added.items', 'changed.items']);
        expect(Object.keys(out).at(-1)).toBe('compact');
    });

    it('says when nothing was cut', () => {
        const out = compactComparison(comparison(10, 0, 1), { limit: 10 });
        expect(out.compact).toEqual({ limit: 10, truncated: false, omitted: {} });
    });

    it('does not change its input and gives the same counts when applied twice', () => {
        const input = comparison(5, 5, 5);
        const copy = structuredClone(input);
        const once = compactComparison(input, { limit: 2 });
        expect(input).toEqual(copy);
        expect(compactComparison(once, { limit: 2 }).compact).toEqual(once.compact);
        expect(compactComparison(once, { limit: 1 }).compact?.omitted).toEqual({
            'added.items': 4,
            'removed.items': 4,
            'changed.items': 4,
        });
    });

    it('accepts 0 and rejects other invalid limits', () => {
        expect(compactComparison(comparison(1, 0, 0), { limit: 0 }).compact?.omitted).toEqual({
            'added.items': 1,
        });
        for (const limit of [-1, 1.5, Number.NaN]) {
            expect(() => compactComparison(comparison(1, 1, 1), { limit })).toThrow(RangeError);
        }
    });
});
