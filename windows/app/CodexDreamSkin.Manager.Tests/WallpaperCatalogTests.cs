using CodexDreamSkin.Manager;

internal static class WallpaperCatalogTests
{
  public static void Run()
  {
    VerifyIndexCacheAndPagination();
    VerifyCacheExpirationInvalidationAndForcedRefresh();
    VerifyCanceledAndInvalidatedScansAreNotCached();
    VerifyCombinedResultsAndCardReuse();
    VerifyFilesystemIndex();
    VerifyWorkshopImportIndex();
    Console.WriteLine("Wallpaper catalog checks passed.");
  }

  private static void VerifyIndexCacheAndPagination()
  {
    var root = Path.Combine(Path.GetTempPath(), "dreamskin-catalog-cache");
    var source = new[]
    {
      Item(Path.Combine(root, "rose.png"), "Rose", new DateTime(2026, 1, 1)),
      Item(Path.Combine(root, "forest.mp4"), "Forest", new DateTime(2026, 1, 3)),
      Item(Path.Combine(root, "mountain.webp"), "Mountain", new DateTime(2026, 1, 2)),
    };
    var scans = 0;
    var catalog = new WallpaperCatalog(
      TimeSpan.FromMinutes(5),
      () => new DateTimeOffset(2026, 1, 10, 0, 0, 0, TimeSpan.Zero),
      (_, _) =>
      {
        Interlocked.Increment(ref scans);
        return source;
      });

    var all = catalog.SearchAsync(root, null).GetAwaiter().GetResult();
    Check(all.TotalCount == 3 && all.Items.Count == 3 && all.Items[0].Name == "Forest" &&
      all.Items[2].Name == "Rose", "catalog sorts indexed wallpapers by newest first");
    var filtered = catalog.SearchAsync(root, "rose").GetAwaiter().GetResult();
    Check(scans == 1 && filtered.TotalCount == 1 && filtered.Items.Single().Name == "Rose",
      "search filters the cached index without rescanning the library");
    var page = catalog.SearchAsync(root, null, limit: 2).GetAwaiter().GetResult();
    Check(scans == 1 && page.TotalCount == 3 && page.Items.Count == 2,
      "limited pages keep the full matching total");
    var zero = catalog.SearchAsync(root, null, limit: 0).GetAwaiter().GetResult();
    Check(zero.TotalCount == 3 && zero.Items.Count == 0, "zero-sized pages preserve the total");
    var legacy = catalog.LoadAsync(root, "mount").GetAwaiter().GetResult();
    Check(scans == 1 && legacy.Single().Name == "Mountain",
      "the existing LoadAsync view reuses the cached index");
    using var canceled = new CancellationTokenSource();
    canceled.Cancel();
    var hitCanceled = false;
    try
    {
      _ = catalog.LoadIndexAsync(root, cancellationToken: canceled.Token).GetAwaiter().GetResult();
    }
    catch (OperationCanceledException)
    {
      hitCanceled = true;
    }
    Check(hitCanceled && scans == 1,
      "cached indexes still honor cancellation requested before the load");
  }

  private static void VerifyCacheExpirationInvalidationAndForcedRefresh()
  {
    var root = Path.Combine(Path.GetTempPath(), "dreamskin-catalog-refresh");
    var source = new[] { Item(Path.Combine(root, "selected.png"), "Selected", new DateTime(2026, 2, 1)) };
    var now = new DateTimeOffset(2026, 2, 10, 0, 0, 0, TimeSpan.Zero);
    var scans = 0;
    var catalog = new WallpaperCatalog(
      TimeSpan.FromSeconds(30),
      () => now,
      (_, _) =>
      {
        Interlocked.Increment(ref scans);
        return source;
      });

    var first = catalog.LoadIndexAsync(root).GetAwaiter().GetResult();
    Check(scans == 1 && first.Count == 1, "the first library load builds an index");
    now = now.AddSeconds(29);
    _ = catalog.LoadIndexAsync(root).GetAwaiter().GetResult();
    Check(scans == 1, "a fresh cached index serves repeated loads");
    now = now.AddSeconds(2);
    _ = catalog.LoadIndexAsync(root).GetAwaiter().GetResult();
    Check(scans == 2, "an expired index is rescanned");
    catalog.InvalidateIndex();
    _ = catalog.LoadIndexAsync(root).GetAwaiter().GetResult();
    Check(scans == 3, "explicit invalidation forces a fresh scan");
    _ = catalog.LoadIndexAsync(root, forceRefresh: true).GetAwaiter().GetResult();
    Check(scans == 4, "a forced reload bypasses a fresh cache");
  }

  private static void VerifyCanceledAndInvalidatedScansAreNotCached()
  {
    var root = Path.Combine(Path.GetTempPath(), "dreamskin-catalog-concurrency");
    var source = new[]
    {
      Item(Path.Combine(root, "one.png"), "One", new DateTime(2026, 3, 1)),
      Item(Path.Combine(root, "two.mp4"), "Two", new DateTime(2026, 3, 2)),
      Item(Path.Combine(root, "three.webp"), "Three", new DateTime(2026, 3, 3)),
    };

    var scans = 0;
    using (var started = new ManualResetEventSlim(false))
    using (var release = new ManualResetEventSlim(false))
    {
      var catalog = new WallpaperCatalog(
        TimeSpan.FromMinutes(5),
        scanner: (_, token) =>
        {
          var call = Interlocked.Increment(ref scans);
          if (call == 1)
          {
            started.Set();
            release.Wait(TimeSpan.FromSeconds(5));
            token.ThrowIfCancellationRequested();
          }
          return source;
        });
      using var cancellation = new CancellationTokenSource();
      var pending = catalog.LoadIndexAsync(root, forceRefresh: true, cancellation.Token);
      Check(started.Wait(TimeSpan.FromSeconds(5)), "canceled scan fixture started");
      cancellation.Cancel();
      release.Set();
      var canceled = false;
      try
      {
        pending.GetAwaiter().GetResult();
      }
      catch (OperationCanceledException)
      {
        canceled = true;
      }
      Check(canceled, "canceling an index load propagates cancellation");
      var loaded = catalog.LoadIndexAsync(root).GetAwaiter().GetResult();
      Check(scans == 2 && loaded.Count == source.Length,
        "a canceled scan does not poison the index cache");
    }

    scans = 0;
    using (var started = new ManualResetEventSlim(false))
    using (var release = new ManualResetEventSlim(false))
    {
      var catalog = new WallpaperCatalog(
        TimeSpan.FromMinutes(5),
        scanner: (_, _) =>
        {
          var call = Interlocked.Increment(ref scans);
          if (call == 1)
          {
            started.Set();
            release.Wait(TimeSpan.FromSeconds(5));
            return new[] { source[0] };
          }
          return source;
        });
      var pending = catalog.LoadIndexAsync(root, forceRefresh: true);
      Check(started.Wait(TimeSpan.FromSeconds(5)), "invalidated scan fixture started");
      catalog.InvalidateIndex();
      release.Set();
      var stale = pending.GetAwaiter().GetResult();
      Check(stale.Count == 1, "the in-flight scan completes without corruption");
      var reloaded = catalog.LoadIndexAsync(root).GetAwaiter().GetResult();
      Check(scans == 2 && reloaded.Count == source.Length,
        "invalidation during a scan prevents that scan from populating the cache");
    }
  }

  private static void VerifyCombinedResultsAndCardReuse()
  {
    var root = Path.Combine(Path.GetTempPath(), "dreamskin-library-combined");
    var start = new DateTime(2026, 4, 1);
    var library = Enumerable.Range(0, 610)
      .Select(index => Item(
        Path.Combine(root, $"wall-{index:0000}.png"),
        index == 0 ? "Needle" : $"Wall {index:0000}",
        start.AddMinutes(index)))
      .ToArray();
    var imported = new[]
    {
      Item(
        Path.Combine(root, "studio", "imported.mp4"),
        "Imported Clip",
        start.AddDays(1),
        WallpaperSource.WallpaperEngine),
      Item(
        library[0].Path,
        "Duplicate Left",
        start.AddDays(2),
        WallpaperSource.WallpaperEngine),
    };

    var all = WallpaperLibraryQuery.BuildResults(library, imported, null);
    Check(all.TotalCount == 611 && all.Items.Count == WallpaperLibraryQuery.MaxVisibleCards,
      "combined results keep the full deduplicated total beyond the 500-card cap");
    Check(all.Items[0].Name == "Imported Clip" &&
      !all.Items.Any(item => item.Name == "Duplicate Left"),
      "library and imports sort together while duplicate paths count once");
    var needle = WallpaperLibraryQuery.BuildResults(library, imported, "needle");
    Check(WallpaperLibraryQuery.BuildResults(library, imported, "Duplicate Left").TotalCount == 0,
      "a rejected duplicate cannot reappear through a search for its Workshop alias");
    Check(needle.TotalCount == 1 && needle.Items.Single().Source == WallpaperSource.Library,
      "search still finds older matches outside the unfiltered 500 newest cards");
    var byPath = WallpaperLibraryQuery.BuildResults(library, imported, "studio");
    Check(byPath.TotalCount == 1 && byPath.Items.Single().Name == "Imported Clip",
      "search still matches library and import paths");

    var a = library[100];
    var b = library[101];
    var c = library[102];
    var d = library[103];
    var existing = new Dictionary<string, WallpaperItem>(StringComparer.OrdinalIgnoreCase)
    {
      [a.Path] = a,
      [b.Path] = b,
      [c.Path] = c,
    };
    var plan = WallpaperLibraryQuery.PlanCards(existing, new[] { b, a, d });
    Check(plan.RemovedPaths.SequenceEqual(new[] { c.Path }) &&
      plan.RetainedPaths.SequenceEqual(new[] { b.Path, a.Path }) &&
      plan.AddedItems.SequenceEqual(new[] { d }),
      "filtering retains unchanged cards and selection targets instead of rebuilding them");
    var changedA = a with { Length = a.Length + 1 };
    var existingPair = new Dictionary<string, WallpaperItem>(StringComparer.OrdinalIgnoreCase)
    {
      [a.Path] = a,
      [b.Path] = b,
    };
    var changed = WallpaperLibraryQuery.PlanCards(existingPair, new[] { changedA, b });
    Check(changed.RemovedPaths.SequenceEqual(new[] { a.Path }) &&
      changed.AddedItems.SequenceEqual(new[] { changedA }) &&
      changed.RetainedPaths.SequenceEqual(new[] { b.Path }),
      "changed file metadata replaces only the affected card");
  }

  private static void VerifyFilesystemIndex()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-catalog-fs-");
    try
    {
      var nested = fixture.CreateSubdirectory("nested");
      File.WriteAllText(Path.Combine(nested.FullName, "red.png"), "fixture");
      File.WriteAllText(Path.Combine(fixture.FullName, "clip.MP4"), "fixture");
      File.WriteAllText(Path.Combine(fixture.FullName, "notes.txt"), "fixture");
      var catalog = new WallpaperCatalog(TimeSpan.FromMinutes(1));
      var initial = catalog.SearchAsync(fixture.FullName, null).GetAwaiter().GetResult();
      Check(initial.TotalCount == 2 &&
        initial.Items.Any(item => item.Name == "red") &&
        initial.Items.Any(item => item.Name == "clip" && item.Kind == WallpaperKind.Video),
        "filesystem scan recurses and keeps supported image and video extensions only");
      File.WriteAllText(Path.Combine(fixture.FullName, "blue.jpg"), "fixture");
      var cached = catalog.SearchAsync(fixture.FullName, "blue").GetAwaiter().GetResult();
      Check(cached.TotalCount == 0, "the fresh cached index is reused before invalidation");
      catalog.InvalidateIndex();
      var refreshed = catalog.SearchAsync(fixture.FullName, "blue").GetAwaiter().GetResult();
      Check(refreshed.TotalCount == 1 && refreshed.Items.Single().Name == "blue",
        "explicit invalidation discovers newly added library files");
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static void VerifyWorkshopImportIndex()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-workshop-index-");
    try
    {
      var root = Path.Combine(fixture.FullName, "steamapps", "workshop", "content", "431960");
      var project = Directory.CreateDirectory(Path.Combine(root, "1001"));
      var media = Path.Combine(project.FullName, "wallpaper.mp4");
      File.WriteAllText(media, "fixture");
      var valid = new WallpaperEngineReference
      {
        WorkshopId = "1001", WorkshopRoot = root, RelativePath = "wallpaper.mp4", Name = "Workshop Needle",
      };
      var invalid = new WallpaperEngineReference
      {
        WorkshopId = "invalid", WorkshopRoot = root, RelativePath = "wallpaper.mp4",
      };
      var imports = new List<WallpaperEngineReference> { valid, invalid };
      var now = new DateTimeOffset(2026, 4, 1, 0, 0, 0, TimeSpan.Zero);
      var index = new WallpaperEngineImportIndex(() => now);
      var firstLoad = index.LoadAsync(imports, refresh: false, CancellationToken.None);
      Check(index.LoadAsync(imports, refresh: false, CancellationToken.None) == firstLoad,
        "successive searches can share the same Workshop scan");
      var first = firstLoad.GetAwaiter().GetResult();
      Check(first.Items.Single().WallpaperEngineReference == valid &&
        first.PrunedImports!.SequenceEqual([valid]) && imports.SequenceEqual([valid, invalid]),
        "Workshop resolution prunes a snapshot and leaves settings owned by the UI");

      imports.Remove(invalid);
      File.Delete(media);
      var cached = index.LoadAsync(imports, refresh: false, CancellationToken.None);
      var matches = WallpaperLibraryQuery.BuildResults([], cached.Result.Items, "needle");
      Check(cached == firstLoad && matches.Items.Single().Path == media,
        "search filters the Workshop snapshot without checking the disk again");
      var refreshed = index.LoadAsync(imports, refresh: true, CancellationToken.None).GetAwaiter().GetResult();
      Check(refreshed.Items.Count == 0 && refreshed.PrunedImports is null && imports.SequenceEqual([valid]),
        "refresh hides offline imports without removing them from settings");

      File.WriteAllText(media, "redownloaded");
      now += WallpaperCatalog.DefaultIndexLifetime;
      var recovered = index.LoadAsync(imports, refresh: false, CancellationToken.None).GetAwaiter().GetResult();
      Check(recovered.Items.Single().Path == media, "an expired Workshop snapshot sees the redownload");

      var newlyImported = new WallpaperEngineReference
      {
        WorkshopId = "1001", WorkshopRoot = root, RelativePath = "second.webm", Name = "New Workshop Clip",
      };
      File.WriteAllText(Path.Combine(project.FullName, newlyImported.RelativePath), "fixture");
      imports.Add(newlyImported);
      var afterImport = index.LoadAsync(imports, refresh: true, CancellationToken.None).GetAwaiter().GetResult();
      Check(recovered.Items.Count == 1 && afterImport.Items.Count == 2 &&
        afterImport.Items.Any(item => item.WallpaperEngineReference == newlyImported),
        "refresh after importing shows the new item without changing the previous snapshot");
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static WallpaperItem Item(
    string path,
    string name,
    DateTime modified,
    WallpaperSource source = WallpaperSource.Library)
  {
    var fullPath = Path.GetFullPath(path);
    return new WallpaperItem(
      fullPath,
      name,
      Path.GetExtension(fullPath).ToUpperInvariant(),
      WallpaperCatalog.GetKind(fullPath),
      4096,
      modified,
      source);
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
