namespace CodexDreamSkin.Manager;

internal sealed record WallpaperLibraryResult(IReadOnlyList<WallpaperItem> Items, int TotalCount);

internal readonly record struct WallpaperCardPlan(
  IReadOnlyList<string> RemovedPaths,
  IReadOnlyList<WallpaperItem> AddedItems,
  IReadOnlyList<string> RetainedPaths);

internal static class WallpaperLibraryQuery
{
  internal const int MaxVisibleCards = 500;
  internal const int CardBatchSize = 24;

  internal static WallpaperLibraryResult BuildResults(
    IReadOnlyList<WallpaperItem> libraryItems,
    IReadOnlyList<WallpaperItem> importedItems,
    string? search,
    CancellationToken token = default,
    int limit = MaxVisibleCards)
  {
    token.ThrowIfCancellationRequested();
    var normalizedSearch = WallpaperCatalog.NormalizeSearch(search);
    // Keep the local path authoritative even if only the Workshop alias
    // matches. Filter before sorting so a narrow search sorts only its hits.
    IEnumerable<WallpaperItem> ordered = libraryItems;
    if (importedItems.Count > 0)
    {
      ordered = libraryItems.Concat(importedItems)
        .DistinctBy(item => item.Path, StringComparer.OrdinalIgnoreCase)
        .Where(item =>
        {
          token.ThrowIfCancellationRequested();
          return WallpaperCatalog.MatchesSearch(item, normalizedSearch);
        })
        .OrderByDescending(item => item.LastWriteTime)
        .ThenBy(item => item.Name, StringComparer.CurrentCultureIgnoreCase);
    }
    var visible = new List<WallpaperItem>(Math.Min(limit, MaxVisibleCards));
    var count = 0;
    foreach (var item in ordered)
    {
      token.ThrowIfCancellationRequested();
      if (importedItems.Count == 0 && !WallpaperCatalog.MatchesSearch(item, normalizedSearch)) continue;
      count++;
      if (visible.Count < limit) visible.Add(item);
    }
    return new WallpaperLibraryResult(visible, count);
  }

  internal static WallpaperCardPlan PlanCards(
    IReadOnlyDictionary<string, WallpaperItem> existing,
    IReadOnlyList<WallpaperItem> desired)
  {
    var desiredByPath = new Dictionary<string, WallpaperItem>(StringComparer.OrdinalIgnoreCase);
    foreach (var item in desired)
    {
      desiredByPath.TryAdd(item.Path, item);
    }

    var removed = new List<string>();
    foreach (var pair in existing)
    {
      if (!desiredByPath.TryGetValue(pair.Key, out var next) || !Equals(pair.Value, next))
      {
        removed.Add(pair.Key);
      }
    }

    var added = new List<WallpaperItem>();
    var retained = new List<string>();
    foreach (var item in desired)
    {
      if (existing.TryGetValue(item.Path, out var current) && Equals(current, item))
      {
        retained.Add(item.Path);
      }
      else
      {
        added.Add(item);
      }
    }
    return new WallpaperCardPlan(removed, added, retained);
  }
}
