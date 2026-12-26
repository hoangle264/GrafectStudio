"use strict";

// Symbols of the monitoring screens (docs/DESIGN_MONITOR_SCREEN.md, section 7), as SVG text. An item is drawn around
// its own origin; monitor-screen-ui.ts puts it in place. Colours are classes in css/monitor-screen.css.
namespace GrafcetStudioMonitorSymbols {
  type Item = GrafcetStudioProject.MonitorItem;
  const M = GrafcetStudioMonitorScreen;

  /** Lines of a device label. */
  export interface LabelText { tag: string; name: string; state: string; }
  /** What a step item shows. */
  export interface FlowText { title: string; step: string; waiting: string; color: string; }

  const n = (item: Item, key: string): number => M.numberOf(item, key);
  const rect = (cls: string, x: number, y: number, w: number, h: number, rx = 0): string =>
    `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ''}/>`;
  const label = (cls: string, x: number, y: number, value: string, anchor = ''): string =>
    `<text class="${cls}" x="${x}" y="${y}"${anchor ? ` text-anchor="${anchor}"` : ''}>${esc2(value)}</text>`;

  /** `stops`: points of a servo axis, spread evenly. Classes ms-moves, ms-lsl, ms-now... mark what monitor-live-ui.ts changes. */
  export function symbol(item: Item, flow?: FlowText, stops: number[] = []): string {
    const w = n(item, 'width'), h = n(item, 'height');
    switch (item.type) {
      case 'cylinder': {
        const half = M.cylinderHalf(item);
        return rect('ms-rod ms-moves', -half + 4, -3, 2 * half + 14, 6, 1) + rect('ms-body', -half, -12, 2 * half, 24, 2)
          + `<circle class="ms-sensor ms-lsl" cx="${-half + 8}" cy="19" r="4"/><circle class="ms-sensor ms-lsh" cx="${half - 8}" cy="19" r="4"/>`;
      }
      case 'servo':
        return rect('ms-body', -w / 2 - 18, -12, 18, 24, 2) + rect('ms-rail', -w / 2, -2, w, 4, 1) + rect('ms-rail', w / 2 - 2, -11, 4, 22, 1)
          + stops.map((_, i) => rect('ms-stop', -w / 2 + 15 + i / Math.max(1, stops.length - 1) * M.travelOf(item), -7, 2, 14)).join('')
          + rect('ms-slide ms-moves', -w / 2 + 3, -14, 26, 28, 2);
      case 'lamp':
        return '<circle class="ms-lamp" cy="-6" r="11"/>' + label('ms-name', 0, 20, M.textOf(item, 'label'), 'middle') + label('ms-state', 0, 34, '', 'middle');
      case 'number':
        return label('ms-dim', -w / 2 + 5, -9, M.textOf(item, 'label'))
          + `<text class="ms-value" x="${-w / 2 + 5}" y="10"><tspan class="ms-num">–</tspan><tspan class="ms-unit" dx="7">${esc2(M.textOf(item, 'unit'))}</tspan></text>`
          + (item.props.low !== null && item.props.high !== null ? rect('ms-scale', -w / 2 + 5, 16, M.scaleWidth(item), 3)
            + rect('ms-range', -w / 2 + 5 + M.scaleWidth(item) / 4, 16, M.scaleWidth(item) / 2, 3) + `<rect class="ms-mark" x="${-w / 2 + 4}" y="13" width="3" height="9" style="display:none"/>` : '');
      case 'step': {
        const f = flow || { title: '', step: '', waiting: '', color: '' };
        return `<rect x="0" y="-11" width="3" height="33" fill="${esc2(f.color)}"/>`
          + `<text class="ms-name" x="11"><tspan class="ms-tag">${esc2(f.title)}</tspan><tspan class="ms-now" dx="12">${esc2(f.step)}</tspan></text>`
          + `<text class="ms-dim" x="11" y="19">Đang chờ: <tspan class="ms-tag ms-wait">${esc2(f.waiting)}</tspan></text>`;
      }
      case 'text':
        return `<text class="ms-note" style="font-size:${n(item, 'size')}px">${esc2(M.textOf(item, 'text'))}</text>`;
      case 'rect':
        return rect('ms-block ms-shade' + n(item, 'shade'), -w / 2, -h / 2, w, h, Math.min(6, h / 6));
      default:
        return rect('ms-unknown', -30, -20, 60, 40) + label('ms-dim', 0, 4, '?', 'middle');
    }
  }

  /** The label stands beside the symbol and does not turn with it; text runs away from the symbol. */
  export function deviceLabel(item: Item, lines: LabelText): string {
    const x = n(item, 'labelX'), middle = Math.abs(x + M.LABEL_W / 2) < 35;
    const at = middle ? M.LABEL_W / 2 : x > -M.LABEL_W / 2 ? 5 : M.LABEL_W - 5, anchor = middle ? 'middle' : x > -M.LABEL_W / 2 ? 'start' : 'end';
    return `<rect class="ms-hit" width="${M.LABEL_W}" height="${M.LABEL_H}" rx="3"/>` + label('ms-tag', at, 14, lines.tag, anchor)
      + label('ms-dim ms-small', at, 29, lines.name.toUpperCase(), anchor) + label('ms-state', at, 44, lines.state, anchor) + label('ms-info ms-small', at, 58, '', anchor);
  }

  /** Square 1 = error, triangle 2 = warning: told apart without the colour. Drawn around 0, 0. */
  export function badge(level: 1 | 2): string {
    return (level === 1 ? '<path d="M-9-9H9V9H-9z"/>' : '<path d="M0-10L11 9H-11z"/>') + `<text text-anchor="middle" y="${level === 1 ? 5 : 7}">${level}</text>`;
  }

  /** Picture of a kind in the library. */
  export function icon(type: string): string {
    const item: Item = { id: 'icon', type, x: 0, y: 0, angle: 0, props: {} };
    (M.specOf(type)?.fields || []).forEach(field => { item.props[field.key] = field.def; });
    if (type === 'servo') item.props.width = 90;
    if (type === 'number') item.props.width = 84;
    if (type === 'text') item.props.text = 'Abc';
    if (type === 'step') return '<svg viewBox="0 0 90 40" aria-hidden="true"><text class="ms-tag" x="8" y="17">S4 Đẩy phôi</text><path class="ms-iconline" d="M8 28h70"/></svg>';
    const b = M.boxOf(item), low = type === 'lamp' ? 28 : 0;
    return `<svg viewBox="${b.x - 2} ${b.y - 2} ${b.w + 4} ${b.h + 4 - low}" aria-hidden="true">${low ? '<circle class="ms-lamp" cy="-4" r="11"/>' : symbol(item)}</svg>`;
  }
}
