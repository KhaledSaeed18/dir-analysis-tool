import type { ByteUnits } from '../format/bytes.ts';
import type { Style } from '../format/style.ts';
import { stringifyJson } from '../format/text.ts';
import type { AnalysisResult, BaselineComparison, ComparisonResult } from '../types.ts';
import { renderAnalysisCsv, renderBaselineComparisonCsv, renderComparisonCsv } from './csv.ts';
import { renderAnalysisHtml } from './html.ts';
import {
    renderAnalysisMarkdown,
    renderBaselineComparisonMarkdown,
    renderComparisonMarkdown,
} from './markdown.ts';
import { renderAnalysis, renderBaselineComparison, renderComparison } from './pretty.ts';

export const FORMATS = ['pretty', 'json', 'markdown', 'csv', 'html'] as const;
export type Format = (typeof FORMATS)[number];

export interface RenderOptions {
    style: Style;
    units: ByteUnits;
    width: number;
    limit: number;
    types: boolean;
    extensions: boolean;
}

export function renderAnalysisAs(
    format: Format,
    result: AnalysisResult,
    options: RenderOptions
): string {
    switch (format) {
        case 'pretty':
            return renderAnalysis(result, options);
        case 'json':
            return `${stringifyJson(result, 2)}\n`;
        case 'markdown':
            return renderAnalysisMarkdown(result, options);
        case 'csv':
            return renderAnalysisCsv(result);
        case 'html':
            return renderAnalysisHtml(result, { units: options.units });
    }
}

export function renderComparisonAs(
    format: Format,
    result: ComparisonResult,
    options: RenderOptions
): string {
    switch (format) {
        case 'pretty':
            return renderComparison(result, options);
        case 'json':
            return `${stringifyJson(result, 2)}\n`;
        case 'markdown':
            return renderComparisonMarkdown(result, options);
        case 'csv':
            return renderComparisonCsv(result);
        case 'html':
            throw noComparisonHtml();
    }
}

export function renderBaselineComparisonAs(
    format: Format,
    result: BaselineComparison,
    options: RenderOptions
): string {
    switch (format) {
        case 'pretty':
            return renderBaselineComparison(result, options);
        case 'json':
            return `${stringifyJson(result, 2)}\n`;
        case 'markdown':
            return renderBaselineComparisonMarkdown(result, options);
        case 'csv':
            return renderBaselineComparisonCsv(result);
        case 'html':
            throw noComparisonHtml();
    }
}

function noComparisonHtml(): RangeError {
    return new RangeError(
        'HTML output is not available for compare; use pretty, json, markdown, or csv.'
    );
}

/** File extension conventionally used for each format. */
export const FORMAT_EXTENSIONS: Record<Format, string> = {
    pretty: '.txt',
    json: '.json',
    markdown: '.md',
    csv: '.csv',
    html: '.html',
};
