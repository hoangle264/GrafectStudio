using System.Text.RegularExpressions;

namespace GrafcetStudio.App.Services.KvStudio;

/// <summary>A reason the load stopped, worded for the user.</summary>
/// <param name="moduleBroken">A module was left half replaced: the project must not be saved by the app.</param>
public sealed class KvFailure(string message, bool moduleBroken = false) : Exception(message)
{
    public bool ModuleBroken { get; } = moduleBroken;
}

/// <summary>
/// The KV STUDIO main window title, e.g. "KV STUDIO -[Editor: KV-8000] - [Test]": the mode and PLC model, then the
/// project name with "*" while it has unsaved changes.
/// </summary>
public sealed record KvTitle(string Mode, string Model, string Project, bool Dirty)
{
    private static readonly Regex Pattern = new(
        @"^KV STUDIO\s*-\s*\[(?<mode>[^:\]]*)(?::\s*(?<model>[^\]]*))?\]\s*-\s*\[(?<project>[^\]]*)\]",
        RegexOptions.CultureInvariant);

    /// <summary>The editor; in monitor, online edit and simulator modes the program must not be touched.</summary>
    public bool IsEditor => string.Equals(Mode, "Editor", StringComparison.OrdinalIgnoreCase);

    public static KvTitle? Parse(string? title)
    {
        if (string.IsNullOrWhiteSpace(title)) return null;
        var match = Pattern.Match(title.Trim());
        if (!match.Success) return null;
        var project = match.Groups["project"].Value.Trim();
        return new KvTitle(
            match.Groups["mode"].Value.Trim(),
            match.Groups["model"].Value.Trim(),
            project.Trim('*').Trim(),
            project.StartsWith('*') || project.EndsWith('*'));
    }
}

/// <summary>
/// One open KV STUDIO project, as the loader needs it. The real one (<see cref="KvStudioSession"/>) drives the
/// window of KV STUDIO; the tests use a fake. Every method throws <see cref="KvFailure"/> when it cannot do its part.
/// </summary>
public interface IKvStudioSession : IDisposable
{
    KvTitle Title { get; }

    /// <summary>Path of the open project's .kpr file, or null when it cannot be found.</summary>
    string? ProjectFile { get; }

    /// <summary>Saves the project when it has unsaved changes.</summary>
    void Save();

    /// <summary>Names of the program modules in the project tree.</summary>
    IReadOnlyList<string> ModuleNames();

    /// <summary>
    /// File → Mnemonics list → Save: every module as &lt;module&gt;.mnm in the (new) folder. KV STUDIO saves and
    /// converts the project first and writes nothing when the conversion has errors.
    /// </summary>
    void Export(string folder);

    /// <summary>File → Mnemonics list → Read: adds a module that is not in the project yet.</summary>
    void AddModule(string module, string file);

    /// <summary>
    /// Replaces every rung of the module, also those below its ENDH, which <see cref="Export"/> does not show. When
    /// KV STUDIO refuses the text the module is as before, or the failure says it is not (<see cref="KvFailure.ModuleBroken"/>).
    /// </summary>
    void ReplaceModule(string module, string body);
}
