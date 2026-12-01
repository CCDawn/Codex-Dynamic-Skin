using System.Text.Json;

namespace CodexDreamSkin.Manager;

internal readonly record struct WallpaperFraming(string Mode, double Zoom, double X, double Y)
{
  public static WallpaperFraming Default { get; } = new("cover", 1, 0.5, 0.5);

  public WallpaperFraming Normalize() => Mode == "contain"
    ? new("contain", 1, 0.5, 0.5)
    : new("cover", Clamp(Zoom, 1, 3, 1), Clamp(X, 0, 1, 0.5), Clamp(Y, 0, 1, 0.5));

  public static WallpaperFraming Read(JsonElement theme)
  {
    if (theme.ValueKind != JsonValueKind.Object)
    {
      return Default;
    }
    if (!theme.TryGetProperty("wallpaperFraming", out var framing) ||
        framing.ValueKind != JsonValueKind.Object ||
        !framing.TryGetProperty("mode", out var mode) ||
        mode.ValueKind != JsonValueKind.String ||
        mode.GetString() is not ("cover" or "contain"))
    {
      return theme.TryGetProperty("art", out var art) && art.ValueKind == JsonValueKind.Object
        ? new WallpaperFraming("cover", 1, ReadNumber(art, "focusX", 0.5), ReadNumber(art, "focusY", 0.5)).Normalize()
        : Default;
    }
    return new WallpaperFraming(mode.GetString()!, ReadNumber(framing, "zoom", 1),
      ReadNumber(framing, "x", 0.5), ReadNumber(framing, "y", 0.5)).Normalize();
  }

  private static double ReadNumber(JsonElement framing, string name, double fallback) =>
    framing.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.Number &&
    property.TryGetDouble(out var number) ? number : fallback;

  private static double Clamp(double value, double min, double max, double fallback) =>
    double.IsFinite(value) ? Math.Clamp(value, min, max) : fallback;
}
