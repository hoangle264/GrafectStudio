import type { ContactType, ContactVariant, Instruction } from './model.js';
export type Role = 'load' | 'and' | 'or' | 'anl' | 'orl' | 'mps' | 'mrd' | 'mpp' | 'modifier' | 'con' | 'end' | 'output';
export interface ContactInfo {
    role: 'load' | 'and' | 'or';
    variant: ContactVariant;
    type: ContactType;
    compare?: string;
}
/** Contact details, or undefined when the instruction is not a contact. */
export declare function contactInfo(name: string): ContactInfo | undefined;
export declare function roleOf(instr: Instruction): Role;
export declare function inputCount(instr: Instruction): number | 'all';
export declare function isRailInstruction(instr: Instruction): boolean;
/** Constants start with '#', '$', a quote, a digit or a sign: '#10', '$FF', '"abc"', '-2.5', '+12'. */
export declare function isConstant(operand: string): boolean;
/**
 * The device an instruction names, the one its end-of-line comment is about. Timers and counters
 * give theirs by number, written as a constant: 'TMR #20 #20' is timer T20 (KV STUDIO 11 export,
 * its HTML ladder shows T20), 'TMR @0 #100' the local timer @T0, 'C #3 #10 R000' counter C3.
 * A TIMER or COUNTER variable stays as written. Otherwise: the first operand that is not a constant.
 */
export declare function deviceOf(instr: Instruction): string | undefined;
/**
 * Text drawn for an output or a box: the instruction as written, except that a timer or counter
 * shows its device in place of the number: 'TMR T20 #20' for 'TMR #20 #20'.
 */
export declare function instructionLabel(instr: Instruction): string;
