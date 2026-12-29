using Sprache;

namespace GrafcetStudio.App.Expressions;

public static class LogicExpressionParser
{
    private const string Grammar = "Expr := OrExpr; OrExpr := AndExpr ('|' AndExpr)*; AndExpr := Unary ('&' Unary)*; Unary := '!' Unary | Primary; Primary := TAG | '(' Expr ')'";

    public static string GrammarDefinition => Grammar;

    public static LogicExpression Parse(string expr, Parser<string> tagTokenParser, LogicExpressionParserOptions? options = null)
    {
        ArgumentNullException.ThrowIfNull(tagTokenParser);

        options ??= new LogicExpressionParserOptions();
        if (string.IsNullOrWhiteSpace(expr))
        {
            throw new LogicExpressionParseException($"Invalid {options.ExpressionDescription} at position 0: expression is empty. Grammar: {Grammar}");
        }

        LogicExpression parsed;
        try
        {
            parsed = BuildExpressionParser(tagTokenParser, options.AllowLeadingOperator).Parse(expr).Normalize();
        }
        catch (ParseException ex)
        {
            throw new LogicExpressionParseException(BuildFriendlyMessage(expr, ex, options), ex);
        }

        return options.AllowLeadingOperator ? RemoveEmptyGroups(parsed, options).Normalize() : parsed;
    }

    /// <summary>An empty group is FALSE and the word TRUE is true: they are worked out of every AND / OR. Only the whole condition may stay FALSE or TRUE.</summary>
    private static LogicExpression RemoveEmptyGroups(LogicExpression expression, LogicExpressionParserOptions options)
    {
        var type = expression.Type?.Trim().ToUpperInvariant();
        switch (type)
        {
            case "NOT":
                var child = expression.Node is null ? null : RemoveEmptyGroups(expression.Node, options);
                if (LogicExpressionUtilities.IsFalse(child))
                {
                    throw new LogicExpressionParseException($"Invalid {options.ExpressionDescription}: '!' before an empty group '()'. Grammar: {Grammar}");
                }

                if (LogicExpressionUtilities.IsTrue(child)) return LogicExpressionUtilities.CreateFalse();
                return child is null ? expression : LogicExpressionUtilities.CreateNot(child);
            case "AND":
                var andNodes = expression.Nodes
                    .Select(node => RemoveEmptyGroups(node, options))
                    .Where(node => !LogicExpressionUtilities.IsTrue(node))
                    .ToList();
                if (andNodes.Any(LogicExpressionUtilities.IsFalse)) return LogicExpressionUtilities.CreateFalse();
                return andNodes.Count == 0 ? LogicExpressionUtilities.CreateTrue() : LogicExpressionUtilities.CreateLogical("AND", andNodes);
            case "OR":
                var orNodes = expression.Nodes
                    .Select(node => RemoveEmptyGroups(node, options))
                    .Where(node => !LogicExpressionUtilities.IsFalse(node))
                    .ToList();
                if (orNodes.Any(LogicExpressionUtilities.IsTrue)) return LogicExpressionUtilities.CreateTrue();
                return orNodes.Count switch
                {
                    0 => LogicExpressionUtilities.CreateFalse(),
                    1 => orNodes[0],
                    _ => LogicExpressionUtilities.CreateLogical("OR", orNodes)
                };
            case "TAG" when string.Equals(expression.Ref, LogicExpressionUtilities.TrueType, StringComparison.Ordinal) && expression.Qualifier is null:
                return expression.Negated ? LogicExpressionUtilities.CreateFalse() : LogicExpressionUtilities.CreateTrue();
            default:
                return expression;
        }
    }

    private static Parser<LogicExpression> BuildExpressionParser(Parser<string> tagTokenParser, bool allowLeadingOperator)
    {
        Parser<LogicExpression> orExpression = default!;
        Parser<LogicExpression> andExpression = default!;
        Parser<LogicExpression> unary = default!;
        Parser<LogicExpression> primary = default!;
        Parser<LogicExpression> parenthesizedExpression = default!;

        // Where a group may start: one '&' or '|' is skipped there when allowed (see the option).
        var groupBody = allowLeadingOperator
            ? from lead in Sprache.Parse.Chars('&', '|').Token().Optional()
              from expr in Sprache.Parse.Ref(() => orExpression)
              select expr
            : Sprache.Parse.Ref(() => orExpression);

        var tagToken = tagTokenParser.Token();
        var expression = groupBody.End();
        orExpression = Chain(Sprache.Parse.Char('|').Token(), Sprache.Parse.Ref(() => andExpression), "OR");
        andExpression = Chain(Sprache.Parse.Char('&').Token(), Sprache.Parse.Ref(() => unary), "AND");
        unary =
            (from not in Sprache.Parse.Char('!').Token()
             from operand in Sprache.Parse.Ref(() => unary)
             select LogicExpressionUtilities.CreateNot(operand))
            .Or(Sprache.Parse.Ref(() => primary));

        var cmpOperand = Sprache.Parse
            .Char(c => char.IsLetterOrDigit(c) || c is '_' or '.' or '@' or '#' or '-', "compare operand character")
            .AtLeastOnce()
            .Text()
            .Token();

        var compareOp = Sprache.Parse.String("<=").Text()
            .Or(Sprache.Parse.String(">=").Text())
            .Or(Sprache.Parse.String("<>").Text())
            .Or(Sprache.Parse.String("<").Text())
            .Or(Sprache.Parse.String(">").Text())
            .Or(Sprache.Parse.String("=").Text())
            .Token();

        var cmpExpr =
            from cmp in Sprache.Parse.String("CMP").Token()
            from open in Sprache.Parse.Char('(').Token()
            from op1 in cmpOperand
            from comma1 in Sprache.Parse.Char(',').Token()
            from op2 in cmpOperand
            from comma2 in Sprache.Parse.Char(',').Token()
            from op in compareOp
            from close in Sprache.Parse.Char(')').Token()
            select LogicExpressionUtilities.CreateCompare(op1, op2, op);

        var edgeQualifier = Sprache.Parse.String("^P").Return("P")
            .Or(Sprache.Parse.String("^F").Return("F"));

        var edgeTag =
            from tag in tagToken
            from qual in edgeQualifier
            select LogicExpressionUtilities.CreateEdgeTag(tag, qual);

        primary = Sprache.Parse.Ref(() => parenthesizedExpression)
            .Or(cmpExpr)
            .Or(edgeTag)
            .Or(tagToken.Select(tag => LogicExpressionUtilities.CreateTag(tag)));

        // "()" / "( | )": a loop that rendered no item, FALSE (only with leading operators: top level stays an error).
        var groupInside = allowLeadingOperator
            ? groupBody.Or(
                from lead in Sprache.Parse.Chars('&', '|').Token().Optional()
                select LogicExpressionUtilities.CreateFalse())
            : groupBody;

        parenthesizedExpression =
            from open in Sprache.Parse.Char('(').Token()
            from expr in groupInside
            from close in Sprache.Parse.Char(')').Token()
            select expr;

        return expression;
    }

    private static Parser<LogicExpression> Chain(Parser<char> opParser, Parser<LogicExpression> operandParser, string nodeType)
        => from first in operandParser
           from rest in (from op in opParser from operand in operandParser select operand).Many()
           select LogicExpressionUtilities.CreateLogical(nodeType, Enumerable.Repeat(first, 1).Concat(rest));

    private static string BuildFriendlyMessage(string expr, ParseException ex, LogicExpressionParserOptions options)
    {
        var position = NormalizeErrorPosition(expr, FindErrorPosition(expr, ex.Message));
        var detail = InferDetail(expr, position, options.TagDescription);
        return $"Invalid {options.ExpressionDescription} at position {position}: {detail}. Grammar: {Grammar}";
    }

    private static int FindErrorPosition(string expr, string? parseMessage)
    {
        if (!string.IsNullOrWhiteSpace(parseMessage))
        {
            var marker = "(Line 1, Column ";
            var start = parseMessage.IndexOf(marker, StringComparison.Ordinal);
            if (start >= 0)
            {
                start += marker.Length;
                var end = parseMessage.IndexOf(')', start);
                if (end > start && int.TryParse(parseMessage[start..end], out var column))
                {
                    return Math.Max(0, Math.Min(expr.Length, column - 1));
                }
            }
        }

        return expr.Length;
    }

    private static int NormalizeErrorPosition(string expr, int position)
    {
        if (position < expr.Length && (expr[position] == '&' || expr[position] == '|'))
        {
            var nextNonWhitespace = FindNextNonWhitespace(expr, position + 1);
            if (nextNonWhitespace >= expr.Length)
            {
                return expr.Length;
            }
        }

        return position;
    }

    private static string InferDetail(string expr, int position, string tagDescription)
    {
        if (position >= expr.Length)
        {
            var trimmed = expr.TrimEnd();
            var lastToken = trimmed.LastOrDefault();
            if (lastToken is '&' or '|')
            {
                return "unexpected end of expression; expected a tag, '!', or '('";
            }

            if (HasUnclosedParenthesis(trimmed))
            {
                return "unexpected end of expression; missing ')'";
            }

            return lastToken switch
            {
                _ => "unexpected end of expression"
            };
        }

        var ch = expr[position];
        if (ch == ')')
        {
            var previous = expr[..position].TrimEnd().LastOrDefault();
            return previous is '(' or '&' or '|' or '!'
                ? $"unexpected ')'; expected a tag, '!', or '(' after '{previous}'"
                : "unexpected ')'; expected '&', '|', or end of expression";
        }

        if (ch == '(')
        {
            return "unexpected '('; expected '&', '|', or end of expression";
        }

        if (ch == '&' || ch == '|')
        {
            return $"unexpected '{ch}'; expected a tag, '!', or '('";
        }

        if (char.IsWhiteSpace(ch))
        {
            var nextNonWhitespace = FindNextNonWhitespace(expr, position);
            if (nextNonWhitespace < expr.Length)
            {
                return InferDetail(expr, nextNonWhitespace, tagDescription);
            }

            return "unexpected end of expression";
        }

        return $"unexpected '{ch}'; expected a valid tag character ({tagDescription}), '!', '&', '|', or ')'";
    }

    private static int FindNextNonWhitespace(string expr, int start)
    {
        var index = start;
        while (index < expr.Length && char.IsWhiteSpace(expr[index]))
        {
            index++;
        }

        return index;
    }

    private static bool HasUnclosedParenthesis(string expr)
    {
        var balance = 0;
        foreach (var ch in expr)
        {
            if (ch == '(')
            {
                balance++;
                continue;
            }

            if (ch == ')' && balance > 0)
            {
                balance--;
            }
        }

        return balance > 0;
    }
}

