import type { Instruction, Rung } from './model.js';
import type { Mark } from './diff.js';
import { type RungLayout } from './layout.js';
export interface SvgOptions {
    /** Minimum width in columns, to line up the right rail of several rungs. */
    width?: number;
    /** Device comments shown under each device (Module.deviceComments). */
    deviceComments?: Record<string, string>;
    /** Diff marks to highlight (RungChange marksA or marksB). */
    marks?: readonly Mark[];
    /** Highlight the whole rung: 'added' or 'removed' rungs of a diff. */
    whole?: Mark['change'];
    /** Show the rung comments above the ladder. Default true. */
    rungComments?: boolean;
    /** Text before the rung comments, e.g. the rung number. */
    title?: string;
    /** Put the default style inside the SVG. Default true; turn off when the page has STYLE. */
    embedStyle?: boolean;
    /**
     * Hover text for each contact, output and box, given its instruction and the device it names
     * (deviceOf). Returning text wraps the symbol in a <g> with that <title>.
     */
    tooltip?: (instr: Instruction, device: string | undefined) => string | undefined;
}
export declare const CELL_W = 100;
export declare const ROW_H = 64;
/** Default look. Override the variables in the host page to theme it. */
export declare const STYLE = "\n.kvl-wire,.kvl-sym{stroke:var(--kvl-fg,#2b2b2b);stroke-width:1.5;fill:none}\n.kvl-rail{stroke:var(--kvl-fg,#2b2b2b);stroke-width:3}\n.kvl-boxfill{fill:var(--kvl-bg,#fff)}\n.kvl-label{fill:var(--kvl-fg,#2b2b2b);font:12px Consolas,monospace}\n.kvl-name{fill:var(--kvl-fg,#2b2b2b);font:bold 12px Consolas,monospace}\n.kvl-pin{fill:var(--kvl-muted,#777);font:10px Consolas,monospace}\n.kvl-cmt{fill:var(--kvl-comment,#2a7a3b);font:11px \"Segoe UI\",sans-serif}\n.kvl-title{fill:var(--kvl-muted,#777);font:12px \"Segoe UI\",sans-serif}\n.kvl-rungcmt{fill:var(--kvl-comment,#2a7a3b);font:12px \"Segoe UI\",sans-serif}\n.kvl-added{fill:var(--kvl-added,#caecc8)}\n.kvl-removed{fill:var(--kvl-removed,#f9bebe)}\n.kvl-changed{fill:var(--kvl-changed,#f9dca4)}\n";
export declare function renderRungSvg(rung: Rung, options?: SvgOptions): string;
export declare function renderLayoutSvg(layout: RungLayout, head: readonly string[], options?: SvgOptions): string;
export declare function esc(value: string): string;
