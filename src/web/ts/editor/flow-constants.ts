"use strict";

// Constants named in the flows instead of a number (sheet Constants of the variable workbook,
// docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md). The generated code keeps the name, the PLC program declares it; here the
// value only serves the app's own screens. Pure logic, no DOM.
namespace GrafcetStudioConstants {
  type Constant = GrafcetStudioProject.Constant;

  const lower = (text: unknown): string => String(text ?? '').trim().toLowerCase();

  /** Values by lower-cased name; a constant whose value is not a number is left out. `except`: names that mean something else. */
  export function numbers(constants: Constant[] | undefined, except: string[] = []): Map<string, number> {
    const taken = new Set(except.map(lower));
    return new Map((constants || [])
      .filter(c => c && !taken.has(lower(c.name)) && String(c.value ?? '').trim() !== '' && Number.isFinite(Number(c.value)))
      .map(c => [lower(c.name), Number(c.value)] as [string, number]));
  }

  /** While "Target := val" is typed: the whole text with each constant in place of the value, for a datalist. Null before ":=". */
  export function assignOptions(typed: string, constants: Constant[] | undefined): { value: string; label: string }[] | null {
    const parts = /^([^:=]*:=)(\s*)(.*)$/.exec(typed);
    if (!parts) return null;
    const start = parts[1] + (parts[2] || (parts[3] ? '' : ' '));
    return (constants || []).map(c => ({ value: start + c.name, label: [c.value, c.comment].filter(Boolean).join(' | ') }));
  }

  // ---- Names nobody declares ---------------------------------------------------------------------------------

  const WORDS = new Set(['true', 'false', 'and', 'or', 'not', 'xor', 'mod', 'div']);
  const NAME = /"[^"]*"|'[^']*'|[\p{L}\p{N}_#$@%.:[\]]+(?=(\s*\()?)/gu;

  /** Names in an assigned value; numbers, PLC addresses, T#2s, $FF, texts and function names are not names. */
  function namesOf(value: string): string[] {
    const names: string[] = [];
    for (const match of value.matchAll(NAME)) {
      const token = match[0];
      const literal = /^(?:['\d.:]|K\d+$)/i.test(token) || /[#$%]/.test(token) || match[1] !== undefined || WORDS.has(token.toLowerCase());
      if (!literal && !GrafcetStudioFlowStatus.isDeviceAddress(token.replace(/:.*$/, '').replace(/\.[USDLF]$/i, ''))) names.push(token.replace(/"/g, ''));
    }
    return names;
  }

  /** Whether the Constants sheet can hold this name (VariableWorkbookReader.IsConstantName): "Label.Member" is a variable's. */
  export function canDeclare(name: string): boolean {
    return /^[\p{L}\p{N}_@#]+$/u.test(name) && !Number.isFinite(Number(name));
  }

  export interface FlowNames { flow: string; steps: GrafcetStudioProject.Step[]; transitions: GrafcetStudioProject.Transition[]; known: string[]; }
  export interface Undeclared { name: string; where: string[]; }

  /**
   * Names standing where a constant can (an assigned value, either side of a compare) that are neither a variable nor a
   * constant. `known`: labels of the flow's variables and the constants; of "Label.Member" only the label is looked at.
   */
  export function undeclared(flows: FlowNames[]): Undeclared[] {
    const found = new Map<string, Undeclared>();
    flows.forEach(flow => {
      const known = new Set(flow.known.map(lower));
      const check = (value: string, where: string): void => namesOf(value).forEach(name => {
        const key = lower(name);
        if (known.has(key) || known.has(key.split(/[.[]/)[0])) return;
        const entry = found.get(key) || { name, where: [] };
        if (entry.where.indexOf(where) < 0) entry.where.push(where);
        found.set(key, entry);
      });
      flow.steps.forEach(step => (step.actions || []).forEach(action => check(String(action.value ?? ''), flow.flow + ' › step ' + step.number)));
      flow.transitions.forEach(transition => {
        const expr = GrafcetStudioFlowStatus.parseCondition(transition.condition || '');
        if (expr) GrafcetStudioFlowStatus.comparedIn(expr).forEach(side => check(side, flow.flow + ' › ' + (transition.condition || '').trim()));
      });
    });
    return Array.from(found.values());
  }
}
