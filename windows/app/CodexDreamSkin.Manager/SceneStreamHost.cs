using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

namespace CodexDreamSkin.Manager;

internal sealed class SceneStreamHost : IDisposable
{
  private static readonly HttpClient StreamProbeClient = new();
  private static readonly TimeSpan LivenessTimeout = TimeSpan.FromSeconds(5);
  private readonly string _stateRoot;
  private readonly PerformanceMode _performanceMode;
  private Process? _process;
  private string? _streamFile;
  private (string ScenePath, Uri Uri)? _activePreview;
  private bool _disposed;

  public SceneStreamHost(string stateRoot, PerformanceMode performanceMode = PerformanceMode.Smooth)
  {
    _stateRoot = stateRoot;
    _performanceMode = performanceMode;
    TargetFps = PerformanceModePolicy.SceneTargetFps(performanceMode);
  }

  public int TargetFps { get; }

  public async Task<string> StartAsync(string scenePath, CancellationToken cancellationToken)
  {
    ObjectDisposedException.ThrowIf(_disposed, this);
    await StopAsync();
    cancellationToken.ThrowIfCancellationRequested();

    var fullScenePath = Path.GetFullPath(scenePath);
    var startInfo = CreateViewerStartInfo(_stateRoot, fullScenePath, _performanceMode);
    var streamDirectory = Path.Combine(_stateRoot, "scene-stream");
    Directory.CreateDirectory(streamDirectory);
    CleanupStaleStreamFiles(streamDirectory);
    _streamFile = Path.Combine(streamDirectory, $"{Guid.NewGuid():N}.mp4");
    var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();

    startInfo.ArgumentList.Add("--stdin-json");
    startInfo.Environment["WP_ENCODE_MP4"] = _streamFile;
    startInfo.Environment["WP_STREAM_PORT"] = "0";
    startInfo.Environment["WP_STREAM_TOKEN"] = token;

    var process = new Process { StartInfo = startInfo, EnableRaisingEvents = true };
    try
    {
      if (!process.Start())
      {
        throw new InvalidOperationException(ManagerLanguage.Text("场景渲染器未能启动。", "Could not start the scene renderer."));
      }
      _process = process;
      var errorLines = new Queue<string>();
      var errorLock = new object();
      var errorDrainTask = DrainErrorAsync(process.StandardError, errorLines, errorLock);
      using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
      timeout.CancelAfter(TimeSpan.FromSeconds(30));
      var readyPrefix = "scene-viewer: stream ready ";
      string? streamUrl = null;
      while (!timeout.IsCancellationRequested && !process.HasExited)
      {
        var line = await process.StandardOutput.ReadLineAsync(timeout.Token);
        if (line is null)
        {
          break;
        }
        if (line.StartsWith(readyPrefix, StringComparison.Ordinal))
        {
          streamUrl = line[readyPrefix.Length..].Trim();
          break;
        }
      }
      if (streamUrl is null ||
          !Uri.TryCreate(streamUrl, UriKind.Absolute, out var uri) ||
          uri.Scheme != Uri.UriSchemeHttp ||
          !uri.Host.Equals("127.0.0.1", StringComparison.Ordinal) ||
          uri.Port < 1 ||
          !uri.AbsolutePath.Equals($"/{token}/stream.mp4", StringComparison.Ordinal))
      {
        if (process.HasExited)
        {
          await Task.WhenAny(errorDrainTask, Task.Delay(500, CancellationToken.None));
        }
        var error = SnapshotErrorLines(errorLines, errorLock);
        if (string.IsNullOrWhiteSpace(error))
        {
          error = ManagerLanguage.Text("场景渲染器未在 30 秒内提供有效的回环流。", "The scene renderer did not provide a valid loopback stream within 30 seconds.");
        }
        throw new InvalidOperationException(ManagerLanguage.Text($"场景渲染器启动失败：{error.Trim()}", $"Could not start the scene renderer: {error.Trim()}"));
      }
      await ValidateStreamLivenessAsync(streamUrl, cancellationToken);
      _ = DrainAsync(process.StandardOutput);
      _activePreview = (fullScenePath, uri);
      return streamUrl;
    }
    catch
    {
      await StopAsync();
      process.Dispose();
      throw;
    }
  }

  public Uri? GetActivePreviewUri(string scenePath) =>
    _activePreview is { } preview && preview.ScenePath.Equals(scenePath, StringComparison.OrdinalIgnoreCase)
      ? preview.Uri : null;

  internal static ProcessStartInfo CreateViewerStartInfo(
    string stateRoot,
    string fullScenePath,
    PerformanceMode performanceMode = PerformanceMode.Smooth)
  {
    if (!File.Exists(fullScenePath) ||
        !Path.GetFileName(fullScenePath).Equals("scene.pkg", StringComparison.OrdinalIgnoreCase))
    {
      throw new InvalidOperationException(ManagerLanguage.Text("Wallpaper Engine 场景文件无效。", "The Wallpaper Engine scene file is invalid."));
    }
    var projectDirectory = Path.GetDirectoryName(fullScenePath)
      ?? throw new InvalidOperationException(ManagerLanguage.Text("Wallpaper Engine 场景目录无效。", "The Wallpaper Engine scene directory is invalid."));
    var workshopRoot = Directory.GetParent(projectDirectory)?.FullName
      ?? throw new InvalidOperationException(ManagerLanguage.Text("Wallpaper Engine Workshop 目录无效。", "The Wallpaper Engine Workshop directory is invalid."));
    if (!Path.GetFileName(projectDirectory).All(char.IsDigit) ||
        !workshopRoot.EndsWith(
          Path.Combine("steamapps", "workshop", "content", "431960"),
          StringComparison.OrdinalIgnoreCase))
    {
      throw new InvalidOperationException(ManagerLanguage.Text("场景文件不在受支持的 Wallpaper Engine Workshop 目录中。", "The scene file is outside a supported Wallpaper Engine Workshop directory."));
    }

    var steamApps = Directory.GetParent(
      Directory.GetParent(
        Directory.GetParent(workshopRoot)?.FullName
          ?? string.Empty)?.FullName
        ?? string.Empty)?.FullName;
    var assetsPath = string.IsNullOrWhiteSpace(steamApps)
      ? null
      : Path.Combine(steamApps, "common", "wallpaper_engine", "assets");
    if (string.IsNullOrWhiteSpace(assetsPath) || !Directory.Exists(assetsPath) ||
        !Directory.EnumerateDirectories(assetsPath).Any())
    {
      throw new InvalidOperationException(ManagerLanguage.Text("未找到 Wallpaper Engine assets 目录，请确认 Wallpaper Engine 已安装。", "The Wallpaper Engine assets directory could not be found. Check that Wallpaper Engine is installed."));
    }

    var startInfo = new ProcessStartInfo
    {
      FileName = ResolveViewerPath(stateRoot),
      UseShellExecute = false,
      CreateNoWindow = true,
      RedirectStandardInput = true,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      StandardInputEncoding = new UTF8Encoding(false),
      StandardOutputEncoding = new UTF8Encoding(false),
      StandardErrorEncoding = new UTF8Encoding(false),
    };
    startInfo.ArgumentList.Add("--resolution");
    startInfo.ArgumentList.Add(SceneStreamResolution.ForPackage(fullScenePath));
    startInfo.ArgumentList.Add("--fps");
    startInfo.ArgumentList.Add(
      PerformanceModePolicy.SceneTargetFps(performanceMode).ToString(CultureInfo.InvariantCulture));
    startInfo.ArgumentList.Add(assetsPath);
    startInfo.ArgumentList.Add(fullScenePath);
    startInfo.Environment["WP_HEADLESS"] = "1";
    startInfo.Environment["WP_OFFSCREEN"] = "1";
    return startInfo;
  }

  public async Task StopAsync()
  {
    _activePreview = null;
    var process = _process;
    if (process is not null)
    {
      try
      {
        if (!process.HasExited)
        {
          await process.StandardInput.WriteLineAsync("{\"command\":\"shutdown\"}");
          await process.StandardInput.FlushAsync();
          using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
          try
          {
            await process.WaitForExitAsync(timeout.Token);
          }
          catch (OperationCanceledException)
          {
            process.Kill(true);
            await process.WaitForExitAsync();
          }
        }
      }
      catch
      {
        if (!_disposed && !process.HasExited)
        {
          process.Kill(true);
          await process.WaitForExitAsync();
        }
      }
      finally
      {
        // Dispose can run while shutdown is awaiting the child. Keep the
        // process reachable until that wait finishes or Dispose takes it.
        if (ReferenceEquals(_process, process))
        {
          _process = null;
          process.Dispose();
        }
      }
    }
    var streamFile = _streamFile;
    _streamFile = null;
    if (!string.IsNullOrWhiteSpace(streamFile))
    {
      await DeleteStreamFileWithRetryAsync(streamFile);
    }
  }

  public void Dispose()
  {
    if (_disposed)
    {
      return;
    }
    _disposed = true;
    _activePreview = null;
    DisposeProcessImmediately();
  }

  // The "stream ready" line only proves the loopback endpoint opened; the
  // headless encoder can still produce zero frames. Probe the HTTP stream and
  // the growing capture file while the renderer is still alive, before any
  // cleanup runs, so failures surface with a precise cause.
  private async Task ValidateStreamLivenessAsync(string streamUrl, CancellationToken cancellationToken)
  {
    var readyLength = GetStreamFileLength();
    var receivedBytes = 0;
    try
    {
      using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
      timeout.CancelAfter(TimeSpan.FromSeconds(5));
      using var request = new HttpRequestMessage(HttpMethod.Get, streamUrl);
      request.Headers.Range = new RangeHeaderValue(0, 1023);
      using var response = await StreamProbeClient.SendAsync(
        request,
        HttpCompletionOption.ResponseHeadersRead,
        timeout.Token);
      if (response.StatusCode != HttpStatusCode.OK &&
          response.StatusCode != HttpStatusCode.PartialContent)
      {
        throw new InvalidOperationException(
          ManagerLanguage.Text($"场景流不可用：回环流服务返回了 HTTP {(int)response.StatusCode}。", $"The scene stream is unavailable. The loopback server returned HTTP {(int)response.StatusCode}."));
      }
      await using var payload = await response.Content.ReadAsStreamAsync(timeout.Token);
      receivedBytes = await payload.ReadAsync(new byte[1024], timeout.Token);
    }
    catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
    {
      throw new InvalidOperationException(ManagerLanguage.Text("场景流不可用：回环流服务未在 5 秒内返回数据。", "The scene stream is unavailable. The loopback server did not return data within 5 seconds."));
    }
    catch (HttpRequestException exception)
    {
      throw new InvalidOperationException(ManagerLanguage.Text($"场景流不可用：回环流服务无响应（{exception.Message}）。", $"The scene stream is unavailable. The loopback server did not respond ({exception.Message})."));
    }
    catch (IOException exception)
    {
      throw new InvalidOperationException(ManagerLanguage.Text($"场景流不可用：回环流数据读取失败（{exception.Message}）。", $"Could not read data from the loopback scene stream ({exception.Message})."));
    }
    if (receivedBytes < 1)
    {
      throw new InvalidOperationException(ManagerLanguage.Text("场景流不可用：回环流服务未返回任何视频数据。", "The scene stream is unavailable. The loopback server did not return any video data."));
    }
    var streamFile = _streamFile ?? throw new InvalidOperationException(
      ManagerLanguage.Text("场景流输出文件不可用。", "The scene stream output file is unavailable."));
    if (!await WaitForStreamFileGrowthAsync(streamFile, readyLength, LivenessTimeout, cancellationToken)
        .ConfigureAwait(false))
    {
      throw new InvalidOperationException(
        ManagerLanguage.Text(
          "场景渲染器已就绪，但未在 5 秒内产出任何视频数据，可能 Wallpaper Engine 安装不完整。",
          "The scene renderer was ready, but produced no video data within 5 seconds. The Wallpaper Engine installation may be incomplete."));
    }
  }

  internal static async Task<bool> WaitForStreamFileGrowthAsync(
    string path,
    long initialLength,
    TimeSpan timeout,
    CancellationToken cancellationToken)
  {
    cancellationToken.ThrowIfCancellationRequested();
    if (GetFileLength(path) > initialLength)
    {
      return true;
    }
    if (timeout <= TimeSpan.Zero)
    {
      return false;
    }

    // A streaming encoder may keep its file open and delay change
    // notifications. Poll only during startup, never during playback.
    using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(50));
    var started = Stopwatch.StartNew();
    while (true)
    {
      if (GetFileLength(path) > initialLength)
      {
        return true;
      }
      var remaining = timeout - started.Elapsed;
      if (remaining <= TimeSpan.Zero)
      {
        return false;
      }
      using var tick = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
      tick.CancelAfter(remaining);
      try
      {
        if (!await timer.WaitForNextTickAsync(tick.Token).ConfigureAwait(false))
        {
          return false;
        }
      }
      catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
      {
        return GetFileLength(path) > initialLength;
      }
    }
  }

  private long GetStreamFileLength()
  {
    var streamFile = _streamFile;
    return string.IsNullOrWhiteSpace(streamFile) ? 0 : GetFileLength(streamFile);
  }

  private static long GetFileLength(string path)
  {
    if (!File.Exists(path))
    {
      return 0;
    }
    try
    {
      return new FileInfo(path).Length;
    }
    catch (IOException)
    {
      return 0;
    }
    catch (UnauthorizedAccessException)
    {
      return 0;
    }
  }

  private static string ResolveViewerPath(string stateRoot)
  {
    var configured = Environment.GetEnvironmentVariable("CODEX_DREAM_SKIN_SCENE_VIEWER");
    var stateViewerDirectory = Path.Combine(stateRoot, "scene-runtime");
    var candidates = new[]
    {
      configured,
      Path.Combine(stateViewerDirectory, "SceneViewer.exe"),
      Path.Combine(AppContext.BaseDirectory, "scene-runtime", "SceneViewer.exe"),
    };
    var viewerPath = candidates.FirstOrDefault(path =>
      path is not null && !string.IsNullOrWhiteSpace(path) && File.Exists(Path.GetFullPath(path)));
    return viewerPath is null
      ? throw new InvalidOperationException(
        ManagerLanguage.Text(
          $"未安装场景渲染侧车。请将 SceneViewer.exe 放到 {stateViewerDirectory}。",
          $"The scene renderer is missing. Place SceneViewer.exe in {stateViewerDirectory}."))
      : Path.GetFullPath(viewerPath);
  }

  private static async Task DrainAsync(TextReader reader)
  {
    try
    {
      while (await reader.ReadLineAsync() is not null)
      {
      }
    }
    catch
    {
      // The process owns the pipe; closure during wallpaper switching is expected.
    }
  }

  private static async Task DrainErrorAsync(
    TextReader reader,
    Queue<string> lines,
    object gate)
  {
    try
    {
      while (await reader.ReadLineAsync() is { } line)
      {
        lock (gate)
        {
          lines.Enqueue(line);
          while (lines.Count > 40)
          {
            lines.Dequeue();
          }
        }
      }
    }
    catch
    {
      // Process shutdown closes redirected pipes while the drain is pending.
    }
  }

  private static string SnapshotErrorLines(Queue<string> lines, object gate)
  {
    lock (gate)
    {
      return string.Join(Environment.NewLine, lines);
    }
  }

  private static void CleanupStaleStreamFiles(string directory)
  {
    var cutoff = DateTime.UtcNow - TimeSpan.FromMinutes(10);
    foreach (var path in Directory.EnumerateFiles(directory, "*.mp4", SearchOption.TopDirectoryOnly))
    {
      try
      {
        if (File.GetLastWriteTimeUtc(path) < cutoff)
        {
          File.Delete(path);
        }
      }
      catch (IOException)
      {
        // Another stream host may still own the file; a future start can retry.
      }
      catch (UnauthorizedAccessException)
      {
        // Keep startup available even if an old file has restrictive permissions.
      }
    }
  }

  private static async Task DeleteStreamFileWithRetryAsync(string path)
  {
    for (var attempt = 0; attempt < 5; attempt += 1)
    {
      try
      {
        File.Delete(path);
        return;
      }
      catch (IOException)
      {
        if (attempt == 4)
        {
          return;
        }
        await Task.Delay(100 * (attempt + 1));
      }
      catch (UnauthorizedAccessException)
      {
        if (attempt == 4)
        {
          return;
        }
        await Task.Delay(100 * (attempt + 1));
      }
    }
  }

  private void DisposeProcessImmediately()
  {
    var process = _process;
    _process = null;
    if (process is not null)
    {
      try
      {
        if (!process.HasExited)
        {
          process.Kill(entireProcessTree: true);
        }
      }
      catch
      {
        // Disposal is best-effort and must not block the WinForms UI thread.
      }
      finally
      {
        process.Dispose();
      }
    }

    var streamFile = _streamFile;
    _streamFile = null;
    if (!string.IsNullOrWhiteSpace(streamFile))
    {
      try
      {
        File.Delete(streamFile);
      }
      catch
      {
        // Startup cleanup removes any file still held by a closing stream client.
      }
    }
  }
}
