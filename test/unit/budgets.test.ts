import { describe, expect, it } from 'vitest';
import {
    describeBudget,
    describeSkip,
    evaluateBudgets,
    parseBudget,
    requiredFeatures,
} from '../../src/core/budgets.ts';
import type { ExplainReason } from '../../src/core/explain.ts';
import type { AnalysisResult, BudgetResult } from '../../src/types.ts';

describe('parseBudget', () => {
    it('parses sizes, counts, and operators', () => {
        expect(parseBudget('size<=500MB')).toEqual({
            rule: 'size<=500MB',
            metric: 'size',
            operator: '<=',
            limit: 500_000_000,
        });
        expect(parseBudget(' files < 10,000 ')).toMatchObject({
            metric: 'files',
            operator: '<',
            limit: 10_000,
        });
        expect(parseBudget('duplicates==0')).toMatchObject({ operator: '=', limit: 0 });
        expect(parseBudget('Largest != 1k')).toMatchObject({
            metric: 'largest',
            operator: '!=',
            limit: 1024,
        });
    });

    it.each([
        ['nonsense', /Invalid budget/],
        ['speed<1', /Unknown budget metric/],
        ['files<1.5', /whole number/],
        ['size<huge', /Invalid size/],
    ])('rejects %s', (rule, message) => {
        expect(() => parseBudget(rule)).toThrow(message);
    });
});

describe('budgets', () => {
    const result = {
        summary: {
            bytes: 2000,
            diskBytes: 4096,
            files: 3,
            directories: 1,
            largestFileBytes: 1500,
            errors: 0,
        },
        duplicates: { count: 1, wastedBytes: 100 },
        largeFiles: { count: 2 },
        emptyFiles: { count: 0 },
        staleFiles: { count: 4 },
    } as unknown as AnalysisResult;

    it('evaluates every operator', () => {
        const rules = [
            'size<=2000',
            'size<2000',
            'files>2',
            'files>=4',
            'dirs=1',
            'errors!=0',
            'disk>4k',
            'largest<2k',
        ];
        expect(evaluateBudgets(rules.map(parseBudget), result).map((b) => b.passed)).toEqual([
            true,
            false,
            true,
            false,
            true,
            false,
            false,
            true,
        ]);
    });

    it('reads optional reports and lists the features they need', () => {
        const budgets = ['duplicates=0', 'wasted<1k', 'large<=2', 'empty=0', 'stale<5'].map(
            parseBudget
        );
        expect(evaluateBudgets(budgets, result).map((b) => [b.actual, b.passed])).toEqual([
            [1, false],
            [100, true],
            [2, true],
            [0, true],
            [4, true],
        ]);
        expect([...requiredFeatures(budgets)].sort()).toEqual([
            'duplicates',
            'empty',
            'largeFiles',
            'stale',
        ]);
        const bare = { summary: result.summary } as unknown as AnalysisResult;
        expect(evaluateBudgets(budgets, bare).map((b) => b.actual)).toEqual([0, 0, 0, 0, 0]);
    });
});

describe('parseBudget: scoped rules', () => {
    it('takes the folder before the last ":" that a rule follows', () => {
        expect(parseBudget('dist:size<=2MB')).toEqual({
            rule: 'dist:size<=2MB',
            scope: 'dist',
            metric: 'size',
            operator: '<=',
            limit: 2_000_000,
        });
        expect(parseBudget(' public/images : files < 500 ')).toMatchObject({
            rule: 'public/images : files < 500',
            scope: 'public/images',
            metric: 'files',
            limit: 500,
        });
        expect(parseBudget('dist:DIRS=0')).toMatchObject({ scope: 'dist', metric: 'dirs' });
    });

    it.each([
        ['./dist/:size<1', 'dist'],
        ['dist//assets/.:size<1', 'dist/assets'],
        ['a/./b:size<1', 'a/b'],
    ])('normalizes %s to %s', (rule, scope) => {
        expect(parseBudget(rule).scope).toBe(scope);
    });

    it('treats the root as a whole-tree rule', () => {
        expect(parseBudget('.:size<1')).toEqual({
            rule: '.:size<1',
            metric: 'size',
            operator: '<',
            limit: 1,
        });
        expect(parseBudget('./:files=0')).not.toHaveProperty('scope');
    });

    it.skipIf(process.platform !== 'win32')('accepts \\ as a separator on Windows', () => {
        expect(parseBudget('dist\\assets:size<1').scope).toBe('dist/assets');
        expect(() => parseBudget('C:\\dist:size<1')).toThrow(/relative/);
        expect(() => parseBudget('a:b:disk<1MB')).toThrow(/relative/);
    });

    it.skipIf(process.platform === 'win32')('keeps \\ and : as part of a name elsewhere', () => {
        expect(parseBudget('a\\b:size<1').scope).toBe('a\\b');
        // On Windows "a:" is a drive, and ":" is not allowed in a name.
        expect(parseBudget('a:b:disk<1MB').scope).toBe('a:b');
    });

    it.each([
        ['/abs:size<1', /must be relative/],
        ['../x:size<1', /inside the analyzed directory/],
        ['a/../../x:size<1', /inside the analyzed directory/],
        [':size<1', /folder before ":" is empty/],
        ['  :size<1', /folder before ":" is empty/],
        ['!dist/*:size<1', /cannot start with "!"/],
        ['a/[bc:size<1', /not a valid folder pattern/],
        ['dist:duplicates=0', /duplicates can't be scoped/],
        ['dist:wasted<1', /wasted can't be scoped/],
        ['**/x:wasted<1', /wasted can't be scoped/],
        ['dist:speed<1', /Unknown budget metric/],
        ['dist:files<1.5', /whole number/],
        ['dist:nonsense', /Invalid budget/],
    ])('rejects %s', (rule, message) => {
        expect(() => parseBudget(rule)).toThrow(message);
    });

    it('keeps whole-tree rules without a scope field', () => {
        expect(Object.keys(parseBudget('size<1'))).toEqual(['rule', 'metric', 'operator', 'limit']);
    });
});

describe('evaluateBudgets: scoped rules', () => {
    it('refuses scoped rules, which need the folder totals of a scan', () => {
        const result = { summary: { bytes: 1 } } as unknown as AnalysisResult;
        expect(() => evaluateBudgets([parseBudget('dist:size<1')], result)).toThrow(
            /evaluated by analyze/
        );
    });
});

describe('parseBudget: pattern rules', () => {
    it('treats a folder with *, ? or [ as a pattern', () => {
        expect(parseBudget('packages/*/dist:size<=2MB')).toEqual({
            rule: 'packages/*/dist:size<=2MB',
            pattern: 'packages/*/dist',
            metric: 'size',
            operator: '<=',
            limit: 2_000_000,
        });
        expect(parseBudget('./packages/*/dist/:files<1').pattern).toBe('packages/*/dist');
        expect(parseBudget('**/dist:size<1').pattern).toBe('**/dist');
        expect(parseBudget('app?:size<1').pattern).toBe('app?');
        expect(parseBudget('[[]x]:size<1').pattern).toBe('[[]x]');
        expect(parseBudget('*:files<1').pattern).toBe('*');
        expect(parseBudget('!dist:size<1')).toMatchObject({ scope: '!dist' });
    });

    it('accepts every metric but duplicates and wasted, for folders and patterns', () => {
        for (const metric of ['largest', 'errors', 'large', 'empty', 'stale']) {
            expect(parseBudget(`dist:${metric}<1`)).toMatchObject({ scope: 'dist', metric });
            expect(parseBudget(`a/*:${metric}<1`)).toMatchObject({ pattern: 'a/*', metric });
        }
        expect(() => parseBudget('a/*:duplicates=0')).toThrow(/can't be scoped/);
    });

    it.skipIf(process.platform !== 'win32')('accepts \\ in patterns on Windows', () => {
        expect(parseBudget('packages\\*\\dist:size<1').pattern).toBe('packages/*/dist');
    });

    it('refuses pattern rules in evaluateBudgets', () => {
        const result = { summary: { bytes: 1 } } as unknown as AnalysisResult;
        expect(() => evaluateBudgets([parseBudget('a/*:size<1')], result)).toThrow(
            /evaluated by analyze/
        );
    });
});

describe('describeBudget', () => {
    const base = { metric: 'size', operator: '<=', limit: 2_000_000, passed: false } as const;
    it('says how a pattern fared, or why a folder has no value', () => {
        expect(describeBudget({ ...base, rule: 'x', actual: 1 }, 'iec')).toBeNull();
        expect(describeBudget({ ...base, rule: 'x', actual: 0, unmatched: 'missing' }, 'iec')).toBe(
            'folder not found'
        );
        expect(
            describeBudget({ ...base, rule: 'x', actual: 0, matched: 0, failures: [] }, 'iec')
        ).toBe('no folder matches');
        expect(
            describeBudget(
                {
                    ...base,
                    rule: 'x',
                    actual: 3e6,
                    matched: 1,
                    failures: [{ path: 'a', actual: 3e6 }],
                },
                'iec'
            )
        ).toBe('1 of 1 folder failed');
        expect(
            describeBudget(
                { ...base, rule: 'x', actual: 1_500_000, passed: true, matched: 12, failures: [] },
                'iec'
            )
        ).toBe('12 folders passed; nearest the limit 1.5 MB');
    });
});

describe('describeSkip', () => {
    const base: ExplainReason = {
        source: 'pattern',
        at: 'logs',
        ancestor: false,
        file: null,
        line: null,
        rule: 'logs/',
        index: 0,
        limit: null,
        actual: null,
        code: null,
    };
    const q = (text: string): string => `[${text}]`;

    it.each([
        [{}, 'exclude pattern 1 [logs/]'],
        [
            { source: 'default', rule: 'node_modules' },
            'default exclude [node_modules] (--all includes it)',
        ],
        [
            { source: 'gitignore', file: '.gitignore', line: 3, rule: 'build/' },
            '[.gitignore:3] [build/]',
        ],
        [
            { source: 'info-exclude', file: '.git/info/exclude', line: 1 },
            '[.git/info/exclude:1] [logs/]',
        ],
        [{ source: 'max-depth', rule: 'maxDepth', limit: 2, actual: 3 }, 'beyond --max-depth 2'],
        [{ source: 'symlink', rule: null }, 'symbolic link not followed (-L follows it)'],
        [
            { source: 'symlink', rule: null, code: 'ELOOP' },
            'symbolic link that leads nowhere (ELOOP)',
        ],
        [{ source: 'error', rule: null, code: 'EACCES' }, 'unreadable (EACCES)'],
        [{ source: 'error', rule: null }, 'unreadable'],
        [{ source: 'unknown', rule: null }, 'no single rule identified'],
        [{ ancestor: true, at: 'a' }, 'exclude pattern 1 [logs/], at [a]'],
    ] as Array<[Partial<ExplainReason>, string]>)('words %o', (change, text) => {
        expect(describeSkip({ ...base, ...change }, q)).toBe(text);
    });

    it('describes an unmatched rule with its details', () => {
        const rule: BudgetResult = {
            rule: 'Dist:size<1',
            scope: 'Dist',
            metric: 'size',
            operator: '<',
            limit: 1,
            actual: 0,
            passed: false,
            unmatched: 'missing',
        };
        expect(describeBudget(rule, 'iec')).toBe('folder not found');
        expect(describeBudget({ ...rule, similar: 'dist' }, 'iec', q)).toBe(
            'folder not found (did you mean [dist]?)'
        );
        expect(
            describeBudget({ ...rule, unmatched: 'not-scanned', skippedBy: base }, 'iec', q)
        ).toBe('folder not scanned: exclude pattern 1 [logs/]');
    });
});
