import type { Node, Program } from './model.js';
import { type Line } from './lines.js';
export declare function parseProgram(text: string): Program;
export declare function buildProgram(lines: readonly Line[]): Program;
/**
 * Flatten series in series and parallel in parallel, and unwrap one-child groups. This does not
 * change the drawing; an empty series inside a parallel stays as a plain wire.
 */
export declare function normalize(node: Node): Node;
