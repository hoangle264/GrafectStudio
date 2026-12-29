using System.Linq;
using System.Resources;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class StartupSplashTests
{
    /// <summary>The app starts without its splash when the picture is missing, so nothing else would tell.</summary>
    [Fact]
    public void Picture_IsInsideTheAppAssembly()
    {
        var assembly = typeof(StartupSplash).Assembly;
        using var stream = assembly.GetManifestResourceStream("GrafcetStudio.App.g.resources");
        Assert.NotNull(stream);
        using var reader = new ResourceReader(stream!);
        var names = reader.Cast<System.Collections.DictionaryEntry>().Select(entry => (string)entry.Key);
        Assert.Contains(StartupSplash.Image.ToLowerInvariant(), names);
    }
}
