using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace CodexDreamSkin.Manager;

internal sealed class DreamSkinService : IDisposable
{
  private readonly RuntimeProvisioner _runtime;
  private readonly PowerShellRunner _runner;
  private readonly SemaphoreSlim _wallpaperChange = new(1, 1);
  private SceneStreamHost? _sceneStream;
  private SceneStreamHost? _pendingSceneStream;
  private bool _disposed;

  public DreamSkinService(RuntimeProvisioner runtime)
  {
    _runtime = runtime;
    _runner = new PowerShellRunner(runtime);
  }

  public Func<string, bool>? ConfirmCodexRestart { get; set; }

  public async Task StartAsync(CancellationToken cancellationToken = default)
  {
    var arguments = new List<string> { "-Port", "9335" };
    var status = GetStatus();
    if (!status.WatcherRunning && status.CodexRunning)
    {
      if (ConfirmCodexRestart?.Invoke(
          ManagerLanguage.Text("Codex 需要重启一次以启用动态壁纸，未保存的输入可能丢失。现在重启吗？", "Codex must restart once to enable dynamic wallpapers. Unsaved input may be lost. Restart now?")) != true)
      {
        throw new OperationCanceledException(ManagerLanguage.Text("已取消启动；Codex 未发生更改。", "Startup cancelled. Codex was not changed."));
      }
      arguments.Add("-RestartExisting");
    }
    var result = await _runner.RunScriptAsync(
      _runtime.StartScript,
      arguments,
      cancellationToken,
      captureOutput: true,
      timeoutMilliseconds: PowerShellRunner.StartTimeoutMilliseconds);
    result.ThrowIfFailed(ManagerLanguage.Text("启动 Codex 动态壁纸", "Start Codex Dynamic Skin"));
  }

  public Task<bool> RestoreActiveSceneAsync(CancellationToken cancellationToken = default)
  {
    return RunWallpaperChangeAsync(async () =>
    {
      var restored = await RefreshActiveSceneStreamAsync(cancellationToken);
      if (restored && !GetStatus().WatcherRunning)
      {
        await StartAsync(cancellationToken);
      }
      return restored;
    }, cancellationToken);
  }

  public Task ApplyWallpaperAsync(string path, CancellationToken cancellationToken = default) =>
    ApplyWallpaperCoreAsync(path, null, cancellationToken);

  public Task ApplyWallpaperAsync(string path, WallpaperFraming framing, CancellationToken cancellationToken = default) =>
    ApplyWallpaperCoreAsync(path, framing, cancellationToken);

  private async Task ApplyWallpaperCoreAsync(
    string path, WallpaperFraming? framing, CancellationToken cancellationToken, string? framingSourcePath = null)
  {
    if (!File.Exists(path) || !WallpaperCatalog.IsSupported(path))
    {
      throw new InvalidOperationException(ManagerLanguage.Text("请选择有效的 PNG、JPEG、WebP、MP4 或 WebM 文件。", "Select a valid PNG, JPEG, WebP, MP4, or WebM file."));
    }

    await RunWallpaperChangeAsync(async () =>
    {
      var arguments = new List<string> { "-Action", "SetWallpaper", "-Path", path };
      if (framingSourcePath is not null)
      {
        arguments.AddRange(new[] { "-FramingSourcePath", framingSourcePath });
      }
      var result = await ApplyNonSceneCommandAsync(
        WithFraming(arguments, framing), ManagerLanguage.Text("切换壁纸", "Switch wallpaper"), cancellationToken);
      if (!GetStatus().WatcherRunning)
      {
        await StartAsync(cancellationToken);
      }
      return result;
    }, cancellationToken);
  }

  public async Task<IReadOnlyList<WallpaperEngineItem>> ListWallpaperEngineAsync(
    CancellationToken cancellationToken = default)
  {
    var result = await RunManagerCommandAsync(
      new[] { "-Action", "ListWallpaperEngine" },
      cancellationToken);
    result.ThrowIfFailed(ManagerLanguage.Text("读取 Wallpaper Engine 本地壁纸", "Load local Wallpaper Engine wallpapers"));
    using var response = JsonDocument.Parse(result.StandardOutput);
    if (!response.RootElement.TryGetProperty("items", out var items) ||
        items.ValueKind != JsonValueKind.Array)
    {
      throw new InvalidOperationException(ManagerLanguage.Text("Wallpaper Engine 壁纸列表响应无效。", "The Wallpaper Engine wallpaper list response is invalid."));
    }
    return items.EnumerateArray().Select(ParseWallpaperEngineItem).ToArray();
  }

  public Task<SavedTheme> ApplyWallpaperEngineAsync(string mediaPath, CancellationToken cancellationToken = default) =>
    ApplyWallpaperEngineCoreAsync(mediaPath, null, cancellationToken);

  public Task<SavedTheme> ApplyWallpaperEngineAsync(
    string mediaPath, WallpaperFraming framing, CancellationToken cancellationToken = default) =>
    ApplyWallpaperEngineCoreAsync(mediaPath, framing, cancellationToken);

  private async Task<SavedTheme> ApplyWallpaperEngineCoreAsync(
    string mediaPath, WallpaperFraming? framing, CancellationToken cancellationToken)
  {
    if (string.IsNullOrWhiteSpace(mediaPath))
    {
      throw new ArgumentException(ManagerLanguage.Text("Wallpaper Engine 媒体路径不能为空。", "The Wallpaper Engine media path cannot be empty."), nameof(mediaPath));
    }
    return await RunWallpaperChangeAsync(async () =>
    {
      var operation = ManagerLanguage.Text("应用 Wallpaper Engine 本地壁纸", "Apply the local Wallpaper Engine wallpaper");
      ProcessResult result;
      if (string.Equals(Path.GetFileName(mediaPath), "scene.pkg", StringComparison.OrdinalIgnoreCase))
      {
        var scenePath = await ResolveScenePathAsync(new[] { "-Path", mediaPath }, cancellationToken)
          ?? throw new InvalidOperationException(ManagerLanguage.Text("未找到 Wallpaper Engine 场景源。", "The Wallpaper Engine scene source could not be found."));
        result = await ApplySceneStreamAsync(
          scenePath, WithFraming(new[] { "-Action", "UseSceneStream" }, framing), operation, cancellationToken);
      }
      else
      {
        result = await ApplyNonSceneCommandAsync(
          WithFraming(new[] { "-Action", "UseWallpaperEngine", "-Path", mediaPath }, framing), operation, cancellationToken);
      }
      var theme = ParseThemeResult(result.StandardOutput);
      if (!GetStatus().WatcherRunning)
      {
        await StartAsync(cancellationToken);
      }
      return theme;
    }, cancellationToken);
  }

  // Falls back to the scene's static preview image after the live stream path
  // failed; keeps the desktop usable instead of leaving a dead stream theme.
  public Task ApplyWallpaperEngineSceneFallbackAsync(
    string mediaPath, Exception origin, CancellationToken cancellationToken = default) =>
    ApplyWallpaperEngineSceneFallbackCoreAsync(mediaPath, origin, null, cancellationToken);

  public Task ApplyWallpaperEngineSceneFallbackAsync(
    string mediaPath, Exception origin, WallpaperFraming framing, CancellationToken cancellationToken = default) =>
    ApplyWallpaperEngineSceneFallbackCoreAsync(mediaPath, origin, framing, cancellationToken);

  private Task ApplyWallpaperEngineSceneFallbackCoreAsync(
    string mediaPath, Exception origin, WallpaperFraming? framing, CancellationToken cancellationToken)
  {
    var previewPath = FindWallpaperEngineScenePreview(mediaPath)
      ?? throw new InvalidOperationException(ManagerLanguage.Text($"{origin.Message}；也未找到可回退的静态预览图。", $"{origin.Message} A fallback preview image could not be found."), origin);
    return ApplyWallpaperCoreAsync(previewPath, framing, cancellationToken, mediaPath);
  }

  public Task<Bitmap> CaptureScenePreviewAsync(string scenePath, CancellationToken cancellationToken) =>
    ScenePreview.CaptureAsync(_runtime.StateRoot, scenePath, _sceneStream, cancellationToken);

  private static string? FindWallpaperEngineScenePreview(string mediaPath)
  {
    var projectDirectory = Path.GetDirectoryName(Path.GetFullPath(mediaPath));
    if (string.IsNullOrWhiteSpace(projectDirectory) || !Directory.Exists(projectDirectory))
    {
      return null;
    }
    var extensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
      ".jpg", ".jpeg", ".png", ".webp",
    };
    try
    {
      return Directory
        .EnumerateFiles(projectDirectory, "preview.*", SearchOption.TopDirectoryOnly)
        .FirstOrDefault(path => extensions.Contains(Path.GetExtension(path)));
    }
    catch (IOException)
    {
      return null;
    }
    catch (UnauthorizedAccessException)
    {
      return null;
    }
  }

  public async Task<IReadOnlyList<SavedTheme>> ListSavedThemesAsync(
    CancellationToken cancellationToken = default)
  {
    var result = await RunManagerCommandAsync(new[] { "-Action", "ListThemes" }, cancellationToken);
    result.ThrowIfFailed(ManagerLanguage.Text("读取已保存主题", "Load saved themes"));
    using var response = JsonDocument.Parse(result.StandardOutput);
    if (!response.RootElement.TryGetProperty("themes", out var themes) ||
        themes.ValueKind != JsonValueKind.Array)
    {
      throw new InvalidOperationException(ManagerLanguage.Text("主题列表响应无效。", "The theme list response is invalid."));
    }
    return themes.EnumerateArray().Select(ParseSavedTheme).ToArray();
  }

  public async Task<SavedTheme> SaveCurrentThemeAsync(
    string name,
    CancellationToken cancellationToken = default)
  {
    if (string.IsNullOrWhiteSpace(name))
    {
      throw new ArgumentException(ManagerLanguage.Text("主题名称不能为空。", "The theme name cannot be empty."), nameof(name));
    }
    return await RunWallpaperChangeAsync(async () =>
    {
      var result = await RunManagerCommandAsync(
        new[] { "-Action", "SaveTheme", "-Name", name.Trim() }, cancellationToken);
      result.ThrowIfFailed(ManagerLanguage.Text("保存当前主题", "Save the current theme"));
      return ParseThemeResult(result.StandardOutput);
    }, cancellationToken);
  }

  public Task<SavedTheme> ApplySavedThemeAsync(string themeId, CancellationToken cancellationToken = default) =>
    ApplySavedThemeCoreAsync(themeId, null, cancellationToken);

  public Task<SavedTheme> ApplySavedThemeAsync(
    string themeId, WallpaperFraming framing, CancellationToken cancellationToken = default) =>
    ApplySavedThemeCoreAsync(themeId, framing, cancellationToken);

  private async Task<SavedTheme> ApplySavedThemeCoreAsync(
    string themeId, WallpaperFraming? framing, CancellationToken cancellationToken)
  {
    if (string.IsNullOrWhiteSpace(themeId))
    {
      throw new ArgumentException(ManagerLanguage.Text("主题标识不能为空。", "The theme identifier cannot be empty."), nameof(themeId));
    }
    return await RunWallpaperChangeAsync(async () =>
    {
      var operation = ManagerLanguage.Text("应用已保存主题", "Apply the saved theme");
      var selection = new[] { "-ThemeId", themeId };
      var scenePath = await ResolveScenePathAsync(selection, cancellationToken);
      var arguments = WithFraming(new[] { "-Action", "UseTheme", "-ThemeId", themeId }, framing);
      var result = scenePath is null
        ? await ApplyNonSceneCommandAsync(arguments, operation, cancellationToken)
        : await ApplySceneStreamAsync(scenePath, arguments, operation, cancellationToken);
      var theme = ParseThemeResult(result.StandardOutput);
      if (!GetStatus().WatcherRunning)
      {
        await StartAsync(cancellationToken);
      }
      return theme;
    }, cancellationToken);
  }

  public Task<WallpaperFraming> GetWallpaperFramingAsync(string path, CancellationToken cancellationToken = default) =>
    GetWallpaperFramingCoreAsync(new[] { "-Path", path }, cancellationToken);

  public Task<WallpaperFraming> GetSavedThemeFramingAsync(string themeId, CancellationToken cancellationToken = default) =>
    GetWallpaperFramingCoreAsync(new[] { "-ThemeId", themeId }, cancellationToken);

  public WallpaperFraming GetActiveWallpaperFraming()
  {
    try
    {
      var path = Path.Combine(_runtime.StateRoot, "active-theme", "theme.json");
      using var theme = JsonDocument.Parse(File.ReadAllText(path));
      return WallpaperFraming.Read(theme.RootElement);
    }
    catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or JsonException)
    {
      return WallpaperFraming.Default;
    }
  }

  private async Task<WallpaperFraming> GetWallpaperFramingCoreAsync(
    string[] selection, CancellationToken cancellationToken)
  {
    var result = await RunManagerCommandAsync(new[] { "-Action", "GetFraming" }.Concat(selection), cancellationToken);
    result.ThrowIfFailed(ManagerLanguage.Text("读取画面设置", "Load framing settings"));
    using var response = JsonDocument.Parse(result.StandardOutput);
    return WallpaperFraming.Read(response.RootElement);
  }

  private static string[] WithFraming(IEnumerable<string> arguments, WallpaperFraming? framing)
  {
    if (framing is not { } value)
    {
      return arguments.ToArray();
    }
    var normalized = value.Normalize();
    return arguments.Concat(new[]
    {
      "-FramingMode", normalized.Mode,
      "-FramingZoom", normalized.Zoom.ToString("R", CultureInfo.InvariantCulture),
      "-FramingX", normalized.X.ToString("R", CultureInfo.InvariantCulture),
      "-FramingY", normalized.Y.ToString("R", CultureInfo.InvariantCulture),
    }).ToArray();
  }

  public async Task SetRevealAsync(int percent, CancellationToken cancellationToken = default)
  {
    if (percent is < 0 or > 100)
    {
      throw new ArgumentOutOfRangeException(nameof(percent));
    }
    await RunWallpaperChangeAsync(async () =>
    {
      var result = await RunManagerCommandAsync(
        new[] { "-Action", "SetReveal", "-Percent", percent.ToString() }, cancellationToken);
      result.ThrowIfFailed(ManagerLanguage.Text("调整壁纸透出程度", "Adjust wallpaper reveal"));
      return result;
    }, cancellationToken);
  }

  // Panel translucency (frosted-glass strength) rides the existing theme
  // preferences chain: theme-preferences.json stores
  // themes.<activeThemeId>.transparency (0 = most solid, 100 = most
  // translucent), the running injector watcher polls that file, folds the
  // value into the payload fingerprint and hot-applies it through the
  // renderer's --ds-user-surface-alpha knob — no Codex restart, no extra
  // injection channel.
  public async Task SetPanelTransparencyAsync(int percent, CancellationToken cancellationToken = default)
  {
    if (percent is < 0 or > 100)
    {
      throw new ArgumentOutOfRangeException(nameof(percent));
    }
    var themeId = await GetActiveThemeIdAsync(cancellationToken);
    if (string.IsNullOrWhiteSpace(themeId))
    {
      throw new InvalidOperationException(ManagerLanguage.Text("当前没有已应用的动态壁纸主题，请先应用一个壁纸。", "Apply a wallpaper before adjusting its panel transparency."));
    }
    var preferencesPath = ThemePreferencesPath;
    JsonObject root;
    try
    {
      root = JsonNode.Parse(await File.ReadAllTextAsync(preferencesPath, cancellationToken)) as JsonObject
        ?? new JsonObject();
    }
    catch (Exception exception) when (
      exception is JsonException or FileNotFoundException or DirectoryNotFoundException or IOException)
    {
      // Missing or unreadable preferences start a fresh document; the injector
      // treats an unreadable file the same way (theme transparency defaults).
      root = new JsonObject();
    }
    root["schemaVersion"] = 1;
    if (root["themes"] is not JsonObject themes)
    {
      themes = new JsonObject();
    }
    if (themes[themeId] is not JsonObject entry)
    {
      entry = new JsonObject();
    }
    entry["transparency"] = percent;
    themes[themeId] = entry;
    root["themes"] = themes;
    Directory.CreateDirectory(_runtime.StateRoot);
    var temporaryPath = $"{preferencesPath}.{Guid.NewGuid():N}.tmp";
    try
    {
      await File.WriteAllTextAsync(
        temporaryPath,
        root.ToJsonString(new JsonSerializerOptions { WriteIndented = true }),
        cancellationToken);
      File.Move(temporaryPath, preferencesPath, overwrite: true);
    }
    finally
    {
      if (File.Exists(temporaryPath))
      {
        try { File.Delete(temporaryPath); } catch (IOException) { }
      }
    }
  }

  private string ThemePreferencesPath => Path.Combine(_runtime.StateRoot, "theme-preferences.json");

  private async Task<string?> GetActiveThemeIdAsync(CancellationToken cancellationToken)
  {
    var themePath = Path.Combine(_runtime.StateRoot, "active-theme", "theme.json");
    if (!File.Exists(themePath))
    {
      return null;
    }
    using var theme = JsonDocument.Parse(await File.ReadAllTextAsync(themePath, cancellationToken));
    return theme.RootElement.TryGetProperty("id", out var idElement) &&
      idElement.ValueKind == JsonValueKind.String
        ? idElement.GetString()
        : null;
  }

  private static int? ReadPanelTransparencyPercent(string? preferencesPath, string? themeId)
  {
    if (string.IsNullOrWhiteSpace(themeId) || !File.Exists(preferencesPath))
    {
      return null;
    }
    try
    {
      using var document = JsonDocument.Parse(File.ReadAllText(preferencesPath));
      var root = document.RootElement;
      if (!root.TryGetProperty("schemaVersion", out var schema) ||
          schema.ValueKind != JsonValueKind.Number ||
          schema.GetInt32() != 1 ||
          !root.TryGetProperty("themes", out var themes) ||
          themes.ValueKind != JsonValueKind.Object ||
          !themes.TryGetProperty(themeId, out var entry) ||
          entry.ValueKind != JsonValueKind.Object ||
          !entry.TryGetProperty("transparency", out var transparency) ||
          !transparency.TryGetInt32(out var percent) ||
          percent is < 0 or > 100)
      {
        return null;
      }
      return percent;
    }
    catch
    {
      // Status rendering stays available even while the preferences file is
      // being replaced atomically or holds a partially written document.
      return null;
    }
  }

  public async Task SetPausedAsync(bool paused, CancellationToken cancellationToken = default)
  {
    await RunWallpaperChangeAsync(async () =>
    {
      if (!paused && await RefreshActiveSceneStreamAsync(cancellationToken) && !GetStatus().WatcherRunning)
      {
        await StartAsync(cancellationToken);
      }
      var result = await RunManagerCommandAsync(
        new[] { "-Action", paused ? "Pause" : "Resume" }, cancellationToken);
      result.ThrowIfFailed(paused ? ManagerLanguage.Text("暂停皮肤", "Pause the skin") : ManagerLanguage.Text("恢复皮肤", "Resume the skin"));
      if (paused)
      {
        await StopSceneStreamAsync();
      }
      return result;
    }, cancellationToken);
  }

  public async Task RestoreAsync(CancellationToken cancellationToken = default)
  {
    await RunWallpaperChangeAsync(async () =>
    {
      var arguments = new List<string> { "-Port", "9335", "-RestoreBaseTheme" };
      if (GetStatus().CodexRunning)
      {
        if (ConfirmCodexRestart?.Invoke(
            ManagerLanguage.Text("恢复官方外观将关闭 Codex、移除动态壁纸，然后重新打开官方应用。是否继续？", "Restoring the official appearance will close Codex, remove the wallpaper, and reopen the official app. Continue?")) != true)
        {
          throw new OperationCanceledException(ManagerLanguage.Text("已取消恢复；Codex 未发生更改。", "Restore cancelled. Codex was not changed."));
        }
        arguments.Add("-ForceRestart");
      }
      var result = await _runner.RunScriptAsync(
        _runtime.RestoreScript,
        arguments,
        cancellationToken,
        timeoutMilliseconds: PowerShellRunner.RestoreTimeoutMilliseconds);
      result.ThrowIfFailed(ManagerLanguage.Text("恢复 Codex 官方外观", "Restore the official Codex appearance"));
      await StopSceneStreamAsync();
      return result;
    }, cancellationToken);
  }

  public DreamSkinStatus GetStatus()
  {
    var statePath = Path.Combine(_runtime.StateRoot, "state.json");
    var themePath = Path.Combine(_runtime.StateRoot, "active-theme", "theme.json");
    var paused = File.Exists(Path.Combine(_runtime.StateRoot, "paused"));
    var watcherRunning = false;
    string? activeTheme = null;
    string? activeThemeId = null;
    string? mediaPath = null;
    WallpaperKind? mediaKind = null;
    var reveal = 100;

    try
    {
      if (File.Exists(statePath))
      {
        using var state = JsonDocument.Parse(File.ReadAllText(statePath));
        var cdpPort = state.RootElement.TryGetProperty("port", out var portElement) &&
          portElement.TryGetInt32(out var savedPort)
            ? savedPort
            : 0;
        if (state.RootElement.TryGetProperty("injectorPid", out var pidElement) &&
            pidElement.TryGetInt32(out var pid))
        {
          try
          {
            using var process = Process.GetProcessById(pid);
            watcherRunning = !process.HasExited &&
              process.ProcessName.Equals("node", StringComparison.OrdinalIgnoreCase) &&
              cdpPort is >= 1024 and <= 65535 &&
              System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties()
                .GetActiveTcpListeners()
                .Any(endpoint =>
                  endpoint.Port == cdpPort &&
                  System.Net.IPAddress.IsLoopback(endpoint.Address));
          }
          catch
          {
            watcherRunning = false;
          }
        }
      }

      if (File.Exists(themePath))
      {
        using var theme = JsonDocument.Parse(File.ReadAllText(themePath));
        if (theme.RootElement.TryGetProperty("name", out var nameElement))
        {
          activeTheme = nameElement.GetString();
        }
        if (theme.RootElement.TryGetProperty("id", out var idElement) &&
            idElement.ValueKind == JsonValueKind.String)
        {
          activeThemeId = idElement.GetString();
        }
        if (activeTheme is not null)
        {
          activeTheme = ManagerLanguage.ThemeDisplayName(activeThemeId, activeTheme);
        }
        if (theme.RootElement.TryGetProperty("image", out var imageElement))
        {
          var image = imageElement.GetString();
          if (!string.IsNullOrWhiteSpace(image))
          {
            mediaPath = Path.Combine(Path.GetDirectoryName(themePath)!, image);
            mediaKind = WallpaperCatalog.GetKind(mediaPath);
          }
        }
        if (theme.RootElement.TryGetProperty("media", out var mediaElement) &&
            mediaElement.TryGetProperty("opacity", out var opacityElement) &&
            opacityElement.TryGetDouble(out var opacity))
        {
          reveal = Math.Clamp((int)Math.Round(opacity * 100), 0, 100);
        }
        if (theme.RootElement.TryGetProperty("media", out mediaElement) &&
            mediaElement.TryGetProperty("type", out var mediaTypeElement) &&
            mediaTypeElement.ValueKind == JsonValueKind.String &&
            mediaTypeElement.GetString()?.Equals("scene", StringComparison.OrdinalIgnoreCase) == true)
        {
          mediaKind = WallpaperKind.Scene;
          if (mediaElement.TryGetProperty("scenePath", out var scenePathElement) &&
              scenePathElement.ValueKind == JsonValueKind.String &&
              File.Exists(scenePathElement.GetString()))
          {
            mediaPath = scenePathElement.GetString();
          }
        }
      }
    }
    catch
    {
      // Status rendering stays available even if an external process is replacing state atomically.
    }

    var codexRunning = IsAnyProcessRunning("ChatGPT") ||
      IsAnyProcessRunning("Codex");
    return new DreamSkinStatus(
      watcherRunning,
      codexRunning,
      paused,
      activeTheme,
      mediaPath,
      mediaKind,
      reveal,
      ReadPanelTransparencyPercent(ThemePreferencesPath, activeThemeId));
  }

  private Task<ProcessResult> RunManagerCommandAsync(
    IEnumerable<string> arguments,
    CancellationToken cancellationToken) =>
    _runner.RunScriptAsync(
      _runtime.ManagerCommandScript,
      arguments,
      cancellationToken,
      timeoutMilliseconds: PowerShellRunner.DefaultTimeoutMilliseconds);

  private static SavedTheme ParseThemeResult(string json)
  {
    using var response = JsonDocument.Parse(json);
    return ParseSavedTheme(response.RootElement);
  }

  public void Dispose()
  {
    if (_disposed)
    {
      return;
    }
    _disposed = true;
    _pendingSceneStream?.Dispose();
    _pendingSceneStream = null;
    _sceneStream?.Dispose();
    _sceneStream = null;
  }

  private async Task<T> RunWallpaperChangeAsync<T>(Func<Task<T>> change, CancellationToken cancellationToken)
  {
    await _wallpaperChange.WaitAsync(cancellationToken);
    try
    {
      ObjectDisposedException.ThrowIf(_disposed, this);
      return await change();
    }
    finally
    {
      _wallpaperChange.Release();
    }
  }

  private async Task<string?> ResolveScenePathAsync(
    IEnumerable<string> selection,
    CancellationToken cancellationToken)
  {
    var result = await RunManagerCommandAsync(new[] { "-Action", "ResolveScene" }.Concat(selection), cancellationToken);
    result.ThrowIfFailed(ManagerLanguage.Text("读取 Wallpaper Engine 场景来源", "Load the Wallpaper Engine scene source"));
    using var response = JsonDocument.Parse(result.StandardOutput);
    var path = response.RootElement.GetProperty("scenePath");
    return path.ValueKind == JsonValueKind.Null ? null : path.GetString();
  }

  private async Task<bool> RefreshActiveSceneStreamAsync(CancellationToken cancellationToken)
  {
    var scenePath = await ResolveScenePathAsync(Array.Empty<string>(), cancellationToken);
    if (scenePath is null)
    {
      return false;
    }
    await ApplySceneStreamAsync(
      scenePath, new[] { "-Action", "UseSceneStream", "-RefreshActiveScene" },
      ManagerLanguage.Text("恢复 Wallpaper Engine 场景", "Restore the Wallpaper Engine scene"), cancellationToken);
    return true;
  }

  private async Task<ProcessResult> ApplySceneStreamAsync(
    string scenePath,
    string[] arguments,
    string operation,
    CancellationToken cancellationToken)
  {
    ObjectDisposedException.ThrowIf(_disposed, this);
    var candidate = new SceneStreamHost(_runtime.StateRoot);
    _pendingSceneStream = candidate;
    try
    {
      var streamUrl = await candidate.StartAsync(scenePath, cancellationToken);
      cancellationToken.ThrowIfCancellationRequested();
      ObjectDisposedException.ThrowIf(_disposed, this);
      // Once publication begins, wait for the result before deciding which host to keep.
      var result = await RunManagerCommandAsync(
        arguments.Concat(new[] { "-Path", scenePath, "-StreamUrl", streamUrl }), CancellationToken.None);
      result.ThrowIfFailed(operation);
      await StopSceneStreamAsync();
      ObjectDisposedException.ThrowIf(_disposed, this);
      _sceneStream = candidate;
      return result;
    }
    catch
    {
      candidate.Dispose();
      throw;
    }
    finally
    {
      _pendingSceneStream = null;
    }
  }

  private async Task<ProcessResult> ApplyNonSceneCommandAsync(
    string[] arguments,
    string operation,
    CancellationToken cancellationToken)
  {
    var result = await RunManagerCommandAsync(arguments, cancellationToken);
    result.ThrowIfFailed(operation);
    await StopSceneStreamAsync();
    return result;
  }

  private async Task StopSceneStreamAsync()
  {
    var previous = _sceneStream;
    if (previous is null)
    {
      return;
    }
    try
    {
      await previous.StopAsync();
    }
    catch
    {
      // The theme change is already committed. Disposal retries cleanup.
    }
    finally
    {
      previous.Dispose();
      _sceneStream = null;
    }
  }

  private static SavedTheme ParseSavedTheme(JsonElement element)
  {
    var id = RequireJsonString(element, "themeId", "id");
    return new SavedTheme(
      id,
      ManagerLanguage.ThemeDisplayName(id, RequireJsonString(element, "name")),
      ParseWallpaperKind(RequireJsonString(element, "mediaType")));
  }

  private static WallpaperEngineItem ParseWallpaperEngineItem(JsonElement element)
  {
    if (!element.TryGetProperty("length", out var lengthElement) || !lengthElement.TryGetInt64(out var length) ||
        length < 1)
    {
      throw new InvalidOperationException(ManagerLanguage.Text("Wallpaper Engine 条目缺少有效的媒体大小。", "The Wallpaper Engine item has an invalid media size."));
    }
    return new WallpaperEngineItem(
      RequireJsonString(element, "workshopId"),
      RequireJsonString(element, "name"),
      RequireJsonString(element, "workshopRoot"),
      RequireJsonString(element, "projectDirectory"),
      RequireJsonString(element, "relativePath"),
      RequireJsonString(element, "mediaPath"),
      ParseWallpaperKind(RequireJsonString(element, "mediaType")),
      length);
  }

  private static string RequireJsonString(
    JsonElement element,
    string property,
    string? fallbackProperty = null)
  {
    if (element.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String &&
        !string.IsNullOrWhiteSpace(value.GetString()))
    {
      return value.GetString()!;
    }
    if (fallbackProperty is not null && element.TryGetProperty(fallbackProperty, out value) &&
        value.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(value.GetString()))
    {
      return value.GetString()!;
    }
    throw new InvalidOperationException(ManagerLanguage.Text($"主题响应缺少有效字段：{property}。", $"The theme response is missing a valid field: {property}."));
  }

  private static WallpaperKind ParseWallpaperKind(string mediaType) =>
    mediaType.Equals("video", StringComparison.OrdinalIgnoreCase)
      ? WallpaperKind.Video
      : mediaType.Equals("scene", StringComparison.OrdinalIgnoreCase)
        ? WallpaperKind.Scene
      : mediaType.Equals("image", StringComparison.OrdinalIgnoreCase)
        ? WallpaperKind.Image
        : throw new InvalidOperationException(ManagerLanguage.Text($"主题响应包含未知媒体类型：{mediaType}。", $"The theme response contains an unknown media type: {mediaType}."));

  private static bool IsAnyProcessRunning(string processName)
  {
    var processes = Process.GetProcessesByName(processName);
    try
    {
      return processes.Any(process => !process.HasExited);
    }
    finally
    {
      foreach (var process in processes)
      {
        process.Dispose();
      }
    }
  }
}
