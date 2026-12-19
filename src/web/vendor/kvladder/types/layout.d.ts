import type { BoxNode, ContactNode, Instruction, LeafNode, Node, Rung } from './model.js';
/** A node placed on the grid. `path` is the same child-index path the diff marks use. */
export interface Placed {
    node: Node;
    path: number[];
    x: number;
    y: number;
    w: number;
    h: number;
}
/** A wire between two grid points. Rows are wire rows (the middle of a cell row). */
export interface Wire {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}
export interface RungLayout {
    /** Columns between the left and the right rail. */
    width: number;
    /** Rows of the rung. */
    height: number;
    /** Leaves and boxes, where the symbols are drawn. */
    elements: Placed[];
    /** Series and parallel groups, for highlighting a whole group. */
    groups: Placed[];
    wires: Wire[];
}
export interface LayoutOptions {
    /** Minimum width in columns, to line up the right rail of several rungs. */
    width?: number;
}
/** Characters of label text that fit in one column; used to size instruction boxes. */
export declare const CELL_CHARS = 12;
/** OUT/OUB/SET/RES on one operand are drawn as a coil; every other output as a box. */
export declare function isCoil(instr: Instruction): boolean;
/**
 * Text inside a contact drawn as a box: week and calendar contacts. A comparison is a contact of one
 * cell, as KV STUDIO draws it (svg.ts), not a box.
 */
export declare function contactBoxText(c: ContactNode): string | undefined;
/** The comparison shown between the bars of a comparison contact: '<', '>=.D' ... */
export declare function compareText(c: ContactNode): string;
export declare function textCells(text: string): number;
/** Columns a leaf needs. */
export declare function leafWidth(node: LeafNode): number;
export declare function boxWidth(node: BoxNode): number;
export declare function minWidth(node: Node): number;
export declare function heightOf(node: Node): number;
/** The node drives something: an output or a box sits inside it. */
export declare function hasOutput(node: Node): boolean;
export declare function layoutRung(rung: Rung, options?: LayoutOptions): RungLayout;
export declare function layoutNode(body: Node, options?: LayoutOptions): RungLayout;
/** Rows where each input of a box enters it, relative to the box top. */
export declare function boxInputRows(node: BoxNode): number[];
