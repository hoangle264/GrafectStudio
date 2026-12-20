import type { Module, Program } from './model.js';
import { type DiffOptions, type RungChange } from './diff.js';
export * from './model.js';
export { decodeMnemonic, type Decoded, type Encoding } from './decode.js';
export { lexLines, tokenize, makeInstruction, type Line } from './lines.js';
export { contactInfo, roleOf, inputCount, isRailInstruction, isConstant, deviceOf, instructionLabel, type Role, type ContactInfo } from './instructions.js';
export { parseProgram, buildProgram, normalize } from './rungs.js';
export { nodeText, rungText, instructionText, leaves, outputs, shapes } from './canonical.js';
export { diffRungs, diffTrees, similarity, type DiffOptions, type Mark, type RungChange } from './diff.js';
export { matchSequences } from './sequence.js';
export { layoutRung, layoutNode, minWidth, heightOf, hasOutput, isCoil, leafWidth, boxWidth, boxInputRows, contactBoxText, compareText, CELL_CHARS, type Placed, type Wire, type RungLayout, type LayoutOptions, } from './layout.js';
export { renderRungSvg, renderLayoutSvg, STYLE, CELL_W, ROW_H, esc, type SvgOptions } from './svg.js';
export { renderModuleHtml, renderDiffHtml, moduleSection, diffSection, sideHighlights, countChanges, countsText, rungTitle, rungWidth, rungSearchText, PAGE_STYLE, type DiffPageOptions, type SectionOptions, type DiffCounts, type RungHighlight, } from './html.js';
/** Decode the bytes of a .mnm file and build its program. */
export declare function readMnemonic(bytes: Uint8Array): Program;
export type ModuleChange = {
    kind: 'both';
    name: string;
    a: Module;
    b: Module;
    rungs: RungChange[];
    /** The comments after the last rung differ (KV STUDIO keeps a rung comment that has no rung after it). */
    trailingCommentsChanged: boolean;
} | {
    kind: 'removed';
    name: string;
    a: Module;
} | {
    kind: 'added';
    name: string;
    b: Module;
};
export interface DeviceCommentChange {
    device: string;
    /** undefined: the comment is new. */
    old?: string;
    /** undefined: the comment was removed. */
    new?: string;
}
/** Every device a module names: each operand, and the timer or counter a number stands for (TMR #20 → T20). */
export declare function devicesUsed(m: Module): Set<string>;
/**
 * Device comments added, removed or reworded between two versions of a module, sorted by device. Only devices
 * both versions use: a mnemonic list carries the comments of the devices it uses, so a rung that brings in a new
 * device (CR2002 ; Always ON) would show its comment as new although nothing was renamed; that rung is already
 * shown as added.
 */
export declare function diffDeviceComments(a: Module, b: Module): DeviceCommentChange[];
/** Compare two programs module by module (matched by name, in the order of the new version). */
export declare function diffPrograms(a: Program, b: Program, options?: DiffOptions): ModuleChange[];
