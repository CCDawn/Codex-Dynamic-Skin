using System.Text.Json;

namespace CodexDreamSkin.Manager;

internal static class WallpaperEngineReferenceCatalog
{
  private static readonly string WorkshopContentSuffix = Path.DirectorySeparatorChar + Path.Combine(
    "steamapps", "workshop", "content", "431960");
  private static readonly char[] PathSeparators = [Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar];
  private static readonly char[] InvalidFileNameCharacters = Path.GetInvalidFileNameChars();

  private enum Resolution
  {
    Invalid,
    Unavailable,
    Available,
  }

  public static int AddImports(
    IList<WallpaperEngineReference> imports,
    IEnumerable<WallpaperEngineItem> items)
  {
    var added = 0;
    foreach (var item in items)
    {
      if (imports.Any(import => SameReference(import, item)))
      {
        continue;
      }
      imports.Add(new WallpaperEngineReference
      {
        WorkshopId = item.WorkshopId,
        WorkshopRoot = item.WorkshopRoot,
        RelativePath = item.RelativePath,
        Name = item.Name,
      });
      added++;
    }
    return added;
  }

  public static IReadOnlyList<WallpaperItem> ResolveAndPrune(
    IList<WallpaperEngineReference> imports,
    string? search,
    out bool changed,
    CancellationToken cancellationToken = default)
  {
    changed = false;
    var normalizedSearch = search?.Trim();
    var resolved = new List<WallpaperItem>();
    for (var index = imports.Count - 1; index >= 0; index--)
    {
      cancellationToken.ThrowIfCancellationRequested();
      if (Resolve(imports[index], out var item) == Resolution.Invalid)
      {
        imports.RemoveAt(index);
        changed = true;
        continue;
      }
      if (item is not null && (string.IsNullOrWhiteSpace(normalizedSearch) ||
          item.Name.Contains(normalizedSearch, StringComparison.CurrentCultureIgnoreCase) ||
          item.Path.Contains(normalizedSearch, StringComparison.CurrentCultureIgnoreCase)))
      {
        resolved.Add(item);
      }
    }
    return resolved
      .OrderByDescending(item => item.LastWriteTime)
      .ThenBy(item => item.Name, StringComparer.CurrentCultureIgnoreCase)
      .ToArray();
  }

  public static string GetPreviewPath(WallpaperItem item)
  {
    if (item.Kind != WallpaperKind.Scene)
    {
      return item.Path;
    }
    try
    {
      var directory = Path.GetDirectoryName(item.Path);
      if (directory is null)
      {
        return item.Path;
      }
      var supported = new HashSet<string>(
        new[] { ".jpg", ".jpeg", ".png", ".webp", ".gif" },
        StringComparer.OrdinalIgnoreCase);
      var preview = Directory.EnumerateFiles(directory, "preview.*", SearchOption.TopDirectoryOnly)
        .FirstOrDefault(path => supported.Contains(Path.GetExtension(path)));
      return preview ?? item.Path;
    }
    catch (IOException)
    {
      return item.Path;
    }
    catch (UnauthorizedAccessException)
    {
      return item.Path;
    }
  }

  private const int MaxProjectBytes = 256 * 1024;
  private const int MaxCoverBytes = 10 * 1024 * 1024;
  private static readonly string[] CoverExtensions = { ".jpg", ".jpeg", ".png", ".webp", ".gif" };

  public static IReadOnlyList<string> GetVideoCoverPaths(WallpaperItem item)
  {
    if (item.Kind != WallpaperKind.Video || item.Source != WallpaperSource.WallpaperEngine ||
        item.WallpaperEngineReference is not { } reference)
    {
      return Array.Empty<string>();
    }

    string projectDirectory;
    try
    {
      if (!TryGetWorkshopDirectory(reference, out projectDirectory) ||
          !IsInside(projectDirectory, Path.GetFullPath(item.Path)) ||
          !HasRegularPathComponents(Path.GetPathRoot(projectDirectory)!, projectDirectory, file: false))
      {
        return Array.Empty<string>();
      }
    }
    catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
    {
      return Array.Empty<string>();
    }

    var covers = new List<string>();
    var declared = ReadDeclaredPreview(projectDirectory);
    if (declared is not null && CoverExtensions.Contains(Path.GetExtension(declared), StringComparer.OrdinalIgnoreCase) &&
        TryGetPreviewFile(projectDirectory, declared, MaxCoverBytes) is { } declaredPath)
    {
      covers.Add(declaredPath);
    }
    foreach (var extension in CoverExtensions)
    {
      if (TryGetPreviewFile(projectDirectory, "preview" + extension, MaxCoverBytes) is { } path &&
          !covers.Contains(path, StringComparer.OrdinalIgnoreCase))
      {
        covers.Add(path);
      }
    }
    return covers;
  }

  private static string? ReadDeclaredPreview(string projectDirectory)
  {
    var projectPath = TryGetPreviewFile(projectDirectory, "project.json", MaxProjectBytes);
    if (projectPath is null)
    {
      return null;
    }
    try
    {
      using var stream = File.OpenRead(projectPath);
      var length = stream.Length;
      if (length is <= 0 or > MaxProjectBytes)
      {
        return null;
      }
      var bytes = new byte[length];
      stream.ReadExactly(bytes);
      if (stream.ReadByte() != -1)
      {
        return null;
      }
      var offset = bytes.AsSpan().StartsWith("\uFEFF"u8) ? 3 : 0;
      using var document = JsonDocument.Parse(bytes.AsMemory(offset));
      return document.RootElement.ValueKind == JsonValueKind.Object &&
        document.RootElement.TryGetProperty("preview", out var preview) &&
        preview.ValueKind == JsonValueKind.String ? preview.GetString() : null;
    }
    catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException)
    {
      return null;
    }
  }

  private static string? TryGetPreviewFile(string directory, string relativePath, int maxBytes)
  {
    if (relativePath.Length is 0 or > 1024 || Path.IsPathRooted(relativePath) ||
        relativePath.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar).Any(part =>
          part.Length == 0 || part.EndsWith('.') || part.EndsWith(' ') ||
          part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0))
    {
      return null;
    }
    try
    {
      var path = Path.GetFullPath(Path.Combine(directory, relativePath));
      if (!IsInside(directory, path) || !HasRegularPathComponents(directory, path, file: true))
      {
        return null;
      }
      var length = new FileInfo(path).Length;
      return length > 0 && length <= maxBytes ? path : null;
    }
    catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
    {
      return null;
    }
  }

  private static bool HasRegularPathComponents(string root, string path, bool file)
  {
    var components = Path.GetRelativePath(root, path).Split(Path.DirectorySeparatorChar);
    for (var index = 0; index < components.Length; index++)
    {
      root = Path.Combine(root, components[index]);
      var attributes = File.GetAttributes(root);
      var expectedDirectory = index < components.Length - 1 || !file;
      if ((attributes & FileAttributes.ReparsePoint) != 0 ||
          attributes.HasFlag(FileAttributes.Directory) != expectedDirectory)
      {
        return false;
      }
    }
    return true;
  }

  private static bool SameReference(WallpaperEngineReference? import, WallpaperEngineItem item) =>
    import is not null &&
    string.Equals(import.WorkshopId, item.WorkshopId, StringComparison.Ordinal) &&
    string.Equals(import.WorkshopRoot, item.WorkshopRoot, StringComparison.OrdinalIgnoreCase) &&
    string.Equals(import.RelativePath, item.RelativePath, StringComparison.OrdinalIgnoreCase);

  private static Resolution Resolve(
    WallpaperEngineReference? import,
    out WallpaperItem? item)
  {
    item = null;
    try
    {
      if (import is null || !TryGetWorkshopDirectory(import, out var workshopDirectory))
      {
        return Resolution.Invalid;
      }

      var mediaPath = Path.GetFullPath(Path.Combine(workshopDirectory, import.RelativePath));
      var isScene = Path.GetFileName(mediaPath).Equals("scene.pkg", StringComparison.OrdinalIgnoreCase);
      if (!IsInside(workshopDirectory, mediaPath) ||
          (!isScene && WallpaperCatalog.GetKind(mediaPath) != WallpaperKind.Video) ||
          !HasRegularPathComponents(Path.GetPathRoot(workshopDirectory)!, mediaPath, file: true))
      {
        return Resolution.Invalid;
      }

      var name = IsSafeName(import.Name)
        ? import.Name.Trim()
        : Path.GetFileNameWithoutExtension(mediaPath);
      var info = new FileInfo(mediaPath);
      item = new WallpaperItem(
        info.FullName,
        name,
        info.Extension.ToUpperInvariant(),
        isScene ? WallpaperKind.Scene : WallpaperKind.Video,
        info.Length,
        info.LastWriteTime,
        WallpaperSource.WallpaperEngine,
        import);
      return Resolution.Available;
    }
    catch (ArgumentException)
    {
      return Resolution.Invalid;
    }
    catch (NotSupportedException)
    {
      return Resolution.Invalid;
    }
    catch (IOException)
    {
      // A removed drive, an incomplete download, or a transient read failure can recover.
      return Resolution.Unavailable;
    }
    catch (UnauthorizedAccessException)
    {
      return Resolution.Unavailable;
    }
  }

  private static bool TryGetWorkshopDirectory(WallpaperEngineReference reference, out string projectDirectory)
  {
    projectDirectory = string.Empty;
    if (string.IsNullOrWhiteSpace(reference.WorkshopRoot) ||
        string.IsNullOrEmpty(reference.WorkshopId) || reference.WorkshopId.Length > 20 ||
        !reference.WorkshopId.All(char.IsAsciiDigit) ||
        string.IsNullOrWhiteSpace(reference.RelativePath) ||
        !Path.IsPathFullyQualified(reference.WorkshopRoot) || Path.IsPathRooted(reference.RelativePath) ||
        !HasValidPathComponents(reference.RelativePath))
    {
      return false;
    }

    var workshopRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(reference.WorkshopRoot));
    var volumeRoot = Path.GetPathRoot(workshopRoot)!;
    if (!workshopRoot.EndsWith(WorkshopContentSuffix, StringComparison.OrdinalIgnoreCase) ||
        !HasValidPathComponents(workshopRoot[volumeRoot.Length..]))
    {
      return false;
    }

    projectDirectory = Path.Combine(workshopRoot, reference.WorkshopId);
    return IsInside(workshopRoot, projectDirectory);
  }

  private static bool HasValidPathComponents(string path) =>
    path.Split(PathSeparators, StringSplitOptions.RemoveEmptyEntries)
      .All(component => component is not ("." or "..") && component.IndexOfAny(InvalidFileNameCharacters) < 0);

  private static bool IsSafeName(string? value) => !string.IsNullOrWhiteSpace(value) &&
    value.Trim().Length <= 120 && !value.Any(char.IsControl);

  private static bool IsInside(string root, string candidate)
  {
    var relative = Path.GetRelativePath(root, candidate);
    return !string.IsNullOrWhiteSpace(relative) && relative != "." && !Path.IsPathRooted(relative) &&
      !relative.Equals("..", StringComparison.Ordinal) &&
      !relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal);
  }
}
