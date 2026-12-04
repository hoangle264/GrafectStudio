namespace GrafcetStudioExcelImport {
  type DeviceType = GrafcetStudioProject.DeviceType;
  type ProjectVariable = GrafcetStudioProject.ProjectVariable;
  type SiemensBlockCSVParseResult = GrafcetStudioProject.SiemensBlockCSVParseResult;
  type PlcBlock = GrafcetStudioProject.PlcBlock;

  // Struct Data, variables and physical IO come from the variable workbook (workbook-sync.ts);
  // this CSV parser is kept for the Siemens block import only.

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

  function normalizeHeader(value: unknown): string {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function getHeaderValue(columns: string[], headerIndexMap: Record<string, number>, names: string[]): string {
    for (let index = 0; index < names.length; index++) {
      const headerIndex = headerIndexMap[names[index]];
      if (headerIndex != null) return columns[headerIndex] || '';
    }
    return '';
  }

  function createBlockId(blockName: string): string {
    return 'plc-block-' + blockName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  export function parseSiemensBlockCSV(rows: string[][], deviceTypes: DeviceType[]): SiemensBlockCSVParseResult {
    const vars: ProjectVariable[] = [];
    const blocks: PlcBlock[] = [];
    const errors: string[] = [];
    const blockMap = new Map<string, PlcBlock>();
    const typeNames = new Set((deviceTypes || []).map(device => String(device && device.name || '').toLowerCase()).filter(Boolean));

    const header = (rows[0] || []).map(normalizeHeader);
    const hasHeader = header.includes('name') && (header.includes('datatype') || header.includes('type'));
    const headerIndexMap: Record<string, number> = {};
    if (hasHeader) {
      header.forEach(function(name, index) {
        if (name && headerIndexMap[name] == null) headerIndexMap[name] = index;
      });
    }

    rows.forEach(function(columns, rowIndex) {
      if (hasHeader && rowIndex === 0) return;
      const name = (hasHeader ? getHeaderValue(columns, headerIndexMap, ['name']) : (columns[0] || '')).trim();
      const dataType = (hasHeader ? getHeaderValue(columns, headerIndexMap, ['datatype', 'type']) : (columns[1] || '')).trim();
      const comment = (hasHeader ? getHeaderValue(columns, headerIndexMap, ['comment', 'description']) : (columns[2] || '')).trim();
      const blockName = (hasHeader ? getHeaderValue(columns, headerIndexMap, ['block', 'db', 'udt']) : (columns[3] || '')).trim();
      if (!name && !dataType && !blockName) return;
      if (!name || !dataType) {
        errors.push('Row ' + (rowIndex + 1) + ': missing Name or DataType');
        return;
      }

      let blockId = '';
      if (blockName) {
        const key = blockName.toLowerCase();
        let block = blockMap.get(key);
        if (!block) {
          const upper = blockName.toUpperCase();
          block = {
            id: createBlockId(blockName),
            name: blockName,
            kind: upper.startsWith('UDT') ? 'UDT' : 'DB',
            memberVarIds: [],
            comment: 'Excel import'
          };
          blockMap.set(key, block);
          blocks.push(block);
        }
        blockId = block.id;
      }

      const variableId = 'sb-' + rowIndex + '-' + Date.now();
      if (blockId) {
        const block = blocks.find(item => item.id === blockId);
        if (block) {
          if (!block.memberVarIds) block.memberVarIds = [];
          block.memberVarIds.push(variableId);
        }
      }

      vars.push({
        id: variableId,
        label: name,
        format: dataType,
        dataType: dataType,
        address: '',
        comment: comment || 'Siemens block import',
        declarationMode: 'SymbolicBlock',
        blockId: blockId,
        kind: typeNames.has(dataType.toLowerCase()) ? 'struct' : 'primitive',
        signalAddresses: {},
        _source: 'excel'
      });
    });

    return { vars, blocks, errors };
  }

  export interface ExcelImportApi {
    parseCSV(text: string): string[][];
    parseSiemensBlockCSV(rows: string[][], deviceTypes: DeviceType[]): SiemensBlockCSVParseResult;
  }

  export const api: ExcelImportApi = {
    parseCSV,
    parseSiemensBlockCSV
  };
}

GrafcetStudioInterop.registerBridge('excelImport', GrafcetStudioExcelImport.api);
