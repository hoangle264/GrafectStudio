using GrafcetStudio.CodeGen.Template;
using HandlebarsDotNet;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>and / or / not / ne: the condition helpers the block editor writes into {{#if (...)}}.</summary>
public class TemplateConditionHelperTests
{
    private static string Render(string template, object model)
    {
        var templates = new TemplateManager(Handlebars.Create());
        templates.LoadTemplate("t", template);
        return templates.Render("t", model);
    }

    private static readonly Dictionary<string, object?> Model = new()
    {
        ["On"] = true,
        ["Off"] = false,
        ["Name"] = "Cmd.CtrlWork",
        ["Empty"] = "",
        ["Items"] = new List<object> { 1 },
        ["NoItems"] = new List<object>(),
        ["Missing"] = null
    };

    [Theory]
    [InlineData("{{#if (and On Name)}}y{{else}}n{{/if}}", "y")]
    [InlineData("{{#if (and On Off)}}y{{else}}n{{/if}}", "n")]
    [InlineData("{{#if (and On Items (eq Name \"Cmd.CtrlWork\"))}}y{{else}}n{{/if}}", "y")]
    [InlineData("{{#if (and On NoItems)}}y{{else}}n{{/if}}", "n")]
    [InlineData("{{#if (or Off Empty Missing)}}y{{else}}n{{/if}}", "n")]
    [InlineData("{{#if (or Off Name)}}y{{else}}n{{/if}}", "y")]
    [InlineData("{{#if (not Off)}}y{{else}}n{{/if}}", "y")]
    [InlineData("{{#if (not Missing)}}y{{else}}n{{/if}}", "y")]
    [InlineData("{{#if (not Name)}}y{{else}}n{{/if}}", "n")]
    [InlineData("{{#if (ne Name \"Cmd.CtrlHome\")}}y{{else}}n{{/if}}", "y")]
    [InlineData("{{#if (ne Name \"Cmd.CtrlWork\")}}y{{else}}n{{/if}}", "n")]
    [InlineData("{{#if (or (not On) (ne Name \"Cmd.CtrlWork\"))}}y{{else}}n{{/if}}", "n")]
    public void ConditionHelpers_FollowHandlebarsTruthiness(string template, string expected)
    {
        Assert.Equal(expected, Render(template, Model));
    }
}
