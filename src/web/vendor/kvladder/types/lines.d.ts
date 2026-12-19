import type { Instruction } from './model.js';
export type Line = {
    kind: 'device';
    line: number;
    value: string;
} | {
    kind: 'module';
    line: number;
    name: string;
} | {
    kind: 'moduleType';
    line: number;
    value: string;
} | {
    kind: 'comment';
    line: number;
    text: string;
} | {
    kind: 'instruction';
    line: number;
    instr: Instruction;
};
export declare function lexLines(text: string): Line[];
/** Split on whitespace, keeping "quoted strings" whole; ';' outside quotes starts a comment. */
export declare function tokenize(raw: string): {
    tokens: string[];
    comment?: string;
};
export declare function makeInstruction(tokens: string[], line: number, text: string): Instruction;
