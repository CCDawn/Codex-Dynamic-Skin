namespace CodexDreamSkin.Manager;

// The form owns this index. A superseded search cancels its wait while the next
// search can reuse the same filesystem scan.
internal sealed class WallpaperEngineImportIndex(Func<DateTimeOffset>? utcNow = null)
{
  private readonly Func<DateTimeOffset> _utcNow = utcNow ?? (() => DateTimeOffset.UtcNow);
  private Task<Snapshot>? _scan;

  internal sealed record Snapshot(
    IReadOnlyList<WallpaperItem> Items,
    IReadOnlyList<WallpaperEngineReference>? PrunedImports,
    DateTimeOffset ScannedAt);

  internal Task<Snapshot> LoadAsync(
    IReadOnlyList<WallpaperEngineReference> imports,
    bool refresh,
    CancellationToken lifetimeToken)
  {
    lifetimeToken.ThrowIfCancellationRequested();
    if (!refresh && _scan is { } current &&
        (!current.IsCompleted || current.IsCompletedSuccessfully &&
          _utcNow() - current.Result.ScannedAt < WallpaperCatalog.DefaultIndexLifetime))
    {
      return current;
    }

    var snapshot = new List<WallpaperEngineReference>(imports);
    _scan = Task.Run(() =>
    {
      var items = WallpaperEngineReferenceCatalog.ResolveAndPrune(snapshot, search: null, out var changed, lifetimeToken);
      return new Snapshot(items, changed ? snapshot : null, _utcNow());
    }, lifetimeToken);
    return _scan;
  }
}
