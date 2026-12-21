using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace GrafcetStudio.App.Services.PlcMonitor;

/**
 * Thumbprints of PLC certificates the user confirmed ("Tin PLC này?"), one per line. A certificate that changes is
 * asked about again; nothing is ever accepted without the user.
 */
public sealed class PlcTrustStore
{
    private readonly string _path;
    private readonly object _lock = new();
    private HashSet<string>? _thumbprints;

    public PlcTrustStore(string path) => _path = path;

    public bool IsTrusted(string thumbprint)
    {
        lock (_lock) return Load().Contains(Normalize(thumbprint));
    }

    public void Trust(string thumbprint)
    {
        var value = Normalize(thumbprint);
        if (value.Length == 0) return;
        lock (_lock)
        {
            if (!Load().Add(value)) return;
            Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
            File.WriteAllLines(_path, _thumbprints!.OrderBy(t => t, StringComparer.Ordinal));
        }
    }

    private HashSet<string> Load()
    {
        if (_thumbprints is not null) return _thumbprints;
        _thumbprints = File.Exists(_path)
            ? new HashSet<string>(File.ReadAllLines(_path).Select(Normalize).Where(t => t.Length > 0), StringComparer.Ordinal)
            : new HashSet<string>(StringComparer.Ordinal);
        return _thumbprints;
    }

    private static string Normalize(string? thumbprint)
        => new string((thumbprint ?? string.Empty).Where(Uri.IsHexDigit).ToArray()).ToUpperInvariant();
}
