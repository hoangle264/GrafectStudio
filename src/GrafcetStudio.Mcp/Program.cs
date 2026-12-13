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
            "Tools only read the project: nothing is changed or saved. The first read of each kind of data asks the user " +
            "in GrafcetStudio; if the user denies it, do not retry the same call, explain what you needed instead.";
    })
    .WithStdioServerTransport()
    .WithTools<StatusTools>()
    .WithTools<ProjectTools>();

await builder.Build().RunAsync();
