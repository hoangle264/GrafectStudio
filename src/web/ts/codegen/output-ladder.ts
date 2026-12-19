// Output diff drawn as ladder (docs/DESIGN_OUTPUT_DIFF.md): kvladder (src/web/vendor/kvladder) reads the
// mnemonic text of one rung and draws it as SVG, shading what changed against the loaded version. The C# host
// still splits each file into rungs and keys them; this only draws. Pure logic, no DOM: a null drawing means
// the text cannot be drawn (kvladder missing, not exactly one rung, or a warning), and the caller shows the text.
// drawFile draws a whole generated file for the "Ladder" view of the Result step, with or without a baseline.
namespace GrafcetStudioOutputLadder {
  type KvProgram = ReturnType<typeof kvladder.parseProgram>;
  type KvRung = KvProgram['modules'][number]['rungs'][number];
  type SvgOptions = NonNullable<Parameters<typeof kvladder.renderRungSvg>[1]>;

  interface ReadRung {
    rung: KvRung;
    deviceComments: Record<string, string>;
  }

  export interface Drawable {
    status: GrafcetStudioOutputDiff.Status;
    /** Current text; for deleted rungs the loaded text. */
    text: string;
    /** Loaded text, '' for new rungs. */
    oldText: string;
  }

  export interface RungDrawing {
    /** The rung as it is now (deleted rungs: as loaded), or null to show the text instead. */
    current: string | null;
    /** The loaded rung of a changed rung, shaded where it differs; null otherwise. */
    old: string | null;
  }

  function available(): boolean {
    return typeof kvladder !== 'undefined';
  }

  /** The one rung of a rung text, or null when kvladder reads no rung, several, or warns about it. */
  function read(text: string): ReadRung | null {
    if (!available() || !text) return null;
    const program = kvladder.parseProgram(text);
    const rungs = program.modules.flatMap(module => module.rungs);
    if (rungs.length !== 1) return null;
    const problems = program.diagnostics.concat(rungs[0].diagnostics).filter(d => d.severity !== 'info');
    if (problems.length) return null;
    const rung = rungs[0];
    // Section headers written by the templates (";<h1/>OUTPUT") are layout marks, not rung comments.
    rung.comments = rung.comments.filter(comment => !comment.startsWith('<'));
    const deviceComments: Record<string, string> = {};
    program.modules.forEach(module => Object.assign(deviceComments, module.deviceComments));
    return { rung, deviceComments };
  }

  /** Every rung is at least this many cells wide, so short rungs do not end at different places. */
  export const MIN_CELLS = 6;

  function svg(read: ReadRung, options: SvgOptions = {}): string {
    const width = Math.max(MIN_CELLS, options.width ?? 0);
    return kvladder.renderRungSvg(read.rung, { ...options, width, deviceComments: read.deviceComments, embedStyle: false });
  }

  /**
   * New rungs are shaded as added, deleted ones as removed. A rung whose logic or addresses changed is drawn
   * twice, now and as loaded, each with the elements that differ shaded.
   */
  function draw(change: Drawable): RungDrawing {
    const current = read(change.text);
    if (!current) return { current: null, old: null };
    if (change.status === 'new') return { current: svg(current, { whole: 'added' }), old: null };
    if (change.status === 'deleted') return { current: svg(current, { whole: 'removed' }), old: null };
    if (change.status === 'logic' || change.status === 'address') {
      const old = read(change.oldText);
      if (!old) return { current: svg(current), old: null };
      const marks = kvladder.diffTrees(old.rung.body, current.rung.body);
      // Both drawings as wide as the wider one, so the two versions line up.
      const width = Math.max(kvladder.layoutRung(current.rung).width, kvladder.layoutRung(old.rung).width);
      return { current: svg(current, { marks: marks.marksB, width }), old: svg(old, { marks: marks.marksA, width }) };
    }
    return { current: svg(current), old: null };
  }

  /** The CSS classes the drawings use; the page adds it once. Colours come from --kvl-* variables. */
  function style(): string {
    return available() ? kvladder.STYLE : '';
  }

  export interface FileLadder {
    /** Every rung of the file in order, as SVG, with the template section headers as headings. */
    html: string;
    rungs: number;
    /** Warnings and errors kvladder found, "L<line>: <message>". The rungs are drawn anyway. */
    problems: string[];
  }

  /** A template section header (";<h1/>Alarm") as its text, or null for an ordinary comment. */
  function sectionTitle(comment: string): string | null {
    const match = /^<h\d\/>\s*(.*)$/.exec(comment);
    return match ? match[1].trim() : null;
  }

  /**
   * The "Ladder" view of a generated .mnm file: every rung drawn one under the other, all as wide as the widest so
   * the right rail lines up. Null when kvladder is missing or reads no rung (not a mnemonic file).
   */
  function drawFile(text: string): FileLadder | null {
    if (!available() || !text) return null;
    const program = kvladder.parseProgram(text);
    const count = program.modules.reduce((n, module) => n + module.rungs.length, 0);
    if (!count) return null;
    const esc = kvladder.esc;
    const problems = program.diagnostics.filter(d => d.severity !== 'info').map(d => `L${d.line}: ${d.message}`);
    const out: string[] = [];
    const comments = (lines: string[]) => {
      const rest: string[] = [];
      for (const line of lines) {
        const title = sectionTitle(line);
        if (title === null) rest.push(line);
        else out.push(`<div class="od-ladder-section">${esc(title)}</div>`);
      }
      return rest;
    };
    let number = 0;
    for (const module of program.modules) {
      const width = module.rungs.reduce((w, rung) => Math.max(w, kvladder.layoutRung(rung).width), MIN_CELLS);
      for (const rung of module.rungs) {
        number++;
        const own = comments(rung.comments);
        out.push(kvladder.renderRungSvg({ ...rung, comments: own }, {
          width, deviceComments: module.deviceComments, embedStyle: false, title: `#${number} · L${rung.firstLine}`,
        }));
        rung.diagnostics.filter(d => d.severity !== 'info').forEach(d => problems.push(`L${d.line}: ${d.message}`));
      }
      const tail = comments(module.trailingComments);
      if (tail.length) out.push(`<pre class="od-ladder-tail">${esc(tail.map(c => '; ' + c).join('\n'))}</pre>`);
    }
    return { html: out.join('\n'), rungs: count, problems };
  }

  export interface OutputLadderApi {
    draw(change: Drawable): RungDrawing;
    drawFile(text: string): FileLadder | null;
    style(): string;
  }

  export const api: OutputLadderApi = { draw, drawFile, style };
}
