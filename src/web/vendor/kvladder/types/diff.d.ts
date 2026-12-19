import type { Node, Rung } from './model.js';
export interface DiffOptions {
    /** Minimum similarity (0..1) to pair two different rungs as "modified". Default 0.5. */
    threshold?: number;
    /** Rungs with the same key are always paired, e.g. a step code read from the rung comment. */
    key?: (rung: Rung) => string | undefined;
}
/** A place in a rung tree: child indexes from the body (series items, parallel branches, box inputs). */
export interface Mark {
    path: number[];
    change: 'added' | 'removed' | 'changed';
}
export type RungChange = {
    kind: 'equal';
    a: Rung;
    b: Rung;
    commentChanged: boolean;
} | {
    kind: 'removed';
    a: Rung;
} | {
    kind: 'added';
    b: Rung;
} | {
    kind: 'modified';
    a: Rung;
    b: Rung;
    similarity: number;
    commentChanged: boolean;
    marksA: Mark[];
    marksB: Mark[];
};
export declare function diffRungs(a: readonly Rung[], b: readonly Rung[], options?: DiffOptions): RungChange[];
/**
 * Similarity of two rungs, 0..1. By content: shared outputs weigh 0.4, shared leaves 0.6. By
 * shape (the same instructions in the same order, other addresses): up to SHAPE_WEIGHT, so a
 * rung whose devices were all renumbered is still paired with its old version.
 */
export declare function similarity(a: Rung, b: Rung): number;
/** Marks for the differences between two rung trees. */
export declare function diffTrees(a: Node, b: Node): {
    marksA: Mark[];
    marksB: Mark[];
};
