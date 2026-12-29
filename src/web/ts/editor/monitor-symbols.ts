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

  /** The picture of a picture item: `href` '' = there is none to draw, `note` says why. */
  export interface PictureText { href: string; note: string; }

  const n = (item: Item, key: string): number => M.numberOf(item, key);
  const rect = (cls: string, x: number, y: number, w: number, h: number, rx = 0): string =>
    `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ''}/>`;
  const label = (cls: string, x: number, y: number, value: string, anchor = ''): string =>
    `<text class="${cls}" x="${x}" y="${y}"${anchor ? ` text-anchor="${anchor}"` : ''}>${esc2(value)}</text>`;

  const sensor = (cls: string, x: number, y: number): string => `<circle class="ms-sensor ${cls}" cx="${x}" cy="${y}" r="4"/>`;

  /** Height of the line a group has at its top, and the width of a letter in it. */
  export const ZONE_HEAD = 22, CHAR = 7.3;
  export function foldMark(folded: boolean): string { return folded ? 'M-2 -4L3 0L-2 4z' : 'M-4 -2L0 3L4 -2z'; }
  export function shorten(value: string, length: number): string { return value.length > length ? value.slice(0, Math.max(1, length - 1)) + '…' : value; }

  /**
   * Drawn at 100 %: for an item of another size give it the unscaled one and draw what comes back larger (monNodeHtml).
   * `stops`: points of a servo axis or table, as parts of its way. Parts with ms-moves go with the axis; what the item
   * carries goes with them (monitor-screen-ui.ts). Classes ms-lsl, ms-now... mark what monitor-live-ui.ts changes.
   */
  export function symbol(item: Item, flow?: FlowText, stops: number[] = [], picture?: PictureText): string {
    const w = n(item, 'width'), h = M.heightOf(item);
    switch (item.type) {
      case 'cylinder': {
        const half = M.cylinderHalf(item);
        return rect('ms-rod ms-moves', -half + 4, -3, 2 * half + 14, 6, 1) + rect('ms-body', -half, -12, 2 * half, 24, 2)
          + (M.hasSensors(item) ? sensor('ms-lsl', -half + 8, 19) + sensor('ms-lsh', half - 8, 19) : '');
      }
      case 'rotary': {
        const sweep = n(item, 'sweep'), a = sweep * Math.PI / 180;
        const way = Math.abs(sweep) >= 360 ? '<circle class="ms-way" r="26"/>'
          : `<path class="ms-way" d="M26 0A26 26 0 ${Math.abs(sweep) > 180 ? 1 : 0} ${sweep > 0 ? 1 : 0} ${(26 * Math.cos(a)).toFixed(2)} ${(26 * Math.sin(a)).toFixed(2)}"/>`;
        // The lamps stand on the side the arm does not sweep.
        const side = sweep > 0 ? -21 : 21;
        return way + '<circle class="ms-body" r="14"/>' + rect('ms-rod ms-moves', -4, -3.5, 32, 7, 2) + '<circle class="ms-rod" r="5"/>' + (M.hasSensors(item) ? sensor('ms-lsl', -14, side) + sensor('ms-lsh', 0, side) : '');
      }
      case 'gripper':
        return rect('ms-body', 0, -15, 15, 30, 2) + rect('ms-rod ms-jaw', 15, -18, 25, 5, 1) + rect('ms-rod ms-jaw', 15, 13, 25, 5, 1);
      case 'servo':
        return rect('ms-body', -w / 2 - 18, -12, 18, 24, 2)
          // A rail that ends at the slide: monMove stretches it from the motor on. No stops, they would hang in the air.
          + (M.textOf(item, 'rail') === 'reach' ? `<g transform="translate(${-w / 2} 0)">${rect('ms-rail ms-reach', 0, -2, M.SLIDE_AT, 4)}</g>`
            : rect('ms-rail', -w / 2, -2, w, 4, 1) + rect('ms-rail', w / 2 - 2, -11, 4, 22, 1) + stops.map(at => rect('ms-stop', -w / 2 + 15 + at * M.travelOf(item), -7, 2, 14)).join(''))
          + rect('ms-slide ms-moves', -w / 2 + 3, -14, 26, 28, 2);
      case 'table': {
        const r = w / 2, back = M.textOf(item, 'way') === 'ccw' ? 360 : -360;
        // The disc has a line per station; the dot is the first one, and the mark outside shows where that stands at the start.
        const lines = stops.map((at, i) => `<g transform="rotate(${(at * back).toFixed(2)})"><path class="ms-spoke" d="M${r * 0.35} 0H${r}"/>${i ? '' : `<circle class="ms-first" cx="${r - 9}" r="4"/>`}</g>`).join('');
        return `<circle class="ms-disc" r="${r}"/><g class="ms-moves">${lines}</g><circle class="ms-body" r="${Math.min(14, r * 0.3)}"/><path class="ms-stop" d="M${r + 3} 0l8-5v10z"/>`;
      }
      case 'robot': {
        const arm = 'M0 12L-12 -14L16 -28';
        return rect('ms-body', -18, 10, 36, 12, 2) + `<path class="ms-arm" d="${arm}"/><path class="ms-arm-in" d="${arm}"/>`
          + '<circle class="ms-body" cy="10" r="6"/><circle class="ms-body" cx="-12" cy="-14" r="5"/>' + rect('ms-rod', 15, -34, 5, 12, 1) + rect('ms-rod', 20, -34, 10, 3) + rect('ms-rod', 20, -25, 10, 3);
      }
      case 'lamp':
        return '<circle class="ms-lamp" cy="-6" r="11"/>' + label('ms-name', 0, 20, M.textOf(item, 'label'), 'middle') + label('ms-state', 0, 34, '', 'middle');
      case 'number':
        return label('ms-dim', -w / 2 + 5, -9, M.textOf(item, 'label'))
          + `<text class="ms-value" x="${-w / 2 + 5}" y="10"><tspan class="ms-num">–</tspan><tspan class="ms-unit" dx="7">${esc2(M.textOf(item, 'unit'))}</tspan></text>`
          + (item.props.low !== null && item.props.high !== null ? rect('ms-scale', -w / 2 + 5, 16, M.scaleWidth(item), 3)
            + rect('ms-range', -w / 2 + 5 + M.scaleWidth(item) / 4, 16, M.scaleWidth(item) / 2, 3) + `<rect class="ms-mark" x="${-w / 2 + 4}" y="13" width="3" height="9" style="display:none"/>` : '');
      case 'pump':
        return '<circle class="ms-body ms-runs" r="18"/><path class="ms-rod" d="M-8 -10.5L12 0L-8 10.5z"/>';
      case 'valve':
        return '<rect class="ms-rod" x="-1.5" y="-20" width="3" height="20"/><path class="ms-body ms-runs" d="M-17 -11L17 11V-11L-17 11z"/>' + rect('ms-body', -9, -29, 18, 10, 1)
          + sensor('ms-lsl', -17, -24) + sensor('ms-lsh', 17, -24);
      case 'mixer':
        return rect('ms-rod', -2, 8, 4, h - 8) + `<path class="ms-body ms-runs" d="M0 ${h}L-26 ${h - 8}V${h + 8}zM0 ${h}L26 ${h - 8}V${h + 8}z"/>`
          + rect('ms-body ms-runs', -15, -14, 30, 23, 2) + label('ms-letter', 0, 2, 'M', 'middle');
      case 'tank': {
        const left = -w / 2, top = -h / 2;
        const mark = (key: string, letter: string): string => {
          if (typeof item.props[key] !== 'number') return '';
          const y = levelY(item, n(item, key) / n(item, 'max'));
          return `<path class="ms-limit" d="M${w / 2 - 12} ${y}H${w / 2}"/>` + label('ms-limit-name', w / 2 - 16, y + 4, letter, 'end');
        };
        return rect('ms-tank', left, top, w, h, 4)
          // Half full while it is drawn, to see the colour; monitor-live-ui.ts sets the real level.
          + `<rect class="ms-level ms-liquid-${esc2(M.textOf(item, 'liquid'))}" x="${left + 2}" width="${w - 4}" y="${levelY(item, 0.5)}" height="${(h - 4) / 2}"/>`
          + mark('high', 'H') + mark('low', 'L') + label('ms-dim', left + 10, top + 19, M.textOf(item, 'label'))
          + `<text class="ms-value" x="${left + 10}" y="${top + 40}"><tspan class="ms-num">–</tspan><tspan class="ms-unit" dx="7">${esc2(M.textOf(item, 'unit'))}</tspan></text>`;
      }
      case 'pipeEnd':
        // The name stays the right way up when the arrow points to the left.
        return `<path class="ms-body" d="M${-w / 2} -14H${w / 2 - 12}L${w / 2} 0L${w / 2 - 12} 14H${-w / 2}z"/>`
          + `<g${item.angle > 90 && item.angle <= 270 ? ' transform="rotate(180)"' : ''}>${label('ms-name', item.angle > 90 && item.angle <= 270 ? 4 : -4, 4, M.textOf(item, 'label'), 'middle')}</g>`;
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
      // The line at the top folds the group while viewing (monitor-live-ui.ts). ms-fold-info: devices, ms-fold-alarm: errors.
      case 'group':
        return rect('ms-zone', -w / 2, -h / 2, w, h, 4) + `<g class="ms-fold" data-fold="${esc2(item.id)}">` + rect('ms-fold-bar', -w / 2, -h / 2, w, ZONE_HEAD, 4)
          + `<path class="ms-fold-mark" transform="translate(${-w / 2 + 12} ${-h / 2 + ZONE_HEAD / 2})" d="${foldMark(false)}"/>`
          + `<text class="ms-name" x="${-w / 2 + 22}" y="${-h / 2 + 15}"><tspan class="ms-tag ms-fold-name">${esc2(shorten(M.textOf(item, 'label'), Math.floor((w - 28) / CHAR)))}</tspan><tspan class="ms-fold-info" dx="${CHAR}"></tspan><tspan class="ms-fold-alarm" dx="${CHAR}"></tspan></text></g>`;
      // Always an <image>: scripts in an SVG do not run there, and nothing of it gets into the page.
      case 'picture':
        return picture && picture.href ? `<image class="ms-picture ms-look-${esc2(M.textOf(item, 'look'))}" href="${esc2(picture.href)}" x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" style="opacity:${n(item, 'opacity') / 100}"/>`
          : rect('ms-nopicture', -w / 2, -h / 2, w, h) + label('ms-dim', 0, 4, picture ? picture.note : 'Chưa chọn ảnh', 'middle');
      default:
        return rect('ms-unknown', -30, -20, 60, 40) + label('ms-dim', 0, 4, '?', 'middle');
    }
  }

  /** Top of the liquid in a tank that is filled to `part` of it. */
  export function levelY(item: Item, part: number): number {
    const h = M.heightOf(item);
    return Math.round((h / 2 - 2 - Math.max(0, Math.min(1, part)) * (h - 4)) * 10) / 10;
  }

  /** What pipe() draws from the way of a pipe: the line, and the arrow at its end. */
  export function pipePath(points: GrafcetStudioMonitorScreen.Point[]): { line: string; arrow: string } {
    const end = points[points.length - 1], before = points[points.length - 2] || end;
    return { line: 'M' + points.map(p => p.x + ' ' + p.y).join('L'), arrow: `translate(${end.x} ${end.y}) rotate(${Math.round(Math.atan2(end.y - before.y, end.x - before.x) * 1800 / Math.PI) / 10})` };
  }

  /** A pipe lies in the axes of the screen, not in its own. ms-flow shows what flows in it, ms-pipe-hit is what the pointer finds. */
  export function pipe(points: GrafcetStudioMonitorScreen.Point[]): string {
    const { line, arrow } = pipePath(points);
    return ['ms-pipe-hit', 'ms-pipe-line', 'ms-flow'].map(cls => `<path class="${cls}" d="${line}"/>`).join('') + `<path class="ms-pipe-arrow" transform="${arrow}" d="M-11 -5.5L0 0L-11 5.5z"/>`;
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
    if (type === 'table') item.props.width = 60;
    if (type === 'text') item.props.text = 'Abc';
    if (type === 'mixer') item.props.height = 40;
    if (type === 'tank') Object.assign(item.props, { width: 46, height: 44, label: '' });
    if (type === 'pipeEnd') Object.assign(item.props, { width: 60, label: '' });
    if (type === 'group') Object.assign(item.props, { width: 100, height: 56, label: '' });
    if (type === 'pipe') return `<svg viewBox="0 0 70 34" aria-hidden="true">${pipe([{ x: 6, y: 27 }, { x: 34, y: 27 }, { x: 34, y: 8 }, { x: 64, y: 8 }])}</svg>`;
    if (type === 'step') return '<svg viewBox="0 0 90 40" aria-hidden="true"><text class="ms-tag" x="8" y="17">S4 Đẩy phôi</text><path class="ms-iconline" d="M8 28h70"/></svg>';
    if (type === 'picture') return '<svg viewBox="0 0 62 30" aria-hidden="true"><rect class="ms-body" x="11" y="1" width="40" height="28" rx="2"/><circle class="ms-rod" cx="21" cy="9" r="3"/><path class="ms-rod" d="M14 26L26 15l6 5 7-9 9 15z"/></svg>';
    const b = M.boxOf(item), low = type === 'lamp' ? 28 : 0;
    return `<svg viewBox="${b.x - 2} ${b.y - 2} ${b.w + 4} ${b.h + 4 - low}" aria-hidden="true">${low ? '<circle class="ms-lamp" cy="-4" r="11"/>' : type === 'tank' ? symbol(item).replace(/<text.*<\/text>/, '') : symbol(item, undefined, type === 'table' ? [0, 0.25, 0.5, 0.75] : [])}</svg>`;
  }
}
