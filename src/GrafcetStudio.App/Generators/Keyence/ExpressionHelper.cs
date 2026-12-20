using System;

namespace GrafcetStudio.App.Generators.Keyence;

public static class ExpressionHelper
{
    public static string NegateExpression(string? expression)
    {
        if (string.IsNullOrWhiteSpace(expression)) return string.Empty;

        var value = expression.Trim();
        if (value.StartsWith("!", StringComparison.Ordinal))
        {
            return value[1..];
        }

        return IsSimpleOperand(value) ? $"!{value}" : $"!({value})";
    }

    public static bool IsFalseState(string value)
        => string.Equals(value, "0", StringComparison.OrdinalIgnoreCase)
            || string.Equals(value, "false", StringComparison.OrdinalIgnoreCase)
            || string.Equals(value, "off", StringComparison.OrdinalIgnoreCase)
            || string.Equals(value, "low", StringComparison.OrdinalIgnoreCase);

    public static bool IsSimpleOperand(string expression)
    {
        var value = expression.Trim();
        if (string.IsNullOrWhiteSpace(value)) return false;

        if (value.StartsWith("CMP(", StringComparison.OrdinalIgnoreCase) && value.EndsWith(")", StringComparison.Ordinal))
        {
            return true;
        }

        if (value.Contains('&', StringComparison.Ordinal) || value.Contains('|', StringComparison.Ordinal) || value.Contains('(', StringComparison.Ordinal) || value.Contains(')', StringComparison.Ordinal) || value.Contains(' ', StringComparison.Ordinal))
        {
            return false;
        }

        return true;
    }
}
