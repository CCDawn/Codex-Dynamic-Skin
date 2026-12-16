using System.Diagnostics;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

namespace CodexDreamSkin.Manager;

internal static class ScenePreview
{
  private static readonly SemaphoreSlim RendererSlot = new(1, 1);

  public static async Task<Bitmap> CaptureAsync(
    string stateRoot, string scenePath, SceneStreamHost? activeStream, CancellationToken cancellationToken)
  {
    cancellationToken.ThrowIfCancellationRequested();
    var fullScenePath = Path.GetFullPath(scenePath);
    if (activeStream?.GetActivePreviewUri(fullScenePath) is { } uri &&
        await ScenePreviewStream.TryCaptureAsync(uri, cancellationToken) is { } activeFrame)
    {
      return activeFrame;
    }

    await RendererSlot.WaitAsync(cancellationToken).ConfigureAwait(false);
    try
    {
      return await Task.Run(() => RenderAsync(stateRoot, fullScenePath, cancellationToken), cancellationToken)
        .ConfigureAwait(false);
    }
    finally
    {
      RendererSlot.Release();
    }
  }

  private static async Task<Bitmap> RenderAsync(
    string stateRoot, string fullScenePath, CancellationToken cancellationToken)
  {
    var startInfo = SceneStreamHost.CreateViewerStartInfo(stateRoot, fullScenePath);
    var directory = Directory.CreateTempSubdirectory("codex-dream-skin-scene-preview-");
    try
    {
      var framePath = Path.Combine(directory.FullName, "frame.ppm");
      startInfo.WorkingDirectory = directory.FullName;
      startInfo.ArgumentList.Add("--cache-path");
      startInfo.ArgumentList.Add(Path.Combine(directory.FullName, "cache"));
      // Frame dump is a separate, single-frame mode. Avoid inheriting encoder settings.
      startInfo.Environment.Remove("WP_ENCODE_MP4");
      startInfo.Environment.Remove("WP_STREAM_PORT");
      startInfo.Environment.Remove("WP_STREAM_TOKEN");
      startInfo.Environment.Remove("WP_COMPILE_ONLY");
      startInfo.Environment["WP_FRAME_DUMP"] = framePath;

      using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
      timeout.CancelAfter(TimeSpan.FromSeconds(15));
      timeout.Token.ThrowIfCancellationRequested();
      using var process = Process.Start(startInfo)
        ?? throw new InvalidOperationException(ManagerLanguage.Text("场景预览渲染器未能启动。", "Could not start the scene preview renderer."));
      try
      {
        await Task.WhenAll(
          process.WaitForExitAsync(timeout.Token),
          process.StandardOutput.BaseStream.CopyToAsync(Stream.Null, timeout.Token),
          process.StandardError.BaseStream.CopyToAsync(Stream.Null, timeout.Token)).ConfigureAwait(false);
        cancellationToken.ThrowIfCancellationRequested();
        if (process.ExitCode != 0 || !File.Exists(framePath))
        {
          throw new InvalidOperationException(ManagerLanguage.Text("场景渲染器未生成预览画面。", "The scene renderer did not produce a preview frame."));
        }
        using var frame = File.OpenRead(framePath);
        return ReadFrame(frame, cancellationToken);
      }
      catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
      {
        throw new InvalidOperationException(ManagerLanguage.Text("场景预览渲染超时。", "Scene preview rendering timed out."));
      }
      finally
      {
        if (!process.HasExited)
        {
          try
          {
            process.Kill(entireProcessTree: true);
          }
          catch (InvalidOperationException) when (process.HasExited)
          {
          }
          await process.WaitForExitAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(2))
            .ConfigureAwait(false);
        }
      }
    }
    finally
    {
      await DeleteRenderDirectoryAsync(directory).ConfigureAwait(false);
    }
  }

  internal static async Task DeleteRenderDirectoryAsync(DirectoryInfo directory)
  {
    // Windows can still hold the renderer's working directory or cache open
    // briefly after process exit. Cleanup must outlive capture cancellation.
    const int attempts = 5;
    for (var attempt = 1; attempt <= attempts; attempt++)
    {
      try
      {
        directory.Delete(recursive: true);
        return;
      }
      catch (DirectoryNotFoundException)
      {
        return;
      }
      catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
      {
        if (attempt == attempts)
        {
          Trace.TraceWarning("Could not remove scene preview directory {0} (HRESULT 0x{1:X8}).", directory.Name, exception.HResult);
          return;
        }
      }

      await Task.Delay(TimeSpan.FromMilliseconds(100 * attempt)).ConfigureAwait(false);
    }
  }

  internal static Bitmap ReadFrame(Stream stream, CancellationToken cancellationToken)
  {
    // SceneViewer emits binary PPM (P6), with one line each for magic, dimensions and depth.
    if (ReadHeaderLine(stream) != "P6")
    {
      throw new InvalidDataException(ManagerLanguage.Text("场景预览帧格式无效。", "The scene preview frame format is invalid."));
    }
    var dimensions = ReadHeaderLine(stream).Split(' ', StringSplitOptions.RemoveEmptyEntries);
    if (dimensions.Length != 2 ||
        !int.TryParse(dimensions[0], NumberStyles.None, CultureInfo.InvariantCulture, out var width) ||
        !int.TryParse(dimensions[1], NumberStyles.None, CultureInfo.InvariantCulture, out var height) ||
        width is < 1 or > 1280 || height is < 1 or > 1280 || ReadHeaderLine(stream) != "255" ||
        stream.Length - stream.Position != (long)width * height * 3)
    {
      throw new InvalidDataException(ManagerLanguage.Text("场景预览帧尺寸或数据无效。", "The scene preview frame dimensions or data are invalid."));
    }

    var bitmap = new Bitmap(width, height, PixelFormat.Format24bppRgb);
    try
    {
      var data = bitmap.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.WriteOnly, bitmap.PixelFormat);
      try
      {
        var row = new byte[width * 3];
        for (var y = 0; y < height; y++)
        {
          cancellationToken.ThrowIfCancellationRequested();
          stream.ReadExactly(row);
          for (var x = 0; x < row.Length; x += 3)
          {
            (row[x], row[x + 2]) = (row[x + 2], row[x]);
          }
          Marshal.Copy(row, 0, data.Scan0 + y * data.Stride, row.Length);
        }
      }
      finally
      {
        bitmap.UnlockBits(data);
      }
      return bitmap;
    }
    catch
    {
      bitmap.Dispose();
      throw;
    }
  }

  private static string ReadHeaderLine(Stream stream)
  {
    Span<byte> line = stackalloc byte[32];
    for (var index = 0; index < line.Length; index++)
    {
      var value = stream.ReadByte();
      if (value == '\n')
      {
        return Encoding.ASCII.GetString(line[..index]).TrimEnd('\r');
      }
      if (value < 0)
      {
        break;
      }
      line[index] = (byte)value;
    }
    throw new InvalidDataException(ManagerLanguage.Text("场景预览帧标头无效。", "The scene preview frame header is invalid."));
  }
}
