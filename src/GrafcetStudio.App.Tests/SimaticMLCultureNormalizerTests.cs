using GrafcetStudio.TiaBridge;
using System.Xml.Linq;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class SimaticMLCultureNormalizerTests
{
    private const string InterfaceNamespace = "http://www.siemens.com/automation/Openness/SW/Interface/v5";

    [Fact]
    public void Normalize_MovesUnknownCulturesToTheTargetCulture()
    {
        var document = Document(Text(("en-SG", "Block title")), MemberComment("en-SG", "Start command"));

        var unknown = SimaticMLCultureNormalizer.Normalize(document, ["en-US"], "en-US");

        Assert.Equal(["en-SG"], unknown);
        Assert.Equal(["en-US"], TextItemCultures(document));
        Assert.Equal(["en-US"], CommentLangs(document));
        Assert.Contains("Block title", document.ToString());
        Assert.Contains("Start command", document.ToString());
    }

    [Fact]
    public void Normalize_KeepsCulturesThatAreProjectLanguages()
    {
        var document = Document(Text(("en-US", "English"), ("de-DE", "Deutsch")), MemberComment("de-de", "Kommentar"));
        var before = document.ToString();

        var unknown = SimaticMLCultureNormalizer.Normalize(document, ["en-US", "de-DE"], "de-DE");

        Assert.Empty(unknown);
        Assert.Equal(before, document.ToString());
    }

    [Fact]
    public void Normalize_DropsAnUnknownTextWhenItsListAlreadyHasTheTargetCulture()
    {
        var document = Document(Text(("en-SG", "Singapore"), ("en-US", "United States")));

        var unknown = SimaticMLCultureNormalizer.Normalize(document, ["en-US"], "en-US");

        Assert.Equal(["en-SG"], unknown);
        Assert.Equal(["en-US"], TextItemCultures(document));
        Assert.Contains("United States", document.ToString());
        Assert.DoesNotContain("Singapore", document.ToString());
    }

    [Fact]
    public void Normalize_TreatsTheTargetCultureAsAProjectLanguage()
    {
        var document = Document(Text(("zh-CN", "Title")));

        var unknown = SimaticMLCultureNormalizer.Normalize(document, [], "zh-CN");

        Assert.Empty(unknown);
        Assert.Equal(["zh-CN"], TextItemCultures(document));
    }

    [Fact]
    public void NormalizeFile_WritesNoCopyWhenTheXmlOnlyUsesProjectLanguages()
    {
        var xmlPath = Path.Combine(Path.GetTempPath(), "grafcetstudio-culture-" + Guid.NewGuid().ToString("N") + ".xml");
        Document(Text(("en-US", "Title"))).Save(xmlPath);
        try
        {
            var normalizedPath = SimaticMLCultureNormalizer.NormalizeFile(xmlPath, ["en-US"], "en-US", out var unknown);

            Assert.Null(normalizedPath);
            Assert.Empty(unknown);
        }
        finally
        {
            File.Delete(xmlPath);
        }
    }

    private static XDocument Document(params XElement[] content)
        => new(new XElement("Document",
            new XElement("SW.Blocks.GlobalDB",
                new XElement("ObjectList", content))));

    private static XElement Text(params (string Culture, string Text)[] items)
        => new("MultilingualText", new XAttribute("CompositionName", "Title"),
            new XElement("ObjectList", items.Select(item =>
                new XElement("MultilingualTextItem", new XAttribute("CompositionName", "Items"),
                    new XElement("AttributeList",
                        new XElement("Culture", item.Culture),
                        new XElement("Text", item.Text))))));

    private static XElement MemberComment(string lang, string text)
    {
        XNamespace ns = InterfaceNamespace;
        return new XElement(ns + "Member", new XAttribute("Name", "StartCmd"),
            new XElement(ns + "Comment",
                new XElement(ns + "MultiLanguageText", new XAttribute("Lang", lang), text)));
    }

    private static List<string> TextItemCultures(XDocument document)
        => document.Descendants("Culture").Select(element => element.Value).ToList();

    private static List<string> CommentLangs(XDocument document)
        => document.Descendants().Where(element => element.Name.LocalName == "MultiLanguageText")
            .Select(element => (string)element.Attribute("Lang")!).ToList();
}
