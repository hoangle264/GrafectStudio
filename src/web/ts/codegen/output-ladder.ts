// Output diff drawn as ladder (docs/DESIGN_OUTPUT_DIFF.md): kvladder (src/web/vendor/kvladder) reads the
// mnemonic text of one rung and draws it as SVG, shading what changed against the loaded version. The C# host
// still splits each file into rungs and keys them; this only draws. Pure logic, no DOM: a null drawing means
// the text cannot be drawn (kvladder missing, not exactly one rung, or a warning), and the caller shows the text.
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

  function svg(read: ReadRung, options: SvgOptions = {}): string {
    return kvladder.renderRungSvg(read.rung, { ...options, deviceComments: read.deviceComments, embedStyle: false });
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
      return { current: svg(current, { marks: marks.marksB }), old: svg(old, { marks: marks.marksA }) };
    }
    return { current: svg(current), old: null };
  }

  /** The CSS classes the drawings use; the page adds it once. Colours come from --kvl-* variables. */
  function style(): string {
    return available() ? kvladder.STYLE : '';
  }

  export interface OutputLadderApi {
    draw(change: Drawable): RungDrawing;
    style(): string;
  }

  export const api: OutputLadderApi = { draw, style };
}
