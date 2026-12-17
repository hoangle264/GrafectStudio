namespace GrafcetStudio.App.Expressions;

public sealed class LogicExpressionParserOptions
{
    public string ExpressionDescription { get; init; } = "logic expression";
    public string TagDescription { get; init; } = "valid tag character";

    /// <summary>
    /// Ignore one '&amp;' or '|' right at the start of the expression or right after '('.
    /// Templates that loop write the joiner before every item ("{{#each L}} | {{X}}{{/each}}"),
    /// so the first rendered item starts with one.
    /// An empty group "()" / "( | )" (the loop rendered no item) is then FALSE: "A | ()" is A, "A &amp; ()" is FALSE,
    /// and a condition that is FALSE as a whole parses to a FALSE node (the caller drops the rung). "!()" is an error.
    /// </summary>
    public bool AllowLeadingOperator { get; init; }
}
