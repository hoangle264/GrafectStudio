import type { Module, Rung } from './model.js';
import type { Mark, RungChange } from './diff.js';
import { type SvgOptions } from './svg.js';
export declare const PAGE_STYLE = "\nbody{margin:16px;font:13px \"Segoe UI\",sans-serif;background:var(--kvl-bg,#fff);color:var(--kvl-fg,#2b2b2b)}\nh1{font-size:16px;margin:0 0 4px} h2{font-size:14px;margin:20px 0 6px}\n.kvl-summary{color:var(--kvl-muted,#777);margin-bottom:12px}\n.kvl-rungrow{margin:0 0 4px}\ntable.kvl-diff{border-collapse:collapse}\ntable.kvl-diff td{vertical-align:top;padding:2px 8px 2px 0;border-bottom:1px solid var(--kvl-line,#eee)}\n.kvl-tag{font:11px Consolas,monospace;color:var(--kvl-muted,#777)}\n.kvl-equal svg{opacity:.5}\n.kvl-rungrow.kvl-hl-added,.kvl-rungrow.kvl-hl-removed,.kvl-rungrow.kvl-hl-changed{border-left:3px solid var(--kvl-hl);padding-left:6px}\n.kvl-hl-added{--kvl-hl:#3fa34d}.kvl-hl-removed{--kvl-hl:#d9534f}.kvl-hl-changed{--kvl-hl:#d4a017}\n.kvl-trailing{color:var(--kvl-comment,#2a7a3b);font:12px \"Segoe UI\",sans-serif;margin:8px 0 0 12px;white-space:pre-wrap}\n.kvl-diag{color:var(--kvl-warning,#a15c00);font:12px Consolas,monospace;margin:2px 0}\n@media (prefers-color-scheme: dark){\n  :root{--kvl-bg:#1e1e1e;--kvl-fg:#d4d4d4;--kvl-muted:#9a9a9a;--kvl-comment:#6a9955;--kvl-line:#333;\n        --kvl-added:#2e4b2e;--kvl-removed:#5a2a2a;--kvl-changed:#5a4a20}\n}\n";
export interface SectionOptions {
    /** Hover text for each symbol, passed to renderRungSvg. */
    tooltip?: SvgOptions['tooltip'];
    /** Prefix of the element ids, to keep several modules apart on one page. Default 'm0'. */
    idPrefix?: string;
    /** Rungs to colour, by rung index: one side of a diff (sideHighlights). */
    highlights?: ReadonlyMap<number, RungHighlight>;
}
/** How one rung of one side of a diff is coloured. */
export interface RungHighlight {
    /** 'added' or 'removed': the whole rung (only on its own side); 'changed': the marks. */
    change: Mark['change'];
    marks?: readonly Mark[];
    /** Short text under the rung: 'rung mới', 'giống 80%', 'comment đổi'. */
    tag: string;
}
/**
 * The rungs of one side of a diff that carry a change, for moduleSection: on side a the removed rungs and the
 * changed parts of modified ones, on side b the added rungs and the changed parts. Rungs equal but for their
 * comment are tagged without colour marks.
 */
export declare function sideHighlights(changes: readonly RungChange[], side: 'a' | 'b'): Map<number, RungHighlight>;
/** Columns that fit every rung of these modules, so the right rails line up. */
export declare function rungWidth(modules: readonly Module[]): number;
/** Short title of a rung: number, line, and 'sub' after END. */
export declare function rungTitle(r: Rung): string;
/** Lower-case text a search box can look in: the logic, the rung comments and the device comments. */
export declare function rungSearchText(r: Rung, deviceComments: Record<string, string>): string;
/**
 * The rungs of a module, one <div class="kvl-rungrow" id="<prefix>-r<index>"> each, then the
 * comments after the last rung. Problems found while reading are listed under their rung.
 */
export declare function moduleSection(module: Module, options?: SectionOptions): string;
export declare function renderModuleHtml(module: Module, title?: string): string;
export interface DiffPageOptions extends SectionOptions {
    title?: string;
    /** Leave out rungs that did not change. Default false. */
    changesOnly?: boolean;
}
export interface DiffCounts {
    equal: number;
    modified: number;
    added: number;
    removed: number;
    /** Same rungs whose comment changed, plus a changed comment after the last rung. */
    comments: number;
}
export declare function countChanges(a: Module, b: Module, changes: readonly RungChange[]): DiffCounts;
export declare function countsText(c: DiffCounts): string;
/**
 * Old version on the left, new on the right; added green, removed red, changed amber. One <tr> per
 * change: rows that carry a change have the class kvl-change, unchanged ones kvl-equal.
 */
export declare function diffSection(a: Module, b: Module, changes: readonly RungChange[], options?: DiffPageOptions): string;
export declare function renderDiffHtml(a: Module, b: Module, changes: readonly RungChange[], options?: DiffPageOptions): string;
