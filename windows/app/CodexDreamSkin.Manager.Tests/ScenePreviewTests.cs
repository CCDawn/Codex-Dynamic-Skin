using System.Diagnostics;
using CodexDreamSkin.Manager;

internal static class ScenePreviewTests
{
  private const string FixtureMode = "DREAM_SKIN_TEST_PREVIEW_SIDECAR";
  private const string FixtureReceipt = "DREAM_SKIN_TEST_PREVIEW_RECEIPT";

  public static bool RunSidecarFixture()
  {
    if (Environment.GetEnvironmentVariable(FixtureMode) != "1")
    {
      return false;
    }

    var path = Environment.GetEnvironmentVariable("WP_FRAME_DUMP")
      ?? throw new InvalidOperationException("Missing fixture frame path.");
    if (Environment.GetEnvironmentVariable(FixtureReceipt) is { } receipt)
    {
      var pending = receipt + ".tmp";
      File.WriteAllLines(pending, [Environment.ProcessId.ToString(), Path.GetDirectoryName(path)!]);
      File.Move(pending, receipt);
      Thread.Sleep(TimeSpan.FromSeconds(30));
    }
    else
    {
      using var frame = Frame("P6\n1 1\n255\n"u8, [30, 40, 50]);
      using var output = File.Create(path);
      frame.CopyTo(output);
    }
    return true;
  }

  public static void Run()
  {
    // Odd width exercises stride padding. End the header before a whitespace-valued first pixel.
    byte[] pixels = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180];
    using (var stream = Frame("P6\r\n3 2\r\n255\r\n"u8, pixels))
    using (var bitmap = ScenePreview.ReadFrame(stream, CancellationToken.None))
    {
      Check(bitmap.Size == new Size(3, 2) && bitmap.GetPixel(0, 0) == Color.FromArgb(10, 20, 30) &&
        bitmap.GetPixel(2, 1) == Color.FromArgb(160, 170, 180),
        "scene preview decodes the full source canvas and preserves RGB order across rows");
    }

    Reject("P3\n3 2\n255\n"u8, pixels);
    Reject("P6\n2000000 2\n255\n"u8, pixels);
    Reject("P6\n3 2\n254\n"u8, pixels);
    Reject("P6\n3 2\n255\n"u8, pixels.AsSpan(1));
    Reject("P6\n3 2\n255\n"u8, [.. pixels, 0]);
    using var cancelled = Frame("P6\n3 2\n255\n"u8, pixels);
    try
    {
      using var unused = ScenePreview.ReadFrame(cancelled, new CancellationToken(true));
      throw new InvalidOperationException("The cancelled scene preview unexpectedly returned a bitmap.");
    }
    catch (OperationCanceledException)
    {
      Console.WriteLine("PASS scene preview frame decoding honors cancellation");
    }
    VerifyDirectoryCleanupRetriesAsync().GetAwaiter().GetResult();
    VerifySidecarLifecycleAsync().GetAwaiter().GetResult();
  }

  private static async Task VerifyDirectoryCleanupRetriesAsync()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-preview-lock-tests-");
    try
    {
      Task cleanup;
      using (File.Create(Path.Combine(fixture.FullName, "locked-frame.ppm")))
      {
        cleanup = ScenePreview.DeleteRenderDirectoryAsync(fixture);
        Check(!cleanup.IsCompleted && Directory.Exists(fixture.FullName),
          "scene preview cleanup retries when a Windows file handle blocks deletion");
      }
      await cleanup;
      Check(!Directory.Exists(fixture.FullName),
        "scene preview cleanup removes the temporary directory after the file handle closes");
    }
    finally
    {
      if (Directory.Exists(fixture.FullName))
      {
        fixture.Delete(recursive: true);
      }
    }
  }

  private static async Task VerifySidecarLifecycleAsync()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-preview-tests-");
    const string viewerVariable = "CODEX_DREAM_SKIN_SCENE_VIEWER";
    var originalViewer = Environment.GetEnvironmentVariable(viewerVariable);
    try
    {
      var steam = Path.Combine(fixture.FullName, "steamapps");
      var project = Directory.CreateDirectory(Path.Combine(steam, "workshop", "content", "431960", "12345"));
      Directory.CreateDirectory(Path.Combine(steam, "common", "wallpaper_engine", "assets", "shaders"));
      var scene = Path.Combine(project.FullName, "scene.pkg");
      File.WriteAllText(scene, "fixture");
      var activeTheme = Path.Combine(fixture.FullName, "active-theme.txt");
      File.WriteAllText(activeTheme, "original");

      Environment.SetEnvironmentVariable(viewerVariable,
        Path.ChangeExtension(typeof(ScenePreviewTests).Assembly.Location, ".exe"));
      Environment.SetEnvironmentVariable(FixtureMode, "1");
      using (var frame = await ScenePreview.CaptureAsync(fixture.FullName, scene, null, CancellationToken.None))
      {
        Check(frame.GetPixel(0, 0) == Color.FromArgb(30, 40, 50), "scene preview reads the sidecar capture");
      }

      var receipt = Path.Combine(fixture.FullName, "renderer-receipt.txt");
      Environment.SetEnvironmentVariable(FixtureReceipt, receipt);
      using var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(10));
      var capture = ScenePreview.CaptureAsync(fixture.FullName, scene, null, cancellation.Token);
      try
      {
        while (!File.Exists(receipt))
        {
          cancellation.Token.ThrowIfCancellationRequested();
          await Task.Delay(25);
        }
        var evidence = File.ReadAllLines(receipt);
        using var sidecar = Process.GetProcessById(int.Parse(evidence[0]));
        cancellation.Cancel();
        try
        {
          using var unused = await capture;
          throw new InvalidOperationException("The cancelled renderer unexpectedly completed.");
        }
        catch (OperationCanceledException)
        {
          Check(sidecar.HasExited, $"cancelling scene preview terminates its sidecar (PID {evidence[0]})");
          Check(!Directory.Exists(evidence[1]),
            $"cancelling scene preview removes its temporary directory ('{evidence[1]}')");
        }
      }
      finally
      {
        await cancellation.CancelAsync();
        try
        {
          using var unused = await capture;
        }
        catch (OperationCanceledException)
        {
        }
      }
      Check(File.ReadAllText(activeTheme) == "original", "scene preview leaves the active theme untouched");
    }
    finally
    {
      Environment.SetEnvironmentVariable(viewerVariable, originalViewer);
      Environment.SetEnvironmentVariable(FixtureMode, null);
      Environment.SetEnvironmentVariable(FixtureReceipt, null);
      fixture.Delete(recursive: true);
    }
  }

  private static MemoryStream Frame(ReadOnlySpan<byte> header, ReadOnlySpan<byte> pixels)
  {
    var stream = new MemoryStream();
    stream.Write(header);
    stream.Write(pixels);
    stream.Position = 0;
    return stream;
  }

  private static void Reject(ReadOnlySpan<byte> header, ReadOnlySpan<byte> pixels)
  {
    using var stream = Frame(header, pixels);
    try
    {
      using var unused = ScenePreview.ReadFrame(stream, CancellationToken.None);
      throw new InvalidOperationException("The invalid scene preview unexpectedly returned a bitmap.");
    }
    catch (InvalidDataException)
    {
      Console.WriteLine("PASS scene preview rejects an invalid sidecar frame");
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
