// kvladder: shared core that reads Keyence KV mnemonic lists (.mnm), builds ladder rungs, compares two
// versions and draws them as SVG. The script src/web/vendor/kvladder/kvladder.js defines the global;
// both it and the types next to it are generated in the kvladder repo (npm run bundle -- --out <here>).
declare const kvladder: typeof import('../../vendor/kvladder/types/index.js');
