using System.IO;
using System.Text.Json.Nodes;
using GrafcetStudio.App.Generators;
using GrafcetStudio.App.Services;
using GrafcetStudio.App.Services.Mcp;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Mcp.Contracts;
using HandlebarsDotNet;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>P3 of docs/DESIGN_MCP.md: the read tools, the page bridge, and the codegen preview / validate tools.</summary>
public class McpReadToolsTests
{
    private static readonly string[] AllTools =
    {
        "get_status", "get_project_summary", "list_units", "list_diagrams", "get_diagram", "list_variables", "get_io_mapping",
        "list_device_types", "get_plc_config", "get_flow_relations", "get_monitor_symbols", "get_monitor_screens", "review_diagram", "validate_project", "generate_preview"
    };

    // ---- Page bridge ------------------------------------------------------------------------------

    private sealed class FakePage
    {
        public readonly List<JsonObject> Requests = new();
        public readonly List<string> Cancelled = new();
        public McpPageToolBridge Bridge { get; }

        public FakePage()
        {
            Bridge = new McpPageToolBridge(
                json => { lock (Requests) Requests.Add(JsonNode.Parse(json)!.AsObject()); return Task.CompletedTask; },
                id => { lock (Cancelled) Cancelled.Add(id); return Task.CompletedTask; });
        }

        public async Task<JsonObject> NextRequestAsync()
        {
            for (var i = 0; i < 200; i++)
            {
                lock (Requests) if (Requests.Count > 0) return Requests[^1];
                await Task.Delay(10);
            }
            throw new TimeoutException("The page got no request.");
        }
    }

    [Fact]
    public async Task PageBridge_SendsTheToolAndArgs_AndReturnsThePageResult()
    {
        var page = new FakePage();

        var call = page.Bridge.CallAsync("get_diagram", new JsonObject { ["diagramId"] = "d1" }, CancellationToken.None);
        var request = await page.NextRequestAsync();
        Assert.Equal("get_diagram", request["tool"]!.GetValue<string>());
        Assert.Equal("d1", request["args"]!["diagramId"]!.GetValue<string>());
        Assert.True(page.Bridge.Complete(request["id"]!.GetValue<string>(), true, "{\"steps\":[1,2]}", null));

        var result = await call;
        Assert.Equal(2, result!["steps"]!.AsArray().Count);
        Assert.Equal(0, page.Bridge.PendingCount);
    }

    [Fact]
    public async Task PageBridge_PageError_IsAToolErrorWithThePageMessage()
    {
        var page = new FakePage();

        var call = page.Bridge.CallAsync("list_units", null, CancellationToken.None);
        var request = await page.NextRequestAsync();
        page.Bridge.Complete(request["id"]!.GetValue<string>(), false, null, "The user denied sharing this data with the AI.");

        var error = await Assert.ThrowsAsync<McpToolErrorException>(() => call);
        Assert.Equal("The user denied sharing this data with the AI.", error.Message);
    }

    [Fact]
    public async Task PageBridge_CallerGivesUp_TellsThePageToClosePrompt()
    {
        var page = new FakePage();
        using var cts = new CancellationTokenSource();

        var call = page.Bridge.CallAsync("list_units", null, cts.Token);
        var request = await page.NextRequestAsync();
        cts.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => call);
        Assert.Equal(request["id"]!.GetValue<string>(), Assert.Single(page.Cancelled));
        Assert.Equal(0, page.Bridge.PendingCount);
        Assert.False(page.Bridge.Complete(request["id"]!.GetValue<string>(), true, "{}", null));
    }

    [Fact]
    public void PageBridge_AnswerForAnUnknownCall_IsIgnored()
    {
        Assert.False(new FakePage().Bridge.Complete("nobody", true, "{}", null));
    }

    // ---- Dispatcher ------------------------------------------------------------------------------

    [Fact]
    public async Task Dispatcher_ToolError_ReachesTheAiWithoutPrefix()
    {
        var dispatcher = new McpRequestDispatcher(TimeSpan.FromSeconds(1))
            .Register("get_diagram", (_, _) => throw new McpToolErrorException("No diagram with id or name \"x\"."));

        var response = await dispatcher.DispatchAsync(new McpPipeRequest { Id = "1", Method = "get_diagram" }, CancellationToken.None);

        Assert.False(response.Ok);
        Assert.Equal("No diagram with id or name \"x\".", response.Error);
    }

    [Fact]
    public async Task Dispatcher_PerMethodTimeout_LetsAPermissionPromptWaitLongerThanTheDefault()
    {
        var dispatcher = new McpRequestDispatcher(TimeSpan.FromMilliseconds(50))
            .Register("ask", async (_, ct) => { await Task.Delay(300, ct); return JsonValue.Create("allowed"); }, TimeSpan.FromSeconds(5));

        var response = await dispatcher.DispatchAsync(new McpPipeRequest { Id = "1", Method = "ask" }, CancellationToken.None);

        Assert.True(response.Ok, response.Error);
        Assert.Equal("allowed", response.Result!.GetValue<string>());
    }

    // ---- Codegen tools ---------------------------------------------------------------------------

    private sealed class FakeGenerator : ICodeGeneratorService
    {
        public CodegenOutput Output { get; set; } = new();
        public string? LastPlatform { get; private set; }

        public CodegenOutput Generate(string platform, CodegenPayload data)
        {
            LastPlatform = platform;
            return new CodegenOutput { Files = Output.Files.ToList(), Warnings = Output.Warnings.ToList() };
        }
    }

    private static (McpCodegenTools Tools, FakeGenerator Generator, List<(string Tool, JsonObject? Args)> Calls) NewCodegenTools(JsonNode pageAnswer)
    {
        var generator = new FakeGenerator();
        var calls = new List<(string, JsonObject?)>();
        var runner = new CodegenRunner(generator, new TemplateManager(Handlebars.Create()));
        var tools = new McpCodegenTools((tool, args, _) => { calls.Add((tool, args)); return Task.FromResult<JsonNode?>(pageAnswer.DeepClone()); }, runner);
        return (tools, generator, calls);
    }

    [Theory]
    [InlineData("keyence", "Keyence")]
    [InlineData("Keyence", "Keyence")]
    [InlineData("", "Keyence")]
    [InlineData("siemens-lad", "siemens-lad")]
    [InlineData("SIEMENS", "siemens-lad")]
    [InlineData("abb-rapid", null)]
    [InlineData("siemens-db", null)]
    public void NormalizePlatform_KnowsOnlyTheGeneratorsTheAppHas(string input, string? expected)
    {
        Assert.Equal(expected, McpCodegenTools.NormalizePlatform(input));
    }

    [Fact]
    public void ScrubPaths_HidesDriveAndNetworkPaths()
    {
        var text = McpCodegenTools.ScrubPaths(@"Template C:\Users\me\templates\x.hbs failed; see \\server\share\log.txt and S3.Done");

        Assert.DoesNotContain("Users", text);
        Assert.DoesNotContain("server", text);
        Assert.Contains("<path>", text);
        Assert.Contains("S3.Done", text);
    }

    [Fact]
    public async Task GeneratePreview_NeedsAKnownPlatform()
    {
        var (tools, _, calls) = NewCodegenTools(new JsonObject());

        var missing = await Assert.ThrowsAsync<McpToolErrorException>(() => tools.GeneratePreviewAsync(new JsonObject(), CancellationToken.None));
        var unknown = await Assert.ThrowsAsync<McpToolErrorException>(() => tools.GeneratePreviewAsync(new JsonObject { ["platform"] = "abb-rapid" }, CancellationToken.None));

        Assert.Contains("platform is required", missing.Message);
        Assert.Contains("Unknown platform", unknown.Message);
        Assert.Empty(calls);
    }

    [Fact]
    public async Task GeneratePreview_ReturnsTheFilesButNeverThePayloadPaths()
    {
        var page = new JsonObject
        {
            ["unit"] = new JsonObject { ["id"] = "u1", ["name"] = "Loader" },
            ["payload"] = new JsonObject
            {
                ["platform"] = "Keyence",
                ["outputPath"] = @"D:\Plant\secret-output",
                ["deviceLibraryPath"] = @"D:\Plant\Devices.json",
                ["flows"] = new JsonArray(),
                ["variables"] = new JsonArray()
            }
        };
        var (tools, generator, calls) = NewCodegenTools(page);
        generator.Output = new CodegenOutput
        {
            Files = { new CodegenFile { Path = "Loader/Main.mnm", Content = "LD MR100\nOUT MR101" } },
            Warnings = { @"Template D:\Plant\templates\a.hbs is old." }
        };

        var result = await tools.GeneratePreviewAsync(new JsonObject { ["platform"] = "keyence", ["unitId"] = "u1" }, CancellationToken.None);
        var json = result!.ToJsonString();

        Assert.Equal(McpPipeMethods.GeneratePreview, Assert.Single(calls).Tool);
        Assert.Equal("Keyence", calls[0].Args!["platform"]!.GetValue<string>());
        Assert.Equal("u1", calls[0].Args!["unitId"]!.GetValue<string>());
        Assert.Equal("Keyence", generator.LastPlatform);
        Assert.Equal("LD MR100\nOUT MR101", result["files"]![0]!["content"]!.GetValue<string>());
        Assert.DoesNotContain("secret-output", json);
        Assert.DoesNotContain("Plant", json);
    }

    [Fact]
    public async Task GeneratePreview_CutsLongOutput_AndOneFileCanBeAskedFor()
    {
        var page = new JsonObject { ["unit"] = new JsonObject { ["id"] = "u1" }, ["payload"] = new JsonObject { ["platform"] = "Keyence" } };
        var (tools, generator, _) = NewCodegenTools(page);
        var big = new string('x', McpCodegenTools.MaxPreviewChars);
        generator.Output = new CodegenOutput
        {
            Files =
            {
                new CodegenFile { Path = "A.mnm", Content = big },
                new CodegenFile { Path = "B.mnm", Content = "LD B" }
            }
        };

        var all = await tools.GeneratePreviewAsync(new JsonObject { ["platform"] = "keyence" }, CancellationToken.None);
        var one = await tools.GeneratePreviewAsync(new JsonObject { ["platform"] = "keyence", ["file"] = "b.mnm" }, CancellationToken.None);
        var none = await Assert.ThrowsAsync<McpToolErrorException>(() => tools.GeneratePreviewAsync(new JsonObject { ["platform"] = "keyence", ["file"] = "Z" }, CancellationToken.None));

        Assert.True(all!["files"]![1]!["truncated"]!.GetValue<bool>());
        Assert.NotNull(all["truncatedNote"]);
        Assert.Equal("LD B", Assert.Single(one!["files"]!.AsArray())!["content"]!.GetValue<string>());
        Assert.Contains("A.mnm", none.Message);
    }

    [Fact]
    public async Task GeneratePreview_GeneratorFailure_IsAToolErrorWithoutPaths()
    {
        var page = new JsonObject { ["payload"] = new JsonObject { ["platform"] = "Keyence", ["templateRootPath"] = @"C:\nowhere\templates-missing" } };
        var (tools, _, _) = NewCodegenTools(page);

        var error = await Assert.ThrowsAsync<McpToolErrorException>(() => tools.GeneratePreviewAsync(new JsonObject { ["platform"] = "keyence" }, CancellationToken.None));

        Assert.StartsWith("Code generation failed (template-loader)", error.Message);
        Assert.DoesNotContain("nowhere", error.Message);
    }

    [Fact]
    public async Task ValidateProject_CountsUnitErrorsAndDiagramFindings_AndDropsThePayloads()
    {
        var page = new JsonObject
        {
            ["units"] = new JsonArray
            {
                new JsonObject { ["unitId"] = "u1", ["unitName"] = "Loader", ["error"] = "Flow \"Pick\" has duplicate step.number 3." },
                new JsonObject { ["unitId"] = "u2", ["unitName"] = "Press", ["payload"] = new JsonObject { ["outputPath"] = @"D:\Plant\out" } }
            },
            ["diagrams"] = new JsonArray
            {
                new JsonObject
                {
                    ["id"] = "d1", ["name"] = "Pick",
                    ["findings"] = new JsonArray { new JsonObject { ["severity"] = "error" }, new JsonObject { ["severity"] = "warning" } }
                }
            }
        };
        var (tools, _, calls) = NewCodegenTools(page);

        var result = await tools.ValidateProjectAsync(new JsonObject(), CancellationToken.None);

        Assert.Equal("Keyence", calls[0].Args!["platform"]!.GetValue<string>());
        Assert.False(result!["ok"]!.GetValue<bool>());
        Assert.Equal(2, result["errorCount"]!.GetValue<int>());
        Assert.Equal(1, result["warningCount"]!.GetValue<int>());
        Assert.False(result["units"]![0]!["ok"]!.GetValue<bool>());
        Assert.True(result["units"]![1]!["ok"]!.GetValue<bool>(), result.ToJsonString());
        Assert.DoesNotContain("Plant", result.ToJsonString());
    }

    // ---- Through the MCP server exe --------------------------------------------------------------

    [Fact]
    public async Task McpServerExe_ListsEveryReadTool_AndForwardsArgumentsToTheApp()
    {
        var pipeName = "GrafcetStudio.Mcp.test." + Guid.NewGuid().ToString("N");
        JsonObject? seen = null;
        var dispatcher = new McpRequestDispatcher(TimeSpan.FromSeconds(5))
            .Register(McpPipeMethods.GetDiagram, (args, _) =>
            {
                seen = args;
                return Task.FromResult<JsonNode?>(new JsonObject { ["steps"] = new JsonArray(new JsonObject { ["number"] = 1 }) });
            })
            .Register(McpPipeMethods.ListVariables, (_, _) => throw new McpToolErrorException("The user denied sharing this data with the AI."));
        await using var server = new McpPipeServer(pipeName, dispatcher.DispatchAsync);
        server.Start();
        await using var client = await StartMcpServerExeAsync(pipeName);

        var tools = await client.ListToolsAsync();
        var diagram = await client.CallToolAsync("get_diagram", new Dictionary<string, object?> { ["diagramId"] = "  d1 " });
        var denied = await client.CallToolAsync("list_variables", new Dictionary<string, object?>());

        foreach (var name in AllTools) Assert.Contains(tools, tool => tool.Name == name);
        // submit_proposal is the one tool that is not read-only: it shows a proposal, which only the user's Apply turns into a change.
        Assert.All(tools.Where(tool => tool.Name != McpPipeMethods.SubmitProposal),
            tool => Assert.True(tool.ProtocolTool.Annotations?.ReadOnlyHint, tool.Name + " must be read-only"));
        Assert.NotEqual(true, diagram.IsError);
        Assert.Equal("d1", seen?["diagramId"]?.GetValue<string>());
        Assert.Equal(1, JsonNode.Parse(Assert.IsType<TextContentBlock>(Assert.Single(diagram.Content)).Text)!["steps"]![0]!["number"]!.GetValue<int>());
        Assert.True(denied.IsError);
        Assert.Contains("The user denied", Assert.IsType<TextContentBlock>(Assert.Single(denied.Content)).Text);
    }

    [Fact]
    public async Task McpServerExe_MonitorScreens_ForwardsTheScreenId_AndLeavesItOutWhenEmpty()
    {
        // The app hands the page every tool in PageTools; one missing there is answered "unknown method".
        Assert.Contains(McpPipeMethods.GetMonitorSymbols, McpPipeMethods.PageTools);
        Assert.Contains(McpPipeMethods.GetMonitorScreens, McpPipeMethods.PageTools);

        var pipeName = "GrafcetStudio.Mcp.test." + Guid.NewGuid().ToString("N");
        var seen = new List<string?>();
        var dispatcher = new McpRequestDispatcher(TimeSpan.FromSeconds(5))
            .Register(McpPipeMethods.GetMonitorScreens, (args, _) =>
            {
                seen.Add(args?["screenId"]?.GetValue<string>());
                return Task.FromResult<JsonNode?>(new JsonObject { ["name"] = "Trạm cấp phôi" });
            });
        await using var server = new McpPipeServer(pipeName, dispatcher.DispatchAsync);
        server.Start();
        await using var client = await StartMcpServerExeAsync(pipeName);

        await client.CallToolAsync("get_monitor_screens", new Dictionary<string, object?>());
        var one = await client.CallToolAsync("get_monitor_screens", new Dictionary<string, object?> { ["screenId"] = " ms-1 " });

        Assert.Equal(new string?[] { null, "ms-1" }, seen);
        Assert.Equal("Trạm cấp phôi", JsonNode.Parse(Assert.IsType<TextContentBlock>(Assert.Single(one.Content)).Text)!["name"]!.GetValue<string>());
    }

    internal static async Task<McpClient> StartMcpServerExeAsync(string pipeName)
    {
        var dll = Path.Combine(AppContext.BaseDirectory, "mcp", "GrafcetStudio.Mcp.dll");
        if (!File.Exists(dll)) dll = Path.Combine(AppContext.BaseDirectory, "GrafcetStudio.Mcp.dll");
        Assert.True(File.Exists(dll), "MCP server not built next to the tests: " + dll);

        var transport = new StdioClientTransport(new StdioClientTransportOptions
        {
            Name = "grafcetstudio-test",
            Command = "dotnet",
            Arguments = new[] { dll },
            EnvironmentVariables = new Dictionary<string, string?> { [McpPipeProtocol.PipeNameEnvironmentVariable] = pipeName }
        });
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        return await McpClient.CreateAsync(transport, cancellationToken: timeout.Token);
    }
}
