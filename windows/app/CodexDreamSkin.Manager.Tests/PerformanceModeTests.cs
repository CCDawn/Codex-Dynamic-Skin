using System.Text;
using CodexDreamSkin.Manager;

internal static class PerformanceModeTests
{
  public static void Run()
  {
    var root = Directory.CreateTempSubdirectory("DreamSkin-performance-mode-").FullName;
    try
    {
      Check(PerformanceModePolicy.SchemaVersion == 1, "performance settings schema is version 1");
      Check(PerformanceModePolicy.Options.Select(option => option.Value).SequenceEqual(["smooth", "balanced", "saver"]),
        "all three performance modes are exposed in a stable order");
      Check(PerformanceModePolicy.OptionFor(PerformanceMode.Smooth).ChineseLabel == "流畅" &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Smooth).EnglishLabel == "Smooth" &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Balanced).ChineseLabel == "均衡" &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Balanced).EnglishLabel == "Balanced" &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Saver).ChineseLabel == "节能" &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Saver).EnglishLabel == "Saver",
        "all three modes have Chinese and English labels");
      Check(PerformanceModePolicy.ToValue(PerformanceMode.Balanced).Contains("30", StringComparison.Ordinal) == false &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Balanced).EnglishDescription.Contains("30 fps", StringComparison.Ordinal) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Saver).EnglishDescription.Contains("24 fps", StringComparison.Ordinal) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Smooth).EnglishDescription.Contains("scene target 30 fps", StringComparison.Ordinal) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Balanced).EnglishDescription.Contains("scene target 24 fps", StringComparison.Ordinal) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Saver).EnglishDescription.Contains("scene target 15 fps", StringComparison.Ordinal) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Smooth).ChineseDescription.Contains("场景目标 30 fps", StringComparison.Ordinal) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Balanced).ChineseDescription.Contains("场景目标 24 fps", StringComparison.Ordinal) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Saver).ChineseDescription.Contains("场景目标 15 fps", StringComparison.Ordinal) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Balanced).EnglishDescription.Contains("resolution", StringComparison.OrdinalIgnoreCase) &&
        PerformanceModePolicy.OptionFor(PerformanceMode.Balanced).EnglishDescription.Contains("animation", StringComparison.OrdinalIgnoreCase),
        "mode descriptions identify video caps and scene targets while retaining resolution and animation");
      var sceneTargets = new[] { PerformanceMode.Smooth, PerformanceMode.Balanced, PerformanceMode.Saver }
        .Select(PerformanceModePolicy.SceneTargetFps)
        .ToArray();
      Check(sceneTargets.SequenceEqual([30, 24, 15]) &&
        sceneTargets.All(fps => fps >= PerformanceModePolicy.MinimumSceneTargetFps),
        "scene targets descend through 30, 24, and 15 fps without dropping below the original 15 fps");
      Check(PerformanceModePolicy.VideoTargetFps(PerformanceMode.Smooth) is null &&
        PerformanceModePolicy.VideoTargetFps(PerformanceMode.Balanced) == 30 &&
        PerformanceModePolicy.VideoTargetFps(PerformanceMode.Saver) == 24,
        "video targets retain the existing original, 30 fps, and 24 fps policy");
      Check(!PerformanceModePolicy.TryParse(" Smooth", out var invalid) && invalid == PerformanceMode.Smooth &&
        !PerformanceModePolicy.TryParse("turbo", out _) &&
        PerformanceModePolicy.TryParse("saver", out var parsed) && parsed == PerformanceMode.Saver,
        "mode parsing accepts only the exact lowercase values");

      var stateRoot = Path.Combine(root, "state");
      var preferences = Path.Combine(stateRoot, "theme-preferences.json");
      var store = new PerformanceModeStore(stateRoot);
      Check(store.SettingsPath == Path.Combine(stateRoot, "performance-mode.json"),
        "performance mode uses its own file beside theme preferences");
      Check(store.Load() == PerformanceMode.Smooth && !File.Exists(store.SettingsPath),
        "missing performance settings default to smooth without writing a file");

      Directory.CreateDirectory(stateRoot);
      const string preferencesText = "{\n  \"schemaVersion\": 1,\n  \"themes\": { \"perf\": { \"transparency\": 35 } }\n}\n";
      File.WriteAllText(preferences, preferencesText, new UTF8Encoding(false));
      foreach (var (mode, value) in new[]
      {
        (PerformanceMode.Smooth, "smooth"),
        (PerformanceMode.Balanced, "balanced"),
        (PerformanceMode.Saver, "saver"),
      })
      {
        store.Save(mode);
        Check(store.Load() == mode, $"saved {value} mode is loaded back");
        Check(File.ReadAllText(store.SettingsPath, Encoding.UTF8) ==
          $"{{\"schemaVersion\":1,\"mode\":\"{value}\"}}\n",
          $"{value} mode has the exact independent schema");
        Check(File.ReadAllText(preferences, Encoding.UTF8) == preferencesText,
          $"saving {value} mode leaves theme preferences untouched");
        var leftover = Directory.EnumerateFiles(stateRoot, ".performance-mode.*.tmp").ToArray();
        Check(leftover.Length == 0, $"saving {value} mode leaves no temporary file");
      }

      var invalidDocuments = new[]
      {
        string.Empty,
        "{broken",
        "[]",
        "{\"schemaVersion\":2,\"mode\":\"saver\"}",
        "{\"schemaVersion\":\"1\",\"mode\":\"saver\"}",
        "{\"schemaVersion\":1,\"mode\":\"turbo\"}",
        "{\"schemaVersion\":1,\"mode\":true}",
        "{\"schemaVersion\":1}",
        new string(' ', 1025),
      };
      foreach (var document in invalidDocuments)
      {
        var before = Encoding.UTF8.GetBytes(document);
        File.WriteAllBytes(store.SettingsPath, before);
        Check(store.Load() == PerformanceMode.Smooth,
          "damaged or unsupported performance settings fall back to smooth");
        Check(File.ReadAllBytes(store.SettingsPath).SequenceEqual(before),
          "reading invalid performance settings does not rewrite the file");
      }

      store.Save(PerformanceMode.Balanced);
      var savedBeforeInvalidWrite = File.ReadAllBytes(store.SettingsPath);
      var invalidWriteRejected = false;
      try
      {
        store.Save((PerformanceMode)99);
      }
      catch (ArgumentOutOfRangeException)
      {
        invalidWriteRejected = true;
      }
      Check(invalidWriteRejected && File.ReadAllBytes(store.SettingsPath).SequenceEqual(savedBeforeInvalidWrite),
        "invalid modes cannot overwrite valid performance settings");
      Console.WriteLine("Performance mode checks passed.");
    }
    finally
    {
      Directory.Delete(root, recursive: true);
    }
  }

  private static void Check(bool condition, string message)
  {
    if (!condition)
    {
      throw new InvalidOperationException(message);
    }
    Console.WriteLine($"PASS {message}");
  }
}
