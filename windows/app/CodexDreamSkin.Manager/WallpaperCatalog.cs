namespace CodexDreamSkin.Manager;

internal sealed class WallpaperCatalog
{
  internal static readonly TimeSpan DefaultIndexLifetime = TimeSpan.FromSeconds(30);
  internal const int DefaultResultLimit = WallpaperLibraryQuery.MaxVisibleCards;

  private static readonly HashSet<string> ImageExtensions =
    new(StringComparer.OrdinalIgnoreCase) { ".png", ".jpg", ".jpeg", ".webp" };
  private static readonly HashSet<string> VideoExtensions =
    new(StringComparer.OrdinalIgnoreCase) { ".mp4", ".webm" };

  private readonly object _cacheGate = new();
  private readonly TimeSpan _indexLifetime;
  private readonly Func<DateTimeOffset> _utcNow;
  private readonly Func<string, CancellationToken, IReadOnlyList<WallpaperItem>> _scan;
  private CacheEntry? _cache;
  private long _indexVersion;

  public WallpaperCatalog()
    : this(DefaultIndexLifetime, () => DateTimeOffset.UtcNow, ScanDirectory)
  {
  }

  internal WallpaperCatalog(
    TimeSpan indexLifetime,
    Func<DateTimeOffset>? utcNow = null,
    Func<string, CancellationToken, IReadOnlyList<WallpaperItem>>? scanner = null)
  {
    if (indexLifetime < TimeSpan.Zero)
    {
      throw new ArgumentOutOfRangeException(nameof(indexLifetime));
    }
    _indexLifetime = indexLifetime;
    _utcNow = utcNow ?? (() => DateTimeOffset.UtcNow);
    _scan = scanner ?? ScanDirectory;
  }

  public static bool IsSupported(string path)
  {
    var extension = Path.GetExtension(path);
    return ImageExtensions.Contains(extension) || VideoExtensions.Contains(extension);
  }

  public static WallpaperKind GetKind(string path) =>
    VideoExtensions.Contains(Path.GetExtension(path)) ? WallpaperKind.Video : WallpaperKind.Image;

  public void InvalidateIndex()
  {
    lock (_cacheGate)
    {
      _indexVersion++;
      _cache = null;
    }
  }

  public async Task<IReadOnlyList<WallpaperItem>> LoadAsync(
    string libraryPath,
    string? search,
    CancellationToken cancellationToken = default)
  {
    var page = await SearchAsync(
      libraryPath,
      search,
      DefaultResultLimit,
      forceRefresh: false,
      cancellationToken: cancellationToken).ConfigureAwait(false);
    return page.Items;
  }

  public async Task<WallpaperLibraryResult> SearchAsync(
    string libraryPath,
    string? search,
    int limit = DefaultResultLimit,
    bool forceRefresh = false,
    CancellationToken cancellationToken = default)
  {
    if (limit < 0)
    {
      throw new ArgumentOutOfRangeException(nameof(limit));
    }

    var items = await LoadIndexAsync(libraryPath, forceRefresh, cancellationToken).ConfigureAwait(false);
    return WallpaperLibraryQuery.BuildResults(items, Array.Empty<WallpaperItem>(), search, cancellationToken, limit);
  }

  public async Task<IReadOnlyList<WallpaperItem>> LoadIndexAsync(
    string libraryPath,
    bool forceRefresh = false,
    CancellationToken cancellationToken = default)
  {
    cancellationToken.ThrowIfCancellationRequested();
    var normalizedPath = NormalizeLibraryPath(libraryPath);
    long version;
    lock (_cacheGate)
    {
      var now = _utcNow();
      if (!forceRefresh &&
          _cache is { } cached &&
          string.Equals(cached.LibraryPath, normalizedPath, StringComparison.OrdinalIgnoreCase) &&
          now - cached.ScannedAt < _indexLifetime)
      {
        cancellationToken.ThrowIfCancellationRequested();
        return cached.Items;
      }
      version = ++_indexVersion;
    }

    var items = await Task.Run(() =>
    {
      cancellationToken.ThrowIfCancellationRequested();
      var discovered = _scan(normalizedPath, cancellationToken);
      cancellationToken.ThrowIfCancellationRequested();
      return (IReadOnlyList<WallpaperItem>)discovered
        .DistinctBy(item => item.Path, StringComparer.OrdinalIgnoreCase)
        .OrderByDescending(item => item.LastWriteTime)
        .ThenBy(item => item.Name, StringComparer.CurrentCultureIgnoreCase)
        .ToArray();
    }, cancellationToken).ConfigureAwait(false);

    lock (_cacheGate)
    {
      cancellationToken.ThrowIfCancellationRequested();
      if (_indexVersion == version)
      {
        _cache = new CacheEntry(normalizedPath, _utcNow(), items);
      }
    }
    return items;
  }

  internal static string? NormalizeSearch(string? search) =>
    string.IsNullOrWhiteSpace(search) ? null : search.Trim();

  internal static bool MatchesSearch(WallpaperItem item, string? normalizedSearch) =>
    normalizedSearch is null ||
    item.Name.Contains(normalizedSearch, StringComparison.CurrentCultureIgnoreCase) ||
    item.Path.Contains(normalizedSearch, StringComparison.CurrentCultureIgnoreCase);

  private static IReadOnlyList<WallpaperItem> ScanDirectory(
    string libraryPath,
    CancellationToken cancellationToken)
  {
    if (string.IsNullOrEmpty(libraryPath) || !Directory.Exists(libraryPath))
    {
      return Array.Empty<WallpaperItem>();
    }

    var options = new EnumerationOptions
    {
      RecurseSubdirectories = true,
      IgnoreInaccessible = true,
      ReturnSpecialDirectories = false,
      AttributesToSkip = FileAttributes.ReparsePoint | FileAttributes.System,
    };
    var items = new List<WallpaperItem>();
    foreach (var path in Directory.EnumerateFiles(libraryPath, "*", options))
    {
      cancellationToken.ThrowIfCancellationRequested();
      if (!IsSupported(path))
      {
        continue;
      }

      try
      {
        var info = new FileInfo(path);
        var name = Path.GetFileNameWithoutExtension(path);
        items.Add(new WallpaperItem(
          info.FullName,
          name,
          info.Extension.ToUpperInvariant(),
          GetKind(info.FullName),
          info.Length,
          info.LastWriteTime));
      }
      catch (IOException)
      {
        // A single file changing during discovery must not hide the rest of the library.
      }
      catch (UnauthorizedAccessException)
      {
        // An inaccessible file must not hide the rest of the library.
      }
    }
    return items;
  }

  private static string NormalizeLibraryPath(string libraryPath)
  {
    if (string.IsNullOrWhiteSpace(libraryPath))
    {
      return string.Empty;
    }
    try
    {
      return Path.TrimEndingDirectorySeparator(Path.GetFullPath(libraryPath));
    }
    catch (Exception exception) when (exception is ArgumentException or NotSupportedException or IOException)
    {
      return libraryPath;
    }
  }

  private sealed record CacheEntry(
    string LibraryPath,
    DateTimeOffset ScannedAt,
    IReadOnlyList<WallpaperItem> Items);
}
