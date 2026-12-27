using GrafcetStudio.Mcp;
using GrafcetStudio.Mcp.Contracts;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

var builder = Host.CreateApplicationBuilder(args);
builder.Logging.ClearProviders();
builder.Logging.AddConsole(options => options.LogToStandardErrorThreshold = LogLevel.Trace);

builder.Services.AddSingleton(new AppConnection(new McpPipeClient(McpPipeProtocol.DefaultPipeName())));
builder.Services
    .AddMcpServer(options =>
    {
        options.ServerInfo = new() { Name = "grafcetstudio", Version = AppConnection.ServerVersion };
        options.ServerInstructions =
            "Tools for GrafcetStudio, a GRAFCET/SFC editor that generates PLC code. " +
            "The GrafcetStudio app must be open with MCP turned on; call get_status first to check. " +
            "Read tools only read the project. The first read of each kind of data asks the user in GrafcetStudio; " +
            "if the user denies it, do not retry the same call, explain what you needed instead. " +
            "To change the project, call submit_proposal: GrafcetStudio checks the proposal and shows it to the user, " +
            "and only the user's Apply changes the project. Nothing is ever saved to disk, written to Excel or sent to a PLC by these tools. " +
            "Read the current data first (list_diagrams, get_diagram, list_variables, get_flow_relations) so ids, step numbers and rows are right. " +
            "Before drawing a monitoring screen, call get_monitor_symbols and get_monitor_screens; use only variables the project has.\n\n" +
            "Diagrams follow this app's conventions, which differ from textbook GRAFCET (IEC 60848) on purpose. " +
            "When you review or change a diagram, judge it by these rules and never report them as problems:\n" +
            Conventions.Text();
    })
    .WithStdioServerTransport()
    .WithTools<StatusTools>()
    .WithTools<ProjectTools>()
    .WithTools<ProposalTools>();

await builder.Build().RunAsync();
