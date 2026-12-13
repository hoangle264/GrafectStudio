using System.IO;
using System.Text.Json.Nodes;
using GrafcetStudio.App.Services.Mcp;
using GrafcetStudio.Mcp.Contracts;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class McpServerTests
{
    private static string NewPipeName() => "GrafcetStudio.Mcp.test." + Guid.NewGuid().ToString("N");

    private static McpPipeServer NewServer(string pipeName, TimeSpan? timeout = null)
    {
        var dispatcher = new McpRequestDispatcher(timeout ?? TimeSpan.FromSeconds(5))
            .Register(McpPipeMethods.GetStatus, (_, _) => Task.FromResult<JsonNode?>(McpOrchestrator.BuildStatus()));
        return new McpPipeServer(pipeName, dispatcher.DispatchAsync);
    }

    [Fact]
    public async Task Dispatcher_UnknownMethod_IsAnError()
    {
        var dispatcher = new McpRequestDispatcher(TimeSpan.FromSeconds(1));

        var response = await dispatcher.DispatchAsync(new McpPipeRequest { Id = "1", Method = "nope" }, CancellationToken.None);

        Assert.False(response.Ok);
        Assert.Contains("Unknown method 'nope'", response.Error);
    }

    [Fact]
    public async Task Dispatcher_SlowHandler_TimesOutWithAReadableError()
    {
        var dispatcher = new McpRequestDispatcher(TimeSpan.FromMilliseconds(100))
            .Register("slow", async (_, _) => { await Task.Delay(TimeSpan.FromSeconds(10)); return null; });

        var response = await dispatcher.DispatchAsync(new McpPipeRequest { Id = "1", Method = "slow" }, CancellationToken.None);

        Assert.False(response.Ok);
        Assert.Contains("did not answer", response.Error);
    }

    [Fact]
    public async Task Dispatcher_HandlerThrows_ReturnsTheMessage()
    {
        var dispatcher = new McpRequestDispatcher(TimeSpan.FromSeconds(1))
            .Register("boom", (_, _) => throw new InvalidOperationException("no project"));

        var response = await dispatcher.DispatchAsync(new McpPipeRequest { Id = "1", Method = "boom" }, CancellationToken.None);

        Assert.False(response.Ok);
        Assert.Contains("no project", response.Error);
    }

    [Fact]
    public async Task Pipe_GetStatus_RoundTrips()
    {
        var pipeName = NewPipeName();
        await using var server = NewServer(pipeName);
        server.Start();

        var response = await new McpPipeClient(pipeName).SendAsync(McpPipeMethods.GetStatus, null, CancellationToken.None);

        Assert.True(response.Ok, response.Error);
        Assert.Equal("GrafcetStudio", response.Result?["app"]?.GetValue<string>());
        Assert.Equal(McpPipeProtocol.Version, response.Result?["protocolVersion"]?.GetValue<int>());
    }

    [Fact]
    public async Task Pipe_ServesSeveralRequestsInARow()
    {
        var pipeName = NewPipeName();
        await using var server = NewServer(pipeName);
        server.Start();
        var client = new McpPipeClient(pipeName);

        for (var i = 0; i < 5; i++)
        {
            var response = await client.SendAsync(McpPipeMethods.GetStatus, null, CancellationToken.None);
            Assert.True(response.Ok, response.Error);
        }
    }

    [Fact]
    public async Task Pipe_SecondServerWithTheSameName_CannotStart()
    {
        var pipeName = NewPipeName();
        await using var first = NewServer(pipeName);
        first.Start();
        await using var second = NewServer(pipeName);

        Assert.ThrowsAny<Exception>(() => second.Start());
        Assert.True(first.IsListening);
    }

    [Fact]
    public async Task Pipe_AfterStop_ClientReportsUnavailable()
    {
        var pipeName = NewPipeName();
        var server = NewServer(pipeName);
        server.Start();
        await server.StopAsync();

        var client = new McpPipeClient(pipeName, connectTimeout: TimeSpan.FromMilliseconds(200));

        await Assert.ThrowsAsync<McpAppUnavailableException>(() => client.SendAsync(McpPipeMethods.GetStatus, null, CancellationToken.None));
        Assert.False(server.IsListening);
    }

    [Fact]
    public async Task McpServerExe_ListsAndRunsGetStatus_AgainstTheApp()
    {
        var pipeName = NewPipeName();
        await using var server = NewServer(pipeName);
        server.Start();
        await using var client = await StartMcpServerExeAsync(pipeName);

        var tools = await client.ListToolsAsync();
        var result = await client.CallToolAsync("get_status", new Dictionary<string, object?>());

        Assert.Contains(tools, tool => tool.Name == "get_status");
        Assert.NotEqual(true, result.IsError);
        var text = Assert.IsType<TextContentBlock>(Assert.Single(result.Content)).Text;
        var json = JsonNode.Parse(text)!;
        Assert.True(json["connected"]!.GetValue<bool>());
        Assert.Equal("GrafcetStudio", json["app"]?["app"]?.GetValue<string>());
    }

    [Fact]
    public async Task McpServerExe_WithoutTheApp_ReturnsAToolErrorTheAiCanRelay()
    {
        await using var client = await StartMcpServerExeAsync(NewPipeName());

        var result = await client.CallToolAsync("get_status", new Dictionary<string, object?>());

        Assert.True(result.IsError);
        var text = Assert.IsType<TextContentBlock>(Assert.Single(result.Content)).Text;
        // Which one depends on whether a real GrafcetStudio window is open on this machine.
        Assert.True(text.Contains("GrafcetStudio is not running") || text.Contains("MCP server is turned off"), text);
    }

    [Fact]
    public async Task McpServerExe_SendsTheConventions_WithTheUsersNotes()
    {
        var notes = Path.Combine(Path.GetTempPath(), "gs-ai-conventions-" + Guid.NewGuid().ToString("N") + ".md");
        File.WriteAllText(notes, "- Step 0 is always the homing step.");
        try
        {
            await using var client = await StartMcpServerExeAsync(NewPipeName(), notes);

            var tools = await client.ListToolsAsync();
            var result = await client.CallToolAsync("get_conventions", new Dictionary<string, object?>());

            Assert.Contains(tools, tool => tool.Name == "get_conventions");
            Assert.NotEqual(true, result.IsError);
            var text = Assert.IsType<TextContentBlock>(Assert.Single(result.Content)).Text;
            Assert.Contains("returns to the initial step", text);
            Assert.Contains("Step 0 is always the homing step.", text);
            // The client gets the same rules at connect time, before any tool call.
            Assert.Contains("returns to the initial step", client.ServerInstructions);
            Assert.Contains("Step 0 is always the homing step.", client.ServerInstructions);
        }
        finally
        {
            File.Delete(notes);
        }
    }

    private static async Task<McpClient> StartMcpServerExeAsync(string pipeName, string? conventionsPath = null)
    {
        var dll = Path.Combine(AppContext.BaseDirectory, "mcp", "GrafcetStudio.Mcp.dll");
        if (!File.Exists(dll)) dll = Path.Combine(AppContext.BaseDirectory, "GrafcetStudio.Mcp.dll");
        Assert.True(File.Exists(dll), "MCP server not built next to the tests: " + dll);

        var transport = new StdioClientTransport(new StdioClientTransportOptions
        {
            Name = "grafcetstudio-test",
            Command = "dotnet",
            Arguments = new[] { dll },
            EnvironmentVariables = new Dictionary<string, string?>
            {
                [McpPipeProtocol.PipeNameEnvironmentVariable] = pipeName,
                // A missing file: the machine's own notes never leak into the tests.
                ["GRAFCETSTUDIO_AI_CONVENTIONS"] = conventionsPath ?? Path.Combine(Path.GetTempPath(), "gs-no-conventions.md")
            }
        });
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        return await McpClient.CreateAsync(transport, cancellationToken: timeout.Token);
    }
}
