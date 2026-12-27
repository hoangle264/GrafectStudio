using System.Text.Json.Nodes;
using GrafcetStudio.App.Services.Mcp;
using GrafcetStudio.Mcp.Contracts;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>P4 of docs/DESIGN_MCP.md: submit_proposal and get_proposal_status through the MCP server exe.</summary>
public class McpProposalToolsTests
{
    [Fact]
    public void ProposalTools_AreAnsweredByThePage()
    {
        Assert.Contains(McpPipeMethods.SubmitProposal, McpPipeMethods.PageTools);
        Assert.Contains(McpPipeMethods.GetProposalStatus, McpPipeMethods.PageTools);
    }

    private static async Task<(McpPipeServer Server, List<JsonObject?> Seen)> StartAppAsync(string pipeName)
    {
        var seen = new List<JsonObject?>();
        var dispatcher = new McpRequestDispatcher(TimeSpan.FromSeconds(5))
            .Register(McpPipeMethods.SubmitProposal, (args, _) =>
            {
                lock (seen) seen.Add(args);
                return Task.FromResult<JsonNode?>(new JsonObject { ["accepted"] = true, ["proposalId"] = "mcp-1", ["status"] = "pending" });
            })
            .Register(McpPipeMethods.GetProposalStatus, (args, _) =>
            {
                lock (seen) seen.Add(args);
                if (args?["proposalId"]?.GetValue<string>() != "mcp-1") throw new McpToolErrorException("No proposal with id \"x\" was submitted.");
                return Task.FromResult<JsonNode?>(new JsonObject { ["proposalId"] = "mcp-1", ["status"] = "applied" });
            });
        var server = new McpPipeServer(pipeName, dispatcher.DispatchAsync);
        server.Start();
        await Task.Yield();
        return (server, seen);
    }

    private static string Text(CallToolResult result) => Assert.IsType<TextContentBlock>(Assert.Single(result.Content)).Text;

    [Fact]
    public async Task SubmitProposal_ForwardsTheProposalObject_AndIsNotReadOnly()
    {
        var pipeName = "GrafcetStudio.Mcp.test." + Guid.NewGuid().ToString("N");
        var (server, seen) = await StartAppAsync(pipeName);
        await using var _ = server;
        await using var client = await McpReadToolsTests.StartMcpServerExeAsync(pipeName);

        var tools = await client.ListToolsAsync();
        var submit = Assert.Single(tools, t => t.Name == "submit_proposal");
        var proposal = new Dictionary<string, object?>
        {
            ["intent"] = "create-diagram",
            ["data"] = new Dictionary<string, object?> { ["name"] = "Pick", ["unitId"] = "u1", ["diagramType"] = "Macro" },
            ["summary"] = "Add the Pick diagram"
        };
        var result = await client.CallToolAsync("submit_proposal", new Dictionary<string, object?> { ["proposal"] = proposal });

        Assert.NotEqual(true, submit.ProtocolTool.Annotations?.ReadOnlyHint);
        Assert.NotEqual(true, submit.ProtocolTool.Annotations?.DestructiveHint);
        Assert.Contains("edit-flow-relations", submit.Description);
        Assert.Contains("edit-monitor-screen", submit.Description);
        Assert.Contains("get_monitor_symbols", submit.Description);
        Assert.NotEqual(true, result.IsError);
        Assert.Equal("mcp-1", JsonNode.Parse(Text(result))!["proposalId"]!.GetValue<string>());
        var args = Assert.Single(seen)!;
        Assert.Equal("create-diagram", args["proposal"]!["intent"]!.GetValue<string>());
        Assert.Equal("Pick", args["proposal"]!["data"]!["name"]!.GetValue<string>());
    }

    [Fact]
    public async Task SubmitProposal_AcceptsAJsonString_AndRefusesANonObject()
    {
        var pipeName = "GrafcetStudio.Mcp.test." + Guid.NewGuid().ToString("N");
        var (server, seen) = await StartAppAsync(pipeName);
        await using var _ = server;
        await using var client = await McpReadToolsTests.StartMcpServerExeAsync(pipeName);

        var asString = await client.CallToolAsync("submit_proposal", new Dictionary<string, object?> { ["proposal"] = "{\"intent\":\"create-diagram\",\"data\":{}}" });
        var asNumber = await client.CallToolAsync("submit_proposal", new Dictionary<string, object?> { ["proposal"] = 3 });

        Assert.NotEqual(true, asString.IsError);
        Assert.Equal("create-diagram", Assert.Single(seen)!["proposal"]!["intent"]!.GetValue<string>());
        Assert.True(asNumber.IsError);
        Assert.Contains("proposal must be an object", Text(asNumber));
    }

    [Fact]
    public async Task GetProposalStatus_ForwardsTheTrimmedId_AndPassesPageErrors()
    {
        var pipeName = "GrafcetStudio.Mcp.test." + Guid.NewGuid().ToString("N");
        var (server, _) = await StartAppAsync(pipeName);
        await using var __ = server;
        await using var client = await McpReadToolsTests.StartMcpServerExeAsync(pipeName);

        var status = await client.CallToolAsync("get_proposal_status", new Dictionary<string, object?> { ["proposalId"] = " mcp-1 " });
        var unknown = await client.CallToolAsync("get_proposal_status", new Dictionary<string, object?> { ["proposalId"] = "x" });

        Assert.NotEqual(true, status.IsError);
        Assert.Equal("applied", JsonNode.Parse(Text(status))!["status"]!.GetValue<string>());
        Assert.True(unknown.IsError);
        Assert.Contains("No proposal with id", Text(unknown));
    }
}
