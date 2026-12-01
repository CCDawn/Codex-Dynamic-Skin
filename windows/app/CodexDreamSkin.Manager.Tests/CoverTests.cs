using System.Drawing;
using System.Drawing.Imaging;
using System.Text;
using System.Text.Json;
using CodexDreamSkin.Manager;

internal static class CoverTests
{
  public static void Run(Action<string, string> createJunction)
  {
    var temporaryDirectory = Directory.CreateTempSubdirectory("DreamSkin-cover-").FullName;
    try
    {
      CheckVideoCoverFallback(temporaryDirectory, createJunction);
      Console.WriteLine("Workshop video cover checks passed.");
    }
    finally
    {
      Directory.Delete(temporaryDirectory, recursive: true);
    }
  }

  private static void CheckVideoCoverFallback(string temporaryDirectory, Action<string, string> createJunction)
  {
    var workshopRoot = Path.Combine(temporaryDirectory, "steamapps", "workshop", "content", "431960");
    const string workshopId = "123456789";
    var projectDirectory = Path.Combine(workshopRoot, workshopId);
    Directory.CreateDirectory(Path.Combine(projectDirectory, "media"));
    Directory.CreateDirectory(Path.Combine(projectDirectory, "covers"));
    var videoPath = Path.Combine(projectDirectory, "media", "broken.mp4");
    var declaredPath = Path.Combine(projectDirectory, "covers", "custom.PNG");
    var conventionalPath = Path.Combine(projectDirectory, "preview.gif");
    var metadataPath = Path.Combine(projectDirectory, "project.json");
    var outsidePath = Path.Combine(workshopRoot, "outside.png");
    File.WriteAllText(videoPath, "The fixture intentionally has no playable video frame.");
    WriteCover(declaredPath, ImageFormat.Png);
    WriteCover(outsidePath, ImageFormat.Png);

    var imports = new List<WallpaperEngineReference>
    {
      new()
      {
        WorkshopRoot = workshopRoot,
        WorkshopId = workshopId,
        RelativePath = Path.GetRelativePath(projectDirectory, videoPath),
        Name = "Nested workshop video",
      },
    };
    var item = WallpaperEngineReferenceCatalog.ResolveAndPrune(imports, search: null, out var changed).Single();
    Check(!changed, "A nested video should resolve as an existing Workshop reference.");
    File.WriteAllText(metadataPath, JsonSerializer.Serialize(new { preview = "covers/custom.PNG" }), new UTF8Encoding(true));
    CheckPaths(item, declaredPath);
    using (var thumbnail = ShellThumbnail.GetCardThumbnail(item, 40, 40))
    {
      Check(thumbnail is not null, "A missing Shell video frame should fall back to the authored cover.");
    }

    WriteCover(conventionalPath, ImageFormat.Gif);
    CheckPaths(item, declaredPath, conventionalPath);
    File.WriteAllText(declaredPath, "Invalid PNG data.");
    using (var thumbnail = ShellThumbnail.GetCardThumbnail(item, 40, 40))
    {
      Check(thumbnail is not null, "An undecodable authored cover should fall back to the conventional GIF.");
    }

    foreach (var unsafePreview in new[] { "../outside.png", "covers/../../outside.png", outsidePath, "preview.gif:stream.png" })
    {
      File.WriteAllText(metadataPath, JsonSerializer.Serialize(new { preview = unsafePreview }));
      CheckPaths(item, conventionalPath);
    }
    File.WriteAllText(metadataPath, "{\"preview\":\"\\uD800\"}");
    CheckPaths(item, conventionalPath);
    File.WriteAllText(metadataPath, "{\"preview\":\"covers/custom.PNG\"}" + new string(' ', 256 * 1024));
    CheckPaths(item, conventionalPath);

    File.WriteAllText(metadataPath, JsonSerializer.Serialize(new { preview = "covers/custom.PNG" }));
    using (var oversized = File.Create(declaredPath))
    {
      oversized.SetLength(10 * 1024 * 1024 + 1);
    }
    CheckPaths(item, conventionalPath);

    var directoryLink = Path.Combine(projectDirectory, "linked");
    createJunction(directoryLink, workshopRoot);
    try
    {
      File.WriteAllText(metadataPath, JsonSerializer.Serialize(new { preview = "linked/outside.png" }));
      CheckPaths(item, conventionalPath);
    }
    finally
    {
      Directory.Delete(directoryLink);
    }

    File.Delete(metadataPath);
    var libraryItem = item with { Source = WallpaperSource.Library, WallpaperEngineReference = null };
    CheckPaths(libraryItem);
    using var libraryThumbnail = ShellThumbnail.GetCardThumbnail(libraryItem, 40, 40);
    Check(libraryThumbnail is null, "Ordinary videos should retain their Shell-only behavior.");
    var sceneItem = item with { Path = Path.Combine(projectDirectory, "scene.pkg"), Kind = WallpaperKind.Scene };
    CheckPaths(sceneItem);
    Check(WallpaperEngineReferenceCatalog.GetPreviewPath(sceneItem) == conventionalPath, "Scene preview should use its existing lookup.");
    var imageItem = libraryItem with { Path = conventionalPath, Kind = WallpaperKind.Image };
    using var imageThumbnail = ShellThumbnail.GetCardThumbnail(imageItem, 40, 40);
    Check(imageThumbnail is not null, "Ordinary images should retain their existing thumbnail behavior.");
    File.Delete(conventionalPath);
    using var missingCoverThumbnail = ShellThumbnail.GetCardThumbnail(item, 40, 40);
    Check(missingCoverThumbnail is null, "A Workshop video without a usable cover stays empty.");
  }

  private static void WriteCover(string path, ImageFormat format)
  {
    using var image = new Bitmap(16, 16);
    using var graphics = Graphics.FromImage(image);
    graphics.Clear(Color.Purple);
    image.Save(path, format);
  }

  private static void CheckPaths(WallpaperItem item, params string[] paths) =>
    Check(WallpaperEngineReferenceCatalog.GetVideoCoverPaths(item).SequenceEqual(paths), "Unexpected Workshop cover candidates.");

  private static void Check(bool condition, string message)
  {
    if (!condition)
    {
      throw new InvalidOperationException(message);
    }
  }
}
