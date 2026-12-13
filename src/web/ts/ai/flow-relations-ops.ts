"use strict";

// edit-flow-relations proposals (docs/DESIGN_MCP.md, P4): the AI's add / update / delete operations applied to the
// Relations rows as read from the linked workbook, with the edit functions the Flow Relations view uses. Pure: the
// result is a draft; the page checks it with the host and shows it, and only the user's Save writes the file.

namespace GrafcetStudioAIFlowRelations {
  type Sheets = GrafcetStudioFlowRelations.Sheets;
  type SheetRow = GrafcetStudioFlowRelations.SheetRow;
  type Model = GrafcetStudioFlowRelations.Model;
  type Issue = GrafcetStudioFlowRelations.Issue;
  type Operation = GrafcetStudioAIContracts.FlowRelationOperation;

  /** One Relations row as the preview shows it: before (null = new row) and after (null = row removed). */
  export interface RowChange {
    kind: 'add' | 'update' | 'delete';
    row: number;
    before: RowText | null;
    after: RowText | null;
  }
  export interface RowText {
    case: string; source: string; signal: string; onOff: string; targets: string; var: string; comment: string; orGroup: string; step: string;
  }
  export interface Result {
    ok: boolean;
    sheets: Sheets;
    changes: RowChange[];
    /** Cases the operations add to the Cases sheet. */
    addedCases: string[];
    errors: string[];
  }

  const FR = () => GrafcetStudioFlowRelations.api;

  function same(a: unknown, b: unknown): boolean {
    return String(a == null ? '' : a).trim().toLowerCase() === String(b == null ? '' : b).trim().toLowerCase();
  }

  function cell(row: SheetRow, index: number): string {
    return String((row.cells || [])[index] || '').trim();
  }

  function targetsOf(row: SheetRow): string[] {
    return cell(row, 4).split(/[,;\s]+/).map(t => t.trim()).filter(Boolean);
  }

  export function rowText(row: SheetRow): RowText {
    return {
      case: cell(row, 0), source: cell(row, 1), signal: cell(row, 2), onOff: cell(row, 3), targets: cell(row, 4),
      var: cell(row, 5), comment: cell(row, 6), orGroup: cell(row, 7), step: cell(row, 8)
    };
  }

  function sameCells(a: SheetRow, b: SheetRow): boolean {
    const length = Math.max((a.cells || []).length, (b.cells || []).length);
    for (let i = 0; i < length; i++) if (cell(a, i) !== cell(b, i)) return false;
    return true;
  }

  /** Every Relations row that is new, gone or different, in row order. */
  export function diffRelations(before: Sheets, after: Sheets): RowChange[] {
    const changes: RowChange[] = [];
    const old: Record<number, SheetRow> = {};
    (before.relations || []).forEach(r => { old[r.row] = r; });
    const seen: Record<number, true> = {};
    (after.relations || []).forEach(function(r) {
      seen[r.row] = true;
      const was = old[r.row];
      if (!was) changes.push({ kind: 'add', row: r.row, before: null, after: rowText(r) });
      else if (!sameCells(was, r)) changes.push({ kind: 'update', row: r.row, before: rowText(was), after: rowText(r) });
    });
    (before.relations || []).forEach(function(r) {
      if (!seen[r.row]) changes.push({ kind: 'delete', row: r.row, before: rowText(r), after: null });
    });
    return changes.sort((a, b) => a.row - b.row);
  }

  function knownSource(model: Model, source: string): boolean {
    return FR().isExternal(source) || !!FR().findFlow(model, source);
  }

  function relationRow(sheets: Sheets, op: Operation, label: string, errors: string[]): SheetRow | null {
    const row = (sheets.relations || []).find(r => r.row === op.row);
    if (!row) {
      errors.push(label + ': Relations row ' + op.row + ' does not exist. Call get_flow_relations for the current rows.');
      return null;
    }
    if (!targetsOf(row).some(t => same(t, op.flow))) {
      errors.push(label + ': Relations row ' + op.row + ' does not apply to ' + op.flow + '. Call get_flow_relations for the rows of that flow.');
      return null;
    }
    return row;
  }

  function addOne(sheets: Sheets, model: Model, op: Operation, label: string, errors: string[]): Sheets {
    const source = String(op.source || '').trim();
    const signal = String(op.signal || '').trim();
    if (!knownSource(model, source)) {
      errors.push(label + ': source "' + source + '" is neither a flow of the Flows sheet nor "' + GrafcetStudioFlowRelations.EXTERNAL + '".');
      return sheets;
    }
    const caseName = op.var === 'Wait' ? '' : String(op.case || '').trim();
    const duplicate = (sheets.relations || []).some(r => targetsOf(r).some(t => same(t, op.flow)) && same(cell(r, 5), op.var)
      && same(cell(r, 1), source) && same(cell(r, 2), signal) && same(cell(r, 0) || model.normalCase, caseName || model.normalCase)
      && (op.var !== 'Wait' || same(cell(r, 8), op.step)));
    if (duplicate) {
      errors.push(label + ': ' + op.flow + ' already has this ' + op.var + ' condition (' + source + ' ' + signal + '). Use update to change it.');
      return sheets;
    }
    return FR().addRelation(sheets, {
      case: caseName, source, signal, on: op.on !== false, targets: [op.flow.trim()], var: op.var as GrafcetStudioFlowRelations.Var,
      comment: String(op.comment || ''), orGroup: String(op.orGroup || ''), step: op.var === 'Wait' ? Number(op.step) : undefined
    }, model.normalCase || GrafcetStudioFlowRelations.DEFAULT_NORMAL_CASE);
  }

  function updateOne(sheets: Sheets, model: Model, op: Operation, label: string, errors: string[]): Sheets {
    const row = relationRow(sheets, op, label, errors);
    if (!row) return sheets;
    if (op.case != null && !same(op.case || model.normalCase, cell(row, 0) || model.normalCase)) {
      errors.push(label + ': the Case of a row cannot be changed; delete the row and add a new one.');
      return sheets;
    }
    if (op.step != null && !same(cell(row, 5), 'Wait')) {
      errors.push(label + ': step only applies to Wait rows; row ' + op.row + ' is ' + (cell(row, 5) || 'empty') + '.');
      return sheets;
    }
    if (op.source != null && !knownSource(model, op.source)) {
      errors.push(label + ': source "' + op.source + '" is neither a flow of the Flows sheet nor "' + GrafcetStudioFlowRelations.EXTERNAL + '".');
      return sheets;
    }
    const fields: GrafcetStudioFlowRelations.ConditionFields = {};
    if (op.source != null) fields.source = op.source;
    if (op.signal != null) fields.signal = op.signal;
    if (op.on != null) fields.on = op.on;
    if (op.orGroup != null) fields.orGroup = op.orGroup;
    if (op.comment != null) fields.comment = op.comment;
    if (op.step != null) fields.step = Number(op.step);
    if (!Object.keys(fields).length) {
      errors.push(label + ': update gives nothing to change (source, signal, on, orGroup, comment or step).');
      return sheets;
    }
    return FR().editCondition(sheets, row.row, op.flow.trim(), fields);
  }

  function deleteOne(sheets: Sheets, op: Operation, label: string, errors: string[]): Sheets {
    const row = relationRow(sheets, op, label, errors);
    return row ? FR().removeTargets(sheets, [row.row], [op.flow.trim()]) : sheets;
  }

  /**
   * Applies the operations in order to a copy of the rows. Rows are named by their number in the sheets as read;
   * a row shared by several flows is split by update, and only loses the one flow by delete. Any error: nothing.
   */
  export function applyOperations(model: Model, sheets: Sheets, operations: Operation[]): Result {
    const errors: string[] = [];
    let next = sheets;
    (operations || []).forEach(function(op, index) {
      const label = 'Operation ' + index + ' (' + op.op + ' ' + op.flow + ')';
      if (!FR().findFlow(model, op.flow)) {
        errors.push(label + ': flow "' + op.flow + '" is not in the Flows sheet.');
        return;
      }
      if (op.op === 'add') next = addOne(next, model, op, label, errors);
      else if (op.op === 'update') next = updateOne(next, model, op, label, errors);
      else if (op.op === 'delete') next = deleteOne(next, op, label, errors);
    });
    if (errors.length) return { ok: false, sheets, changes: [], addedCases: [], errors };
    const addedCases = (next.cases || []).filter(r => !(sheets.cases || []).some(o => same(cell(o, 0), cell(r, 0)))).map(r => cell(r, 0));
    const changes = diffRelations(sheets, next);
    if (!changes.length) return { ok: false, sheets, changes, addedCases, errors: ['The operations change nothing.'] };
    return { ok: true, sheets: next, changes, addedCases, errors };
  }

  function issueKey(issue: Issue): string {
    return issue.severity + '|' + issue.check + '|' + String(issue.message || '').trim().toLowerCase();
  }

  /** Findings of the draft that the rows as read did not have (rows are compared by message, not number). */
  export function newIssues(before: Issue[], after: Issue[]): Issue[] {
    const had: Record<string, number> = {};
    (before || []).forEach(i => { const k = issueKey(i); had[k] = (had[k] || 0) + 1; });
    return (after || []).filter(function(i) {
      const k = issueKey(i);
      if (had[k]) { had[k]--; return false; }
      return true;
    });
  }

  export const api = { applyOperations, diffRelations, newIssues, rowText };
}
