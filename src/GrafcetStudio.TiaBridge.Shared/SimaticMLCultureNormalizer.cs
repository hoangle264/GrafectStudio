using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace GrafcetStudio.TiaBridge;

/// <summary>
/// TIA refuses an import when any text uses a culture that is not a language of the target project
/// ("Cannot import multilingual text with culture 'en-SG' ... does not exist within the current project").
/// This moves such texts to a project language, so generated XML imports into a project of any language.
/// It does not touch Siemens.Engineering, so the tests compile it without TIA Openness.
/// </summary>
internal static class SimaticMLCultureNormalizer
{
    /// <summary>
    /// Normalizes the XML file at <paramref name="xmlPath"/> without modifying it.
    /// </summary>
    /// <returns>The path of a normalized temporary copy, or null when the file only uses project languages.</returns>
    public static string? NormalizeFile(string xmlPath, IEnumerable<string> projectCultures, string targetCulture, out IReadOnlyList<string> unknownCultures)
    {
        var document = XDocument.Load(xmlPath, LoadOptions.PreserveWhitespace);
        unknownCultures = Normalize(document, projectCultures, targetCulture);
        if (unknownCultures.Count == 0)
        {
            return null;
        }

        // Whitespace is preserved, so line numbers in a TIA import error still match the original XML.
        var normalizedPath = Path.Combine(Path.GetTempPath(), $"grafcetstudio-tia-import-{Guid.NewGuid():N}.xml");
        using (var writer = XmlWriter.Create(normalizedPath, new XmlWriterSettings { Encoding = new UTF8Encoding(false) }))
        {
            document.Save(writer);
        }

        return normalizedPath;
    }

    /// <summary>
    /// Rewrites every text whose culture is not in <paramref name="projectCultures"/> to <paramref name="targetCulture"/>.
    /// A text whose list already holds a <paramref name="targetCulture"/> entry is removed instead, so no culture appears twice.
    /// </summary>
    /// <returns>The cultures the project does not have, in order of first appearance; empty when nothing changed.</returns>
    public static IReadOnlyList<string> Normalize(XDocument document, IEnumerable<string> projectCultures, string targetCulture)
    {
        if (string.IsNullOrWhiteSpace(targetCulture))
        {
            throw new ArgumentException("A target culture is required.", nameof(targetCulture));
        }

        var known = new HashSet<string>(projectCultures, StringComparer.OrdinalIgnoreCase) { targetCulture };
        var unknown = new List<string>();

        // Block, network and tag titles/comments:
        // <MultilingualTextItem><AttributeList><Culture>en-SG</Culture><Text>…</Text></AttributeList></MultilingualTextItem>
        foreach (var cultureElement in document.Descendants().Where(IsTextItemCulture).ToList())
        {
            var culture = cultureElement.Value.Trim();
            if (known.Contains(culture))
            {
                continue;
            }

            Remember(unknown, culture);
            var item = cultureElement.Parent!.Parent!;
            if (Siblings(item).Any(sibling => IsCulture(TextItemCulture(sibling), targetCulture)))
            {
                item.Remove();
            }
            else
            {
                cultureElement.Value = targetCulture;
            }
        }

        // Interface member and network comments: <Comment><MultiLanguageText Lang="en-SG">…</MultiLanguageText></Comment>
        foreach (var text in document.Descendants().Where(element => element.Name.LocalName == "MultiLanguageText").ToList())
        {
            var lang = text.Attribute("Lang");
            if (lang is null || known.Contains(lang.Value.Trim()))
            {
                continue;
            }

            Remember(unknown, lang.Value.Trim());
            if (Siblings(text).Any(sibling => sibling.Name.LocalName == "MultiLanguageText" && IsCulture((string?)sibling.Attribute("Lang"), targetCulture)))
            {
                text.Remove();
            }
            else
            {
                lang.Value = targetCulture;
            }
        }

        return unknown;
    }

    private static bool IsTextItemCulture(XElement element)
        => element.Name.LocalName == "Culture"
            && element.Parent?.Name.LocalName == "AttributeList"
            && element.Parent.Parent?.Name.LocalName == "MultilingualTextItem";

    private static string? TextItemCulture(XElement item)
        => item.Elements().FirstOrDefault(element => element.Name.LocalName == "AttributeList")?
            .Elements().FirstOrDefault(element => element.Name.LocalName == "Culture")?
            .Value;

    private static IEnumerable<XElement> Siblings(XElement element)
        => element.ElementsBeforeSelf().Concat(element.ElementsAfterSelf());

    private static bool IsCulture(string? actual, string expected)
        => string.Equals(actual?.Trim(), expected, StringComparison.OrdinalIgnoreCase);

    private static void Remember(List<string> cultures, string culture)
    {
        if (!cultures.Contains(culture, StringComparer.OrdinalIgnoreCase))
        {
            cultures.Add(culture);
        }
    }
}
