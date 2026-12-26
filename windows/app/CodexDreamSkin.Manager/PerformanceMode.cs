using System.Text;
using System.Text.Json;

namespace CodexDreamSkin.Manager;

internal enum PerformanceMode
{
  Smooth,
  Balanced,
  Saver,
}

internal sealed record PerformanceModeOption(
  PerformanceMode Mode,
  string Value,
  string ChineseLabel,
  string EnglishLabel,
  string ChineseDescription,
  string EnglishDescription);

internal static class PerformanceModePolicy
{
  public const int SchemaVersion = 1;

  public static IReadOnlyList<PerformanceModeOption> Options { get; } =
  [
    new(PerformanceMode.Smooth, "smooth", "流畅", "Smooth",
      "视频保留原始帧率；场景目标 30 fps。保留完整动态效果。", "Video keeps its original frame rate; scene target 30 fps. Full motion is retained."),
    new(PerformanceMode.Balanced, "balanced", "均衡", "Balanced",
      "将高帧率视频限制为 30 fps；场景目标 24 fps。保留分辨率、播放速度、磨砂与动画。", "Cap high-frame-rate video at 30 fps; scene target 24 fps. Keep resolution, playback speed, blur, and animation."),
    new(PerformanceMode.Saver, "saver", "节能", "Saver",
      "将高帧率视频限制为 24 fps；场景目标 15 fps。保留分辨率、播放速度、磨砂与动画。", "Cap high-frame-rate video at 24 fps; scene target 15 fps. Keep resolution, playback speed, blur, and animation."),
  ];

  public const int MinimumSceneTargetFps = 15;

  public static PerformanceModeOption OptionFor(PerformanceMode mode) =>
    Options.FirstOrDefault(option => option.Mode == mode)
      ?? throw new ArgumentOutOfRangeException(nameof(mode));

  public static string ToValue(PerformanceMode mode) => OptionFor(mode).Value;

  public static int SceneTargetFps(PerformanceMode mode) => mode switch
  {
    PerformanceMode.Smooth => 30,
    PerformanceMode.Balanced => 24,
    PerformanceMode.Saver => MinimumSceneTargetFps,
    _ => throw new ArgumentOutOfRangeException(nameof(mode)),
  };

  public static int? VideoTargetFps(PerformanceMode mode) => mode switch
  {
    PerformanceMode.Smooth => null,
    PerformanceMode.Balanced => 30,
    PerformanceMode.Saver => 24,
    _ => throw new ArgumentOutOfRangeException(nameof(mode)),
  };

  public static bool TryParse(string? value, out PerformanceMode mode)
  {
    foreach (var option in Options)
    {
      if (string.Equals(option.Value, value, StringComparison.Ordinal))
      {
        mode = option.Mode;
        return true;
      }
    }
    mode = PerformanceMode.Smooth;
    return false;
  }
}

internal sealed class PerformanceModeStore
{
  private const int MaxBytes = 1024;
  private readonly string _stateRoot;

  public PerformanceModeStore(string stateRoot)
  {
    if (string.IsNullOrWhiteSpace(stateRoot))
    {
      throw new ArgumentException("The performance-mode state root is required.", nameof(stateRoot));
    }
    _stateRoot = Path.GetFullPath(stateRoot);
    SettingsPath = Path.Combine(_stateRoot, "performance-mode.json");
  }

  public string SettingsPath { get; }

  public PerformanceMode Load()
  {
    try
    {
      if (!File.Exists(SettingsPath))
      {
        return PerformanceMode.Smooth;
      }
      var attributes = File.GetAttributes(SettingsPath);
      if ((attributes & FileAttributes.ReparsePoint) != 0 ||
          (attributes & FileAttributes.Directory) != 0 ||
          new FileInfo(SettingsPath).Length > MaxBytes)
      {
        return PerformanceMode.Smooth;
      }
      var bytes = File.ReadAllBytes(SettingsPath);
      if (bytes.Length > MaxBytes)
      {
        return PerformanceMode.Smooth;
      }
      using var document = JsonDocument.Parse(bytes);
      var root = document.RootElement;
      if (root.ValueKind != JsonValueKind.Object ||
          !root.TryGetProperty("schemaVersion", out var schema) ||
          schema.ValueKind != JsonValueKind.Number ||
          !schema.TryGetInt32(out var version) ||
          version != PerformanceModePolicy.SchemaVersion ||
          !root.TryGetProperty("mode", out var modeElement) ||
          modeElement.ValueKind != JsonValueKind.String ||
          !PerformanceModePolicy.TryParse(modeElement.GetString(), out var mode))
      {
        return PerformanceMode.Smooth;
      }
      return mode;
    }
    catch
    {
      // Missing, racing, or damaged local preferences keep full motion.
      return PerformanceMode.Smooth;
    }
  }

  public void Save(PerformanceMode mode)
  {
    if (!Enum.IsDefined(mode))
    {
      throw new ArgumentOutOfRangeException(nameof(mode));
    }

    var fullPath = Path.GetFullPath(SettingsPath);
    if (!fullPath.Equals(_stateRoot, StringComparison.OrdinalIgnoreCase) &&
        !fullPath.StartsWith(_stateRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar,
          StringComparison.OrdinalIgnoreCase))
    {
      throw new InvalidOperationException("Performance mode settings escaped their state directory.");
    }
    EnsureManagedDirectory(_stateRoot);
    if (File.Exists(fullPath))
    {
      var attributes = File.GetAttributes(fullPath);
      if ((attributes & (FileAttributes.ReparsePoint | FileAttributes.Directory)) != 0)
      {
        throw new InvalidOperationException("Performance mode settings must be a regular local file.");
      }
    }
    else if (Directory.Exists(fullPath))
    {
      throw new InvalidOperationException("Performance mode settings path is a directory.");
    }

    var content = $"{{\"schemaVersion\":{PerformanceModePolicy.SchemaVersion},\"mode\":\"{PerformanceModePolicy.ToValue(mode)}\"}}\n";
    var temporary = Path.Combine(_stateRoot, $".performance-mode.{Guid.NewGuid():N}.tmp");
    try
    {
      using (var stream = new FileStream(
        temporary,
        FileMode.CreateNew,
        FileAccess.Write,
        FileShare.None,
        4096,
        FileOptions.WriteThrough))
      using (var writer = new StreamWriter(stream, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false)))
      {
        writer.Write(content);
        writer.Flush();
        stream.Flush(flushToDisk: true);
      }
      File.Move(temporary, fullPath, overwrite: true);
    }
    finally
    {
      if (File.Exists(temporary))
      {
        try { File.Delete(temporary); } catch (IOException) { }
      }
    }
  }

  private static void EnsureManagedDirectory(string path)
  {
    if (Directory.Exists(path))
    {
      var attributes = File.GetAttributes(path);
      if ((attributes & FileAttributes.ReparsePoint) != 0)
      {
        throw new InvalidOperationException("Performance mode state must not follow linked redirects.");
      }
      return;
    }
    Directory.CreateDirectory(path);
    var created = File.GetAttributes(path);
    if ((created & FileAttributes.ReparsePoint) != 0 || (created & FileAttributes.Directory) == 0)
    {
      throw new InvalidOperationException("Performance mode state must be a real local directory.");
    }
  }
}
