using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using DrawingPixelFormat = System.Drawing.Imaging.PixelFormat;

namespace CodexDreamSkin.Manager;

internal static class ScenePreviewStream
{
  public static async Task<Bitmap?> TryCaptureAsync(Uri uri, CancellationToken cancellationToken)
  {
    // MediaPlayer and its drawing belong to the manager's UI thread.
    var player = new MediaPlayer { Volume = 0 };
    var failed = false;
    player.MediaFailed += (_, _) => failed = true;
    try
    {
      player.Open(uri);
      player.Play();
      var timer = Stopwatch.StartNew();
      while (!failed && timer.Elapsed < TimeSpan.FromSeconds(5))
      {
        cancellationToken.ThrowIfCancellationRequested();
        var width = player.NaturalVideoWidth;
        var height = player.NaturalVideoHeight;
        if (width is > 0 and <= 1280 && height is > 0 and <= 1280 &&
            player.Position >= TimeSpan.FromMilliseconds(200) && DrawFrame(player, width, height) is { } frame)
        {
          return frame;
        }
        await Task.Delay(50, cancellationToken);
      }
      return null;
    }
    catch (Exception exception) when (exception is InvalidOperationException or COMException)
    {
      return null;
    }
    finally
    {
      player.Close();
    }
  }

  private static Bitmap? DrawFrame(MediaPlayer player, int width, int height)
  {
    var visual = new DrawingVisual();
    using (var context = visual.RenderOpen())
    {
      context.DrawVideo(player, new Rect(0, 0, width, height));
    }
    var frame = new RenderTargetBitmap(width, height, 96, 96, PixelFormats.Pbgra32);
    frame.Render(visual);
    var center = new byte[4];
    frame.CopyPixels(new Int32Rect(width / 2, height / 2, 1, 1), center, 4, 0);
    if (center[3] == 0)
    {
      // The decoder has not delivered a video surface to the compositor yet.
      return null;
    }
    var bitmap = new Bitmap(width, height, DrawingPixelFormat.Format32bppPArgb);
    try
    {
      var data = bitmap.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.WriteOnly, bitmap.PixelFormat);
      try
      {
        frame.CopyPixels(Int32Rect.Empty, data.Scan0, data.Stride * height, data.Stride);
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
}
