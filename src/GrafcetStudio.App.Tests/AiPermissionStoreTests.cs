using GrafcetStudio.App.Services.Ai;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class AiPermissionStoreTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "grafcet-aiperm-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_dir)) Directory.Delete(_dir, true);
    }

    [Fact]
    public void Grant_PersistsPerProject_AndIgnoresUnknownScopes()
    {
        new AiPermissionStore(_dir).Grant("proj-a", new[] { "variable", "io", "secrets" });

        var store = new AiPermissionStore(_dir);
        Assert.Equal(new[] { "variable", "io" }, store.Get("proj-a"));
        Assert.Empty(store.Get("proj-b"));
    }

    [Fact]
    public void Grant_KeepsTheGeneratedCodeScope()
    {
        Assert.Equal(new[] { "code" }, new AiPermissionStore(_dir).Grant("p", new[] { "code" }));
    }

    [Fact]
    public void Grant_MergesWithoutDuplicates()
    {
        var store = new AiPermissionStore(_dir);
        store.Grant("p", new[] { "variable" });
        Assert.Equal(new[] { "variable", "step" }, store.Grant("p", new[] { "variable", "step" }));
    }

    [Fact]
    public void Revoke_RemovesProjectGrants()
    {
        var store = new AiPermissionStore(_dir);
        store.Grant("p", new[] { "variable" });
        store.Revoke("p");
        Assert.Empty(store.Get("p"));
    }

    [Fact]
    public void AuditLog_RecordsToolAndSizeOnly()
    {
        var path = Path.Combine(_dir, "ai_audit.log");

        AiAuditLog.RecordToolCall("list_variables", 1234, path);
        AiAuditLog.RecordToolCall("get_diagram", 56, path);

        var lines = File.ReadAllLines(path);
        Assert.Equal(2, lines.Length);
        using var first = System.Text.Json.JsonDocument.Parse(lines[0]);
        var root = first.RootElement;
        Assert.Equal("mcp", root.GetProperty("provider").GetString());
        Assert.Equal("list_variables", root.GetProperty("tool").GetString());
        Assert.Equal(1234, root.GetProperty("bytes").GetInt32());
        Assert.Equal(new[] { "time", "provider", "tool", "bytes" }, root.EnumerateObject().Select(p => p.Name).ToArray());
    }
}
