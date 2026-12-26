using System.Diagnostics;
using CodexDreamSkin.Manager;

internal static class SceneStreamHostTests
{
  public static void Run()
  {
    VerifySceneTargetArguments();
    VerifyImmediateGrowthAsync().GetAwaiter().GetResult();
    VerifyFirstGrowthAsync().GetAwaiter().GetResult();
    VerifyGrowthAwaitAsync().GetAwaiter().GetResult();
    VerifyGrowthTimeoutAsync().GetAwaiter().GetResult();
    VerifyGrowthCancellationAsync().GetAwaiter().GetResult();
    Console.WriteLine("Scene stream host checks passed.");
  }

  private static void VerifySceneTargetArguments()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-scene-host-");
    const string viewerVariable = "CODEX_DREAM_SKIN_SCENE_VIEWER";
    var originalViewer = Environment.GetEnvironmentVariable(viewerVariable);
    try
    {
      var steam = Path.Combine(fixture.FullName, "steamapps");
      var project = Directory.CreateDirectory(Path.Combine(steam, "workshop", "content", "431960", "12345"));
      Directory.CreateDirectory(Path.Combine(steam, "common", "wallpaper_engine", "assets", "shaders"));
      var scene = Path.Combine(project.FullName, "scene.pkg");
      File.WriteAllText(scene, "fixture");
      var viewer = Path.Combine(fixture.FullName, "SceneViewer.exe");
      File.WriteAllText(viewer, "fixture");
      Environment.SetEnvironmentVariable(viewerVariable, viewer);

      foreach (var (mode, expected) in new[]
      {
        (PerformanceMode.Smooth, 30),
        (PerformanceMode.Balanced, 24),
        (PerformanceMode.Saver, 15),
      })
      {
        var startInfo = SceneStreamHost.CreateViewerStartInfo(fixture.FullName, scene, mode);
        var arguments = startInfo.ArgumentList.ToArray();
        var fpsIndex = Array.IndexOf(arguments, "--fps");
        Check(fpsIndex >= 0 && fpsIndex + 1 < arguments.Length && arguments[fpsIndex + 1] == expected.ToString(),
          $"scene renderer receives {expected} fps for {mode}");
        using var host = new SceneStreamHost(fixture.FullName, mode);
        Check(host.TargetFps == expected && host.TargetFps >= PerformanceModePolicy.MinimumSceneTargetFps,
          $"scene host reports the {expected} fps target for {mode}");
      }
    }
    finally
    {
      Environment.SetEnvironmentVariable(viewerVariable, originalViewer);
      fixture.Delete(recursive: true);
    }
  }

  private static async Task VerifyImmediateGrowthAsync()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-scene-liveness-ready-");
    try
    {
      var file = Path.Combine(fixture.FullName, "stream.mp4");
      File.WriteAllText(file, "12345678");
      var started = Stopwatch.StartNew();
      var grew = await SceneStreamHost.WaitForStreamFileGrowthAsync(
        file, 4, TimeSpan.FromSeconds(5), CancellationToken.None);
      Check(grew && started.Elapsed < TimeSpan.FromSeconds(1),
        "scene stream liveness returns immediately when the encoder already wrote data");
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static async Task VerifyGrowthAwaitAsync()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-scene-liveness-growth-");
    try
    {
      var file = Path.Combine(fixture.FullName, "stream.mp4");
      File.WriteAllText(file, "abcd");
      var started = Stopwatch.StartNew();
      var wait = SceneStreamHost.WaitForStreamFileGrowthAsync(
        file, 4, TimeSpan.FromSeconds(5), CancellationToken.None);
      using (var stream = new FileStream(file, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete))
      {
        stream.Write(new byte[] { (byte)'e', (byte)'f' });
        stream.Flush(flushToDisk: true);
      }
      var grew = await wait.WaitAsync(TimeSpan.FromSeconds(2));
      Check(grew && started.Elapsed < TimeSpan.FromSeconds(1.5),
        "scene stream liveness reacts to encoder growth instead of using a fixed 3-second wait");
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static async Task VerifyFirstGrowthAsync()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-scene-liveness-create-");
    try
    {
      var file = Path.Combine(fixture.FullName, "stream.mp4");
      var started = Stopwatch.StartNew();
      var wait = SceneStreamHost.WaitForStreamFileGrowthAsync(
        file, 0, TimeSpan.FromSeconds(5), CancellationToken.None);
      using (var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete))
      {
        stream.Write(new byte[] { 1, 2, 3, 4 });
        stream.Flush(flushToDisk: true);
      }
      var grew = await wait.WaitAsync(TimeSpan.FromSeconds(2));
      Check(grew && started.Elapsed < TimeSpan.FromSeconds(1.5),
        "scene stream liveness notices the first encoded bytes without waiting for the timeout");
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static async Task VerifyGrowthTimeoutAsync()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-scene-liveness-timeout-");
    try
    {
      var file = Path.Combine(fixture.FullName, "stream.mp4");
      File.WriteAllText(file, "abcd");
      var grew = await SceneStreamHost.WaitForStreamFileGrowthAsync(
        file, 4, TimeSpan.FromMilliseconds(120), CancellationToken.None);
      Check(!grew, "scene stream liveness still fails closed when encoder output never grows");
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static async Task VerifyGrowthCancellationAsync()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-scene-liveness-cancel-");
    try
    {
      var file = Path.Combine(fixture.FullName, "stream.mp4");
      File.WriteAllText(file, "abcd");
      using var cancellation = new CancellationTokenSource();
      var wait = SceneStreamHost.WaitForStreamFileGrowthAsync(
        file, 4, TimeSpan.FromSeconds(5), cancellation.Token);
      await cancellation.CancelAsync();
      try
      {
        await wait;
        throw new InvalidOperationException("Cancelled scene stream liveness wait unexpectedly completed.");
      }
      catch (OperationCanceledException)
      {
        Console.WriteLine("PASS scene stream liveness honors cancellation");
      }
    }
    finally
    {
      fixture.Delete(recursive: true);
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
