namespace GrafcetStudioExcelImport {
  // Struct Data, variables and physical IO come from the variable workbook (workbook-sync.ts).

  export function parseCSV(text: string): string[][] {
    const lines = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const result: string[][] = [];
    lines.forEach(function(line) {
      if (!line.trim()) return;
      const delimiter = line.includes('\t') ? '\t' : ',';
      const columns: string[] = [];
      let current = '';
      let inQuote = false;
      for (let index = 0; index < line.length; index++) {
        const character = line[index];
        if (inQuote) {
          if (character === '"') {
            if (line[index + 1] === '"') {
              current += '"';
              index++;
            } else {
              inQuote = false;
            }
          } else {
            current += character;
          }
        } else {
          if (character === '"') inQuote = true;
          else if (character === delimiter) {
            columns.push(current.trim());
            current = '';
          } else {
            current += character;
          }
        }
      }
      columns.push(current.trim());
      result.push(columns);
    });
    return result;
  }

  export interface ExcelImportApi {
    parseCSV(text: string): string[][];
  }

  export const api: ExcelImportApi = {
    parseCSV
  };
}

GrafcetStudioInterop.registerBridge('excelImport', GrafcetStudioExcelImport.api);
