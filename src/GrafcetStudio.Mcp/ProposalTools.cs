using System.ComponentModel;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrafcetStudio.Mcp.Contracts;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace GrafcetStudio.Mcp;

/// <summary>
/// Proposal tools (docs/DESIGN_MCP.md, P4). A proposal is checked by GrafcetStudio and shown to the user in the AI
/// Preview panel; the project changes only when the user presses Apply there. Nothing is saved to disk by these tools.
/// </summary>
[McpServerToolType]
public sealed class ProposalTools
{
    internal const string SubmitDescription =
        "Proposes a change to the open GrafcetStudio project. GrafcetStudio checks it and shows it to the user in the AI Preview panel; " +
        "nothing changes until the user presses Apply, and nothing is saved to disk. The answer says whether it was accepted (shown) or rejected, with the errors to fix. " +
        "Then use get_proposal_status to see whether the user applied it.\n" +
        "proposal = { \"intent\": <one of the intents below>, \"data\": <object>, \"summary\": \"one sentence for the user\" }.\n" +
        "Intents and their data:\n" +
        "- create-variable: { variable: { label, format (BOOL, INT... or a device type), address?, comment?, signalAddresses?: { <signal>: <address> } }, bucket?: \"user\" }\n" +
        "- clone-variable: { source: { label }, variables: [ { label, format, address?, comment? } ] }\n" +
        "- map-io: { entries: [ { physicalIOId (from get_io_mapping), appVariable, status: \"mapped\", matchScore: 1 } ] }\n" +
        "- create-structure: { name, signals: [ { name, dataType (Bool, Int, DInt, Real, Word, DWord, Time...), varType (Input, Output or Var), comment? } ] }\n" +
        "- create-diagram: { name, unitId (from list_units), diagramType: \"Macro\" or \"MacroStep\", mode?: \"Auto\", " +
        "caller?: { diagramId, stepNumber } }. Creates an empty diagram. A MacroStep needs caller: the macro step (kind macro, not bound yet) of a Macro diagram " +
        "in the same unit, and a MacroPort variable with the diagram's name.\n" +
        "- create-flow: { flow: { id (an EXISTING diagram id from list_diagrams), steps: [ { id, number, label?, initial?, last? (true on the step that ends the cycle, one per flow; give it a transition with no target step), actions?: [ { qualifier (N, S, R, P...), variable, timeMs? } ] } ], " +
        "transitions: [ { id, condition } ], connections: [ { from, to } ] } }. Only adds to an existing diagram (create it first with create-diagram). " +
        "Node ids and step numbers must be new in that diagram; connections may link to its existing step and transition ids. " +
        "Variables used in actions and conditions must exist. The built-in review runs on the result.\n" +
        "- edit-flow-relations: { operations: [ { op: \"add\" | \"update\" | \"delete\", flow (the target flow code), row? (Relations row number from get_flow_relations; " +
        "update and delete), var? (Start, Interlock or Wait; add only), source? (a flow code or \"External\"), signal? (e.g. \"S3.Done\"), on?, case?, orGroup?, " +
        "step? (Wait only), comment? } ] }. Checked with the Flow Relations checks against the linked workbook. Apply only opens Flow Relations with the change " +
        "as a draft: the workbook is written when the user presses Save to Excel.\n" +
        "- edit-monitor-screen: draws or changes one monitoring screen (the \"Monitoring\" tab). { screenId, revision, operations } for a screen that is there, or " +
        "{ newScreen: { name }, operations }. Call get_monitor_symbols (kinds, settings, sizes, ports, layout rules) and get_monitor_screens (devices; with screenId the items and the revision) first. " +
        "operations run one after the other, all or nothing: { op: \"add\", ref (a name of your own), type, x, y, angle?, variable?, carrier?, props? }, " +
        "{ op: \"update\", id, x?, y?, angle?, variable?, carrier?, props? } (\"\" takes variable or carrier away; what the item carries moves along), { op: \"remove\", id }, " +
        "{ op: \"connect\", from: { item, port }, to: { item, port } } (a pipe), { op: \"order\", id, to: \"front\" | \"forward\" | \"backward\" | \"back\" }. " +
        "Where an id is asked for, a ref of an earlier add works too. You cannot see the picture: the answer has the box of every item touched and what overlaps, " +
        "so when overlaps or warnings come back, tell the user or send a better proposal. After Apply, get_proposal_status gives the real ids and the new revision.";

    private readonly AppConnection _app;

    public ProposalTools(AppConnection app)
    {
        _app = app;
    }

    [McpServerTool(Name = McpPipeMethods.SubmitProposal, ReadOnly = false, Destructive = false, Idempotent = false, OpenWorld = false)]
    [Description(SubmitDescription)]
    public async Task<string> SubmitProposal(
        [Description("The proposal: { intent, data, summary }. See the tool description for the data of each intent.")] JsonElement proposal,
        CancellationToken cancellationToken = default)
    {
        var node = proposal.ValueKind switch
        {
            JsonValueKind.Object => JsonNode.Parse(proposal.GetRawText()),
            // Some clients send an object argument as a JSON string.
            JsonValueKind.String => ParseString(proposal.GetString()),
            _ => null
        };
        if (node is not JsonObject)
        {
            throw new McpException("proposal must be an object: { \"intent\": ..., \"data\": { ... }, \"summary\": \"...\" }.");
        }
        var result = await _app.CallAsync(McpPipeMethods.SubmitProposal, new JsonObject { ["proposal"] = node }, cancellationToken);
        return result?.ToJsonString() ?? "null";
    }

    [McpServerTool(Name = McpPipeMethods.GetProposalStatus, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("What happened to a proposal sent with submit_proposal: pending (waiting for the user), applying, applied, undone or discarded. " +
                 "A pending proposal that can no longer be applied (the project changed) also returns the errors.")]
    public async Task<string> GetProposalStatus(
        [Description("The proposalId returned by submit_proposal.")] string proposalId,
        CancellationToken cancellationToken = default)
    {
        var args = new JsonObject { ["proposalId"] = (proposalId ?? string.Empty).Trim() };
        var result = await _app.CallAsync(McpPipeMethods.GetProposalStatus, args, cancellationToken);
        return result?.ToJsonString() ?? "null";
    }

    private static JsonNode? ParseString(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        try
        {
            return JsonNode.Parse(text);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
