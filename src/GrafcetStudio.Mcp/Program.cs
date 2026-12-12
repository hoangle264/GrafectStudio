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
            "The GrafcetStudio app must be open with MCP turned on; call get_status first to check.";
    })
    .WithStdioServerTransport()
    .WithTools<StatusTools>();

await builder.Build().RunAsync();
