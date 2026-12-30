namespace GrafcetStudio.Mcp;

/// <summary>
/// How GrafcetStudio diagrams are meant to be read. They differ from textbook GRAFCET (IEC 60848) on purpose, and an AI
/// that does not know them reports normal diagrams as broken. Sent in the server instructions and by get_conventions.
/// The user adds their own rules in a notes file, read at every call, so no rebuild is needed.
/// </summary>
public static class Conventions
{
    /// <summary>Overrides the notes file path (tests).</summary>
    public const string NotesPathEnvironmentVariable = "GRAFCETSTUDIO_AI_CONVENTIONS";

    private const int MaxNotesLength = 8000;

    public const string BuiltIn =
        "- The last step of a flow returns to the initial step on its own; that connection is never drawn. " +
        "The step ticked Last step (last: true, at most one per flow) is that step; the transition after it holds the condition that ends the cycle " +
        "and leads to no step, which is right. In a flow without the mark, the one step nothing follows is the last step. " +
        "Neither is a dead end. No generated rung activates the initial step from the last one: when the flow runs again is up to its start rung " +
        "(not busy, and a start signal the user drives by hand). In Numeric mode the step value after a ticked last step is 0: no step active. " +
        "Do not report a missing loop back, a flow that never ends, or an initial step that is never re-entered.\n" +
        "- An empty transition condition is valid: it means true, or wait for the previous step to complete.\n" +
        "- The app's structural review (structuralFindings, review_diagram) already applies these rules. " +
        "An empty list means no structural problem: do not re-derive structural errors it does not report.\n" +
        "- Numeric step mode (step address mode numeric): one integer register per flow, generated as CASE. " +
        "Step values 10, 20, 30... with gaps are normal. AND-parallel branches are not allowed there by design, and there is no Done bit.\n" +
        "- Step Skip tick: the step only SETs <flow>.Skip; the user's sequence FB owns what Skip does and its reset. " +
        "CR2003 in that line is a placeholder the engineer replaces.\n" +
        "- Qualifier D: the step MOVes the time into <flow>.DelayStep and the user's sequence FB owns the timer. " +
        "Generated code has no timer on purpose.\n" +
        "- Assignment actions (Var := value) use P (on activation), P0 (on deactivation) or N (every scan); " +
        "P and P0 are written at the transition clearing, without edge bits.\n" +
        "- Flow Relations (Excel sheets Flows / Relations / Cases) are a design document only. No code is generated from them: " +
        "the user writes the interlocks between flows by hand, so their absence in generated code is not a bug.\n" +
        "- Orchestrator flows contain only macro steps, in sequence or AND-parallel, with no OR branches or jumps back.\n" +
        "- When you are not sure whether something is a convention or a mistake, ask the user instead of reporting it as an error.";

    /// <summary>%APPDATA%\GrafcetStudio\ai-conventions.md, where the user writes their own rules.</summary>
    public static string NotesPath
    {
        get
        {
            var overridePath = Environment.GetEnvironmentVariable(NotesPathEnvironmentVariable);
            if (!string.IsNullOrWhiteSpace(overridePath)) return overridePath;
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "GrafcetStudio", "ai-conventions.md");
        }
    }

    /// <summary>The built-in rules, then the user's notes when the file exists.</summary>
    public static string Text()
    {
        var notes = ReadNotes();
        return notes.Length == 0
            ? BuiltIn
            : BuiltIn + "\n\nThe user's own conventions (they take precedence over the rules above):\n" + notes;
    }

    private static string ReadNotes()
    {
        try
        {
            var path = NotesPath;
            if (!File.Exists(path)) return "";
            var text = File.ReadAllText(path).Trim();
            return text.Length > MaxNotesLength ? text[..MaxNotesLength] + "\n[cut]" : text;
        }
        catch (IOException)
        {
            return "";
        }
        catch (UnauthorizedAccessException)
        {
            return "";
        }
    }
}
