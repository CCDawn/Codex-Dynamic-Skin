using System.Globalization;
using System.Text.Json;

namespace CodexDreamSkin.Manager;

internal enum PlaybackState
{
  Playing,
  Paused,
  Recovering,
  Poster,
  Failed,
  Loading,
}

internal sealed record PlaybackStatus(
  double Fps,
  PlaybackState State,
  long UpdatedAtUnixMilliseconds,
  int Width,
  int Height,
  string Decoder = "native",
  bool Degraded = false);

internal static class PlaybackStatusReader
{
  public const int MaxFileBytes = 4096;
  public const double MaxFps = 240;
  public const int MaxDimension = 16384;
  public const long FreshForMilliseconds = 10_000;
  public const long MaxFutureSkewMilliseconds = 2_000;

  public static PlaybackStatus? Read(string stateRoot) =>
    Read(stateRoot, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

  public static PlaybackStatus? Read(string stateRoot, long nowUnixMilliseconds)
  {
    try
    {
      if (string.IsNullOrWhiteSpace(stateRoot) || nowUnixMilliseconds <= 0)
      {
        return null;
      }

      var fullRoot = Path.GetFullPath(stateRoot);
      var root = new DirectoryInfo(fullRoot);
      if (!root.Exists || (root.Attributes & FileAttributes.ReparsePoint) != 0)
      {
        return null;
      }

      var path = Path.Combine(fullRoot, "playback-status.json");
      var file = new FileInfo(path);
      if (!file.Exists || file.Length is < 2 or > MaxFileBytes ||
          (file.Attributes & (FileAttributes.ReparsePoint | FileAttributes.Directory)) != 0)
      {
        return null;
      }

      byte[] payload;
      // The injector replaces or rewrites this file while the manager polls it.
      // Read at most one byte beyond the schema bound and fail closed on growth.
      using (var stream = new FileStream(
        path,
        FileMode.Open,
        FileAccess.Read,
        FileShare.ReadWrite | FileShare.Delete,
        bufferSize: MaxFileBytes,
        options: FileOptions.SequentialScan))
      {
        var buffer = new byte[MaxFileBytes + 1];
        var total = 0;
        while (total < buffer.Length)
        {
          var read = stream.Read(buffer, total, buffer.Length - total);
          if (read == 0)
          {
            break;
          }
          total += read;
        }
        if (total is < 2 or > MaxFileBytes)
        {
          return null;
        }
        payload = buffer[..total];
      }

      using var document = JsonDocument.Parse(payload, new JsonDocumentOptions { MaxDepth = 8 });
      var value = document.RootElement;
      if (value.ValueKind != JsonValueKind.Object ||
          !TryReadFps(value, out var fps) ||
          !TryReadState(value, out var state) ||
          !TryReadUpdatedAt(value, out var updatedAt) ||
          !TryReadDimension(value, "width", out var width) ||
          !TryReadDimension(value, "height", out var height))
      {
        return null;
      }

      if (updatedAt < nowUnixMilliseconds - FreshForMilliseconds ||
          updatedAt - nowUnixMilliseconds > MaxFutureSkewMilliseconds)
      {
        return null;
      }

      return new PlaybackStatus(fps, state, updatedAt, width, height,
        value.TryGetProperty("decoder", out var decoder) && decoder.ValueKind == JsonValueKind.String &&
          decoder.GetString() is "webcodecs" or "hardware" or "software" ? decoder.GetString()! : "native",
        value.TryGetProperty("degraded", out var degraded) && degraded.ValueKind == JsonValueKind.True);
    }
    catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or JsonException or
      ArgumentException or NotSupportedException or System.Security.SecurityException)
    {
      return null;
    }
  }

  private static bool TryReadFps(JsonElement value, out double fps)
  {
    fps = 0;
    return value.TryGetProperty("fps", out var element) &&
      element.ValueKind == JsonValueKind.Number &&
      element.TryGetDouble(out fps) &&
      double.IsFinite(fps) &&
      fps is >= 0 and <= MaxFps;
  }

  private static bool TryReadState(JsonElement value, out PlaybackState state)
  {
    state = PlaybackState.Playing;
    if (!value.TryGetProperty("state", out var element) || element.ValueKind != JsonValueKind.String)
    {
      return false;
    }
    switch (element.GetString())
    {
      case "playing":
        state = PlaybackState.Playing;
        return true;
      case "loading":
        state = PlaybackState.Loading;
        return true;
      case "failed":
        state = PlaybackState.Failed;
        return true;
      case "paused":
        state = PlaybackState.Paused;
        return true;
      case "recovering":
        state = PlaybackState.Recovering;
        return true;
      case "poster":
        state = PlaybackState.Poster;
        return true;
      default:
        return false;
    }
  }

  private static bool TryReadUpdatedAt(JsonElement value, out long updatedAt)
  {
    updatedAt = 0;
    return value.TryGetProperty("updatedAt", out var element) &&
      element.ValueKind == JsonValueKind.Number &&
      element.TryGetInt64(out updatedAt) &&
      updatedAt > 0;
  }

  private static bool TryReadDimension(JsonElement value, string name, out int dimension)
  {
    dimension = 0;
    if (!value.TryGetProperty(name, out var element) ||
        element.ValueKind != JsonValueKind.Number ||
        !element.TryGetDouble(out var number) ||
        !double.IsFinite(number) ||
        number != Math.Truncate(number) ||
        number is < 0 or > MaxDimension)
    {
      return false;
    }
    dimension = (int)number;
    return true;
  }
}

internal static class PlaybackStatusPolicy
{
  public static string Display(PerformanceMode mode, WallpaperKind? mediaKind, PlaybackStatus? status) =>
    ManagerLanguage.Text(
      $"目标：{TargetSummary(mode, mediaKind)}\r\n实测：{MeasurementSummary(status)}",
      $"Target: {TargetSummary(mode, mediaKind)}\r\nMeasured: {MeasurementSummary(status)}");

  public static string TargetSummary(PerformanceMode mode, WallpaperKind? mediaKind)
  {
    if (mediaKind == WallpaperKind.Scene)
    {
      var fps = PerformanceModePolicy.SceneTargetFps(mode);
      return ManagerLanguage.Text($"场景目标 {fps} fps", $"scene target {fps} fps");
    }
    if (mediaKind == WallpaperKind.Video)
    {
      var fps = PerformanceModePolicy.VideoTargetFps(mode);
      return fps is int target
        ? ManagerLanguage.Text($"视频上限 {target} fps", $"video capped at {target} fps")
        : ManagerLanguage.Text("视频保留原帧率", "video original frame rate");
    }
    return ManagerLanguage.Text("无活动动态壁纸", "no active animated wallpaper");
  }

  public static string MeasurementSummary(PlaybackStatus? status)
  {
    if (status is null)
    {
      return ManagerLanguage.Text("暂无有效数据", "no fresh data");
    }
    var fps = status.Fps.ToString("0.#", CultureInfo.InvariantCulture);
    var state = StateLabel(status.State);
    state += status.Decoder switch
    {
      "webcodecs" => ManagerLanguage.Text(" · 兼容解码", " · WebCodecs"),
      "hardware" => ManagerLanguage.Text(" · 硬解", " · Hardware"),
      "software" => ManagerLanguage.Text(" · 软解", " · Software"),
      _ => string.Empty,
    };
    if (status.Degraded) state += ManagerLanguage.Text(" · 掉帧", " · Dropping frames");
    return status.Width > 0 && status.Height > 0
      ? $"{fps} fps · {status.Width}x{status.Height} · {state}"
      : $"{fps} fps · {state}";
  }

  public static string StateLabel(PlaybackState state) => state switch
  {
    PlaybackState.Loading => ManagerLanguage.Text("加载中", "Loading"),
    PlaybackState.Failed => ManagerLanguage.Text("解码失败", "Decode failed"),
    PlaybackState.Playing => ManagerLanguage.Text("播放中", "Playing"),
    PlaybackState.Paused => ManagerLanguage.Text("已暂停", "Paused"),
    PlaybackState.Recovering => ManagerLanguage.Text("恢复中", "Recovering"),
    PlaybackState.Poster => ManagerLanguage.Text("静态帧", "Poster frame"),
    _ => throw new ArgumentOutOfRangeException(nameof(state)),
  };
}
