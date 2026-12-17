using System.Globalization;
using System.Collections.Generic;
using System.Reflection;
using HandlebarsDotNet;
using GrafcetStudio.Domain.Enums;

namespace GrafcetStudio.CodeGen.Template;

/// <summary>Manages template registration, rendering, and health checks.</summary>
public class TemplateManager
{
    private readonly IHandlebars _handlebars;
    private readonly Dictionary<string, string> _sources = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, HandlebarsTemplate<object, object>> _compiled = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> _registeredPartials = new(StringComparer.OrdinalIgnoreCase);
    private bool _builtinHelpersRegistered;

    public TemplateManager(IHandlebars handlebars)
    {
        _handlebars = handlebars;
        RegisterBuiltinHelpers();
    }

    public void LoadTemplate(string name, string source)
    {
        _sources[name] = source;
        _compiled[name] = _handlebars.Compile(source);
    }

    public void ResetTemplate(string name)
    {
        _sources.Remove(name);
        _compiled.Remove(name);
    }

    /// <summary>
    /// Forgets every template whose id starts with <paramref name="prefix"/>. Used before a reload so a
    /// user-added output file whose .hbs was deleted stops being generated.
    /// </summary>
    public void ResetTemplatesWithPrefix(string prefix)
    {
        foreach (var name in _sources.Keys.Where(key => key.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)).ToList())
        {
            ResetTemplate(name);
        }
    }

    public string? GetTemplateSource(string name)
        => _sources.TryGetValue(name, out var source) ? source : null;

    public bool IsTemplateLoaded(string name) => _compiled.ContainsKey(name);

    public bool IsPartialRegistered(string partialName) => _registeredPartials.Contains(partialName);

    public IEnumerable<string> GetLoadedTemplateIds() => _sources.Keys.ToList();

    public void RegisterBuiltinHelpers()
    {
        if (_builtinHelpersRegistered) return;
        _builtinHelpersRegistered = true;

        _handlebars.RegisterHelper("renderDevice", (writer, context, parameters) =>
        {
            var device = parameters.Length > 0 ? parameters[0] : context.Value;
            var partialName = ResolveDevicePartialName(device);
            if (!_sources.TryGetValue(partialName, out var source))
            {
                partialName = "device_generic";
                if (!_sources.TryGetValue(partialName, out source)) return;
            }

            writer.WriteSafeString(_handlebars.Compile(source)(device));
        });

        _handlebars.RegisterHelper("pad", (writer, context, parameters) =>
        {
            var value = parameters.Length > 0 ? parameters[0]?.ToString() ?? string.Empty : string.Empty;
            writer.WriteSafeString(value.PadRight(12));
        });

        _handlebars.RegisterHelper("eq", (context, arguments) =>
        {
            if (arguments.Length < 2) return false;
            return ValuesEqual(arguments[0], arguments[1]);
        });

        // Condition helpers for {{#if (...)}}: truthy as in Handlebars (null, false, "", 0 and empty lists are false).
        _handlebars.RegisterHelper("ne", (context, arguments) =>
        {
            if (arguments.Length < 2) return true;
            return !ValuesEqual(arguments[0], arguments[1]);
        });

        _handlebars.RegisterHelper("not", (context, arguments)
            => arguments.Length == 0 || HandlebarsUtils.IsFalsyOrEmpty(arguments[0]));

        _handlebars.RegisterHelper("and", (context, arguments)
            => arguments.Length > 0 && arguments.All(argument => !HandlebarsUtils.IsFalsyOrEmpty(argument)));

        _handlebars.RegisterHelper("or", (context, arguments)
            => arguments.Any(argument => !HandlebarsUtils.IsFalsyOrEmpty(argument)));

        _handlebars.RegisterHelper("padStart2", (writer, context, parameters) =>
        {
            var value = parameters.Length > 0 ? parameters[0]?.ToString() ?? string.Empty : string.Empty;
            writer.WriteSafeString(value.PadLeft(2, '0'));
        });
    }

    public void RegisterTemplate(TemplateEntry entry)
    {
        var key = ResolveTemplateKey(entry);
        if (entry.IsPartial)
        {
            RegisterPartial(string.IsNullOrWhiteSpace(entry.PartialName) ? key : entry.PartialName!, entry.Content);
            _sources[key] = entry.Content;
            return;
        }

        LoadTemplate(key, entry.Content);
    }

    public void RegisterTemplates(IList<TemplateEntry> entries)
    {
        foreach (var entry in entries) RegisterTemplate(entry);
    }

    public string Render(string templateName, object model)
    {
        if (!_compiled.TryGetValue(templateName, out var template))
        {
            throw new KeyNotFoundException($"Template '{templateName}' is not loaded.");
        }

        return template(model);
    }

    public bool TryRender(string templateName, object model, out string result)
    {
        if (!_compiled.TryGetValue(templateName, out var template))
        {
            result = string.Empty;
            return false;
        }

        result = template(model);
        return true;
    }

    public IList<string> RenderLines(string name, object context)
        => Render(name, context).Split(new[] { "\r\n", "\n" }, StringSplitOptions.None).ToList();

    public TemplateHealth ValidateHealth(string? unitId)
        => CheckHealth();

    public void RegisterPartial(string name, string source)
    {
        _handlebars.RegisterTemplate(name, source);
        _registeredPartials.Add(name);
        _sources[name] = source;
    }

    /// <summary>
    /// eq/ne: two numbers compare by value, so a JSON number (long) equals the same number written in the template (int).
    /// A number and a string stay different, as before ("5" is not 5).
    /// </summary>
    internal static bool ValuesEqual(object? left, object? right)
    {
        if (IsNumber(left) && IsNumber(right))
        {
            try
            {
                return Convert.ToDecimal(left, CultureInfo.InvariantCulture) == Convert.ToDecimal(right, CultureInfo.InvariantCulture);
            }
            catch (OverflowException)
            {
                return Convert.ToDouble(left, CultureInfo.InvariantCulture).Equals(Convert.ToDouble(right, CultureInfo.InvariantCulture));
            }
        }

        return Equals(left, right);
    }

    private static bool IsNumber(object? value)
        => value is sbyte or byte or short or ushort or int or uint or long or ulong or float or double or decimal;

    public void RegisterHelper(string name, HandlebarsHelper helper)
        => _handlebars.RegisterHelper(name, helper);

    private static string ResolveDevicePartialName(object? device)
    {
        var explicitName = GetPropertyValue(device, "partialName") ?? GetPropertyValue(device, "PartialName");
        if (!string.IsNullOrWhiteSpace(explicitName)) return explicitName!;

        var kind = GetPropertyValue(device, "DeviceKind") ?? GetPropertyValue(device, "kind") ?? GetPropertyValue(device, "DeviceFormat") ?? GetPropertyValue(device, "format");
        if (string.IsNullOrWhiteSpace(kind)) return "device_generic";

        var normalized = new string(kind!.Trim().ToLowerInvariant().Select(ch => char.IsLetterOrDigit(ch) ? ch : '_').ToArray()).Trim('_');
        return string.IsNullOrWhiteSpace(normalized) ? "device_generic" : $"device_{normalized}";
    }

    private static string? GetPropertyValue(object? value, string propertyName)
    {
        if (value is null) return null;

        if (value is IDictionary<string, object> dictionary && dictionary.TryGetValue(propertyName, out var item))
        {
            return item?.ToString();
        }

        return value.GetType()
            .GetProperty(propertyName, BindingFlags.Instance | BindingFlags.Public | BindingFlags.IgnoreCase)
            ?.GetValue(value)
            ?.ToString();
    }

    private static string ResolveTemplateKey(TemplateEntry entry)
    {
        if (!string.IsNullOrWhiteSpace(entry.CacheKey)) return entry.CacheKey!;
        if (!string.IsNullOrWhiteSpace(entry.Id)) return entry.Id;
        return entry.Name;
    }

    public void ApplyCustomTemplatesToCache()
    {
    }

    public void InjectBundledTemplates(IDictionary<string, string> templateBundle, IDictionary<string, string> partialBundle)
    {
        foreach (var partial in partialBundle) RegisterPartial(partial.Key, partial.Value);
        foreach (var template in templateBundle) LoadTemplate(template.Key, template.Value);
    }

    public TemplateHealth CheckHealth()
    {
        var entries = _sources.Select(source => new TemplateHealthEntry
        {
            Id = source.Key,
            Name = source.Key,
            Status = "Bundled",
            Level = DiagnosticLevel.Info,
            Message = "Template loaded.",
            HasSource = !string.IsNullOrWhiteSpace(source.Value)
        }).ToList();

        return new TemplateHealth { Entries = entries };
    }
}
