/** One mnemonic line, split into its parts. Operands are kept verbatim. */
export interface Instruction {
    /** Upper-case name without '@' and without the type suffix: 'LD', 'ANB', 'LD=', 'MOV', 'CAL+'. */
    name: string;
    /** Type suffix without the dot: '' (.U, the default), 'S', 'D', 'L', 'F', 'DF', 'A'. */
    suffix: string;
    /** '@' before the name: runs once on the rising edge of its condition. */
    pulse: boolean;
    operands: string[];
    /** 1-based line number in the decoded file. */
    line: number;
    /** The line as written, trimmed. */
    text: string;
    /**
     * Text after ';' on the same line. KV STUDIO writes there the comment of the device in the
     * instruction (`ONDL #500 MR1606 ; Error_CY4_Extend`), aligned from column 26.
     */
    comment?: string;
}
/** Contact symbol: normally open, normally closed, rising/falling pulse, and their inverted forms. */
export type ContactVariant = 'NO' | 'NC' | 'P' | 'F' | 'PB' | 'FB';
/**
 * What a contact tests: '' a bit (LD), 'BIT' a bit of a word (BLD), 'CMP' a comparison (LD=),
 * 'WK' a weekly calendar (LDWK), 'CAL' a date calendar (LDCAL).
 */
export type ContactType = '' | 'BIT' | 'CMP' | 'WK' | 'CAL';
export interface ContactNode {
    kind: 'contact';
    instr: Instruction;
    variant: ContactVariant;
    type: ContactType;
    /** For type 'CMP': '=', '<>', '<', '>', '<=', '>='. */
    compare?: string;
}
/** INV, MEP, MEF: change the state of what is just before them, drawn in series. */
export interface ModifierNode {
    kind: 'modifier';
    instr: Instruction;
}
/** Any instruction that takes one condition (or none): OUT, SET, TMR, MOV, CALL ... */
export interface OutputNode {
    kind: 'output';
    instr: Instruction;
}
/** An instruction with several condition inputs: KEEP (2), UDT/UDC/ITVL/SFT/PID (3), FB (n). */
export interface BoxNode {
    kind: 'box';
    instr: Instruction;
    /** One condition tree per input, in mnemonic order (KEEP: set, reset; UDC: up, down, reset). */
    inputs: Node[];
}
export interface SeriesNode {
    kind: 'series';
    items: Node[];
}
export interface ParallelNode {
    kind: 'parallel';
    branches: Node[];
}
export type LeafNode = ContactNode | ModifierNode | OutputNode;
export type Node = LeafNode | BoxNode | SeriesNode | ParallelNode;
export type Severity = 'error' | 'warning' | 'info';
export interface Diagnostic {
    line: number;
    severity: Severity;
    message: string;
}
export interface Rung {
    /** 0-based position in its module. */
    index: number;
    /** 'main' before END, 'sub' between END and ENDH (subroutines, interrupts). */
    section: 'main' | 'sub';
    /** Comment lines (';' removed) written before or inside the rung. */
    comments: string[];
    body: Node;
    /** The rung's instructions in file order. */
    instructions: Instruction[];
    firstLine: number;
    lastLine: number;
    diagnostics: Diagnostic[];
}
export interface Module {
    /** From ';MODULE:<name>'; '' when the file has no module header. */
    name: string;
    /** From ';MODULE_TYPE:<n>'. */
    type?: string;
    rungs: Rung[];
    /** Comments after the last rung of the module. */
    trailingComments: string[];
    /**
     * Device comments read from the end of instruction lines, keyed by the device as written
     * ('MR1606', '@MR100', 'btnStart'). Local devices ('@...') only mean something in this module.
     */
    deviceComments: Record<string, string>;
}
export interface Program {
    /** From 'DEVICE:<n>' (57 seen on KV-8000). */
    device?: string;
    modules: Module[];
    /** Problems not tied to one rung. */
    diagnostics: Diagnostic[];
}
export declare const series: (items: Node[]) => SeriesNode;
export declare const parallel: (branches: Node[]) => ParallelNode;
