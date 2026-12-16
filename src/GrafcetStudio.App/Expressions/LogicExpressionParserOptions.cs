namespace GrafcetStudio.App.Expressions;

public sealed class LogicExpressionParserOptions
{
    public string ExpressionDescription { get; init; } = "logic expression";
    public string TagDescription { get; init; } = "valid tag character";

    /// <summary>
    /// Ignore one '&amp;' or '|' right at the start of the expression or right after '('.
    /// Templates that loop write the joiner before every item ("{{#each L}} | {{X}}{{/each}}"),
    /// so the first rendered item starts with one; an empty group "()" is still an error.
    /// </summary>
    public bool AllowLeadingOperator { get; init; }
}
