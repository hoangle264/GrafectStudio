using System.IO;
using System.Text;
using System.Text.Json;

namespace GrafcetStudio.App.Services.Ai;

/// <summary>
/// Local record of every MCP tool answer that carried project data to the AI client: when, which tool, how large.
/// The content itself is never written.
/// </summary>
public static class AiAuditLog
{
    private static readonly object Sync = new();

    public static string DefaultPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "GrafcetStudio", "ai_audit.log");

    /// <summary>An MCP tool answer that carried project data to the AI client: the tool name and its size only.</summary>
    public static void RecordToolCall(string tool, int bytes, string? path = null)
    {
        Append(JsonSerializer.Serialize(new
        {
            time = DateTimeOffset.Now.ToString("O"),
            provider = "mcp",
            tool,
            bytes
        }), path);
    }

    private static void Append(string line, string? path)
    {
        try
        {
            var target = path ?? DefaultPath;
            lock (Sync)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                File.AppendAllText(target, line + Environment.NewLine, Encoding.UTF8);
            }
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
