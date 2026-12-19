import type { Instruction, Node, Rung } from './model.js';
export declare function nodeText(node: Node): string;
export declare function rungText(rung: Rung): string;
/** Name with '@' and suffix, then operands: '@MOV.D DM0 DM10'. */
export declare function instructionText(instr: Instruction): string;
/** Leaf texts of a node: contacts, modifiers, outputs and boxes (a box counts as one leaf). */
export declare function leaves(node: Node, out?: string[]): string[];
/**
 * Leaf texts without operands: 'C', 'C NC', 'C CMP>.D', 'OUT', '@SET', 'INV', 'KEEP'. Two rungs
 * with the same shapes in the same order differ only by their addresses.
 */
export declare function shapes(node: Node, out?: string[]): string[];
/** Texts of the outputs and boxes of a node: what the rung drives. */
export declare function outputs(node: Node, out?: string[]): string[];
