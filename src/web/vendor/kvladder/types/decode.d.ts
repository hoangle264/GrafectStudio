export type Encoding = 'utf-16le' | 'utf-16be' | 'utf-8' | 'shift_jis';
export interface Decoded {
    text: string;
    encoding: Encoding;
    bom: boolean;
}
export declare function decodeMnemonic(bytes: Uint8Array): Decoded;
