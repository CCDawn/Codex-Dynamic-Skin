using System.Text;
using System.Text.Json;
using CodexDreamSkin.Manager;

internal static class PlaybackStatusTests
{
  private const long Now = 1_800_000_000_000;

  public static void Run()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-playback-status-");
    try
    {
      VerifyFreshReading(fixture.FullName);
      VerifyExpiry(fixture.FullName);
      VerifyInvalidDocuments(fixture.FullName);
      VerifySharedRead(fixture.FullName);
      VerifyLocalizedDisplay();
      Console.WriteLine("Playback status checks passed.");
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static void VerifyFreshReading(string root)
  {
    var stateRoot = Directory.CreateDirectory(Path.Combine(root, "fresh")).FullName;
    foreach (var (wire, expected) in new[]
    {
      ("playing", PlaybackState.Playing),
      ("paused", PlaybackState.Paused),
      ("recovering", PlaybackState.Recovering),
      ("poster", PlaybackState.Poster),
    })
    {
      WriteStatus(stateRoot, 29.76, wire, Now - 2_500, 1920, 1080);
      var status = PlaybackStatusReader.Read(stateRoot, Now);
      Check(status is not null &&
        Math.Abs(status.Fps - 29.76) < 0.001 &&
        status.State == expected &&
        status.UpdatedAtUnixMilliseconds == Now - 2_500 &&
        status.Width == 1920 && status.Height == 1080,
        $"fresh {wire} status exposes fps, state, timestamp, and dimensions");
    }

    WriteStatus(stateRoot, 0, "poster", Now, 0, 0);
    var poster = PlaybackStatusReader.Read(stateRoot, Now);
    Check(poster is not null && poster.Fps == 0 && poster.Width == 0 && poster.Height == 0,
      "zero fps and dimensions remain valid honest measurements before the first frame");

    WriteStatus(stateRoot, PlaybackStatusReader.MaxFps, "playing", Now,
      PlaybackStatusReader.MaxDimension, PlaybackStatusReader.MaxDimension);
    var boundary = PlaybackStatusReader.Read(stateRoot, Now);
    Check(boundary is not null &&
      boundary.Fps == PlaybackStatusReader.MaxFps &&
      boundary.Width == PlaybackStatusReader.MaxDimension &&
      boundary.Height == PlaybackStatusReader.MaxDimension,
      "inclusive upper bounds for fps and dimensions are accepted");
  }

  private static void VerifyExpiry(string root)
  {
    var stateRoot = Directory.CreateDirectory(Path.Combine(root, "expiry")).FullName;
    WriteStatus(stateRoot, 30, "playing", Now - PlaybackStatusReader.FreshForMilliseconds, 1280, 720);
    Check(PlaybackStatusReader.Read(stateRoot, Now) is not null,
      "a status at the freshness boundary is accepted");
    WriteStatus(stateRoot, 30, "playing", Now - PlaybackStatusReader.FreshForMilliseconds - 1, 1280, 720);
    Check(PlaybackStatusReader.Read(stateRoot, Now) is null,
      "an expired playback status is ignored");
    WriteStatus(stateRoot, 30, "playing", Now + PlaybackStatusReader.MaxFutureSkewMilliseconds, 1280, 720);
    Check(PlaybackStatusReader.Read(stateRoot, Now) is not null,
      "small clock skew within the future tolerance is accepted");
    WriteStatus(stateRoot, 30, "playing", Now + PlaybackStatusReader.MaxFutureSkewMilliseconds + 1, 1280, 720);
    Check(PlaybackStatusReader.Read(stateRoot, Now) is null,
      "a timestamp far in the future is ignored");
  }

  private static void VerifyInvalidDocuments(string root)
  {
    var stateRoot = Directory.CreateDirectory(Path.Combine(root, "invalid")).FullName;
    var path = Path.Combine(stateRoot, "playback-status.json");
    var invalidDocuments = new[]
    {
      string.Empty,
      "{broken",
      "[]",
      "{\"fps\":30,\"state\":\"playing\",\"updatedAt\":1800000000000,\"width\":1280}",
      "{\"fps\":\"30\",\"state\":\"playing\",\"updatedAt\":1800000000000,\"width\":1280,\"height\":720}",
      "{\"fps\":30,\"state\":\"running\",\"updatedAt\":1800000000000,\"width\":1280,\"height\":720}",
      "{\"fps\":-1,\"state\":\"playing\",\"updatedAt\":1800000000000,\"width\":1280,\"height\":720}",
      "{\"fps\":241,\"state\":\"playing\",\"updatedAt\":1800000000000,\"width\":1280,\"height\":720}",
      "{\"fps\":30,\"state\":\"playing\",\"updatedAt\":1800000000000,\"width\":1280.5,\"height\":720}",
      "{\"fps\":30,\"state\":\"playing\",\"updatedAt\":1800000000000,\"width\":16385,\"height\":720}",
      "{\"fps\":30,\"state\":\"playing\",\"updatedAt\":\"1800000000000\",\"width\":1280,\"height\":720}",
      "{\"fps\":30,\"state\":\"playing\",\"updatedAt\":0,\"width\":1280,\"height\":720}",
      new string(' ', PlaybackStatusReader.MaxFileBytes + 1),
    };
    foreach (var document in invalidDocuments)
    {
      var before = Encoding.UTF8.GetBytes(document);
      File.WriteAllBytes(path, before);
      Check(PlaybackStatusReader.Read(stateRoot, Now) is null,
        "malformed, out-of-range, or oversized playback status is ignored");
      Check(File.ReadAllBytes(path).SequenceEqual(before),
        "reading an invalid playback status never rewrites the injector file");
    }
  }

  private static void VerifySharedRead(string root)
  {
    var stateRoot = Directory.CreateDirectory(Path.Combine(root, "shared")).FullName;
    WriteStatus(stateRoot, 24, "playing", Now, 1280, 720);
    var path = Path.Combine(stateRoot, "playback-status.json");
    using var writer = new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
    Check(PlaybackStatusReader.Read(stateRoot, Now) is not null,
      "manager reading tolerates the injector holding the status file open for replacement");
  }

  private static void VerifyLocalizedDisplay()
  {
    var previous = ManagerLanguage.Selection;
    try
    {
      var fresh = new PlaybackStatus(29.76, PlaybackState.Playing, Now, 1920, 1080);
      ManagerLanguage.RefreshSelection(LanguagePreference.Chinese);
      var chinese = PlaybackStatusPolicy.Display(PerformanceMode.Saver, WallpaperKind.Scene, fresh);
      Check(chinese.Contains("目标：", StringComparison.Ordinal) &&
        chinese.Contains("场景目标 15 fps", StringComparison.Ordinal) &&
        chinese.Contains("实测：", StringComparison.Ordinal) &&
        chinese.Contains("29.8 fps", StringComparison.Ordinal) &&
        chinese.Contains("1920x1080", StringComparison.Ordinal) &&
        chinese.Contains("播放中", StringComparison.Ordinal),
        "Chinese display separates the selected scene target from the measured playback fields");
      Check(PlaybackStatusPolicy.StateLabel(PlaybackState.Paused) == "已暂停" &&
        PlaybackStatusPolicy.StateLabel(PlaybackState.Recovering) == "恢复中" &&
        PlaybackStatusPolicy.StateLabel(PlaybackState.Poster) == "静态帧",
        "Chinese display localizes all playback states");
      var chineseStale = PlaybackStatusPolicy.Display(PerformanceMode.Saver, WallpaperKind.Scene, null);
      var chineseMeasured = chineseStale.Split("\r\n")[1];
      Check(chineseMeasured == "实测：暂无有效数据" && !chineseMeasured.Contains("fps", StringComparison.Ordinal),
        "missing or stale Chinese measurements never reuse the target frame rate");

      ManagerLanguage.RefreshSelection(LanguagePreference.English);
      var english = PlaybackStatusPolicy.Display(PerformanceMode.Balanced, WallpaperKind.Video, fresh);
      Check(english.Contains("Target: video capped at 30 fps", StringComparison.Ordinal) &&
        english.Contains("Measured: 29.8 fps · 1920x1080 · Playing", StringComparison.Ordinal),
        "English display separates the selected video target from the measured playback fields");
      Check(PlaybackStatusPolicy.StateLabel(PlaybackState.Playing) == "Playing" &&
        PlaybackStatusPolicy.StateLabel(PlaybackState.Paused) == "Paused" &&
        PlaybackStatusPolicy.StateLabel(PlaybackState.Recovering) == "Recovering" &&
        PlaybackStatusPolicy.StateLabel(PlaybackState.Poster) == "Poster frame",
        "English display localizes all playback states");
      var englishStale = PlaybackStatusPolicy.Display(PerformanceMode.Saver, WallpaperKind.Scene, null);
      var englishMeasured = englishStale.Split("\r\n")[1];
      Check(englishMeasured == "Measured: no fresh data" && !englishMeasured.Contains("fps", StringComparison.Ordinal),
        "missing or stale English measurements never reuse the target frame rate");
      Check(PlaybackStatusPolicy.TargetSummary(PerformanceMode.Smooth, WallpaperKind.Video) == "video original frame rate" &&
        PlaybackStatusPolicy.TargetSummary(PerformanceMode.Smooth, WallpaperKind.Scene) == "scene target 30 fps" &&
        PlaybackStatusPolicy.TargetSummary(PerformanceMode.Balanced, WallpaperKind.Scene) == "scene target 24 fps",
        "display targets preserve video policy and expose the 30/24/15 scene ladder");

      var status = new DreamSkinStatus(false, false, false, "Scene", null, WallpaperKind.Scene, 100,
        PanelTransparencyPercent: null, PerformanceMode: PerformanceMode.Saver, Playback: fresh);
      Check(status.PlaybackSummary == PlaybackStatusPolicy.Display(PerformanceMode.Saver, WallpaperKind.Scene, fresh),
        "manager status exposes the localized target and measured playback summary");
    }
    finally
    {
      ManagerLanguage.RefreshSelection(previous);
    }
  }

  private static void WriteStatus(
    string stateRoot, double fps, string state, long updatedAt, int width, int height)
  {
    Directory.CreateDirectory(stateRoot);
    var json = JsonSerializer.Serialize(new { fps, state, updatedAt, width, height });
    File.WriteAllText(
      Path.Combine(stateRoot, "playback-status.json"),
      json,
      new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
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
