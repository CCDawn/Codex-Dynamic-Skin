using CodexDreamSkin.Manager;

internal static class LayoutTests
{
  internal static void Run()
  {
    // Screenshot: 175% scaling, 1113 pixels before the native scroll bar.
    var screenshot = ManagerLayout.ArrangeWallpapers(1113, 959, 20, 168, 30);
    Check(screenshot.Columns == 2 && screenshot.CardBounds(0).Top == screenshot.CardBounds(1).Top,
      "both cards fit in the screenshot's first row");
    Check(screenshot.CardBounds(1).Right == 1113 - 30 - 7,
      "the two cards fill the usable width");

    foreach (var dpi in new[] { 96, 144, 168, 192 })
    {
      int Px(int value) => (int)Math.Round(value * dpi / 96d);
      var scrollbar = Px(17);
      var width = Px(434) + Px(4);
      var height = Px(250);
      var fittingPair = ManagerLayout.ArrangeWallpapers(width, height, 2, dpi, scrollbar);
      Check(fittingPair.Columns == 2 && fittingPair.ContentHeight <= height,
        $"two cards fit without scroll at {dpi} DPI");
      var overflowing = ManagerLayout.ArrangeWallpapers(width, height, 8, dpi, scrollbar);
      Check(overflowing.Columns == 1 && overflowing.ContentHeight > height,
        $"the exact two-column threshold accounts for the scroll bar at {dpi} DPI");
      var expanded = ManagerLayout.ArrangeWallpapers(Px(950), height, 20, dpi, scrollbar);
      Check(expanded.Columns == 4, $"wide layouts fit four columns at {dpi} DPI");
      for (var column = 1; column < expanded.Columns; column++)
      {
        Check(expanded.CardBounds(column).Left - expanded.CardBounds(column - 1).Right == expanded.Gap,
          $"each gap is applied once at {dpi} DPI");
      }
      Check(expanded.CardBounds(3).Right == Px(950) - Px(4) - scrollbar,
        $"the last column reaches the edge at {dpi} DPI");
      Check(expanded.CardBounds(19).Bottom + Px(12) == expanded.ContentHeight,
        $"the bottom row remains inside the scroll range at {dpi} DPI");

      var narrow = ManagerLayout.ArrangeWallpapers(Px(175), height, 20, dpi, scrollbar);
      Check(narrow.Columns == 1 && narrow.CardBounds(0).Right == Px(175) - Px(4) - scrollbar,
        $"the single column shrinks to the viewport at {dpi} DPI");
      Check(ManagerLayout.ArrangeWallpapers(width, height, 0, dpi, scrollbar).ContentHeight == 0,
        $"empty search results do not scroll at {dpi} DPI");

      var (sidebar, preview) = ManagerLayout.SidePaneWidths(Px(1800), dpi);
      Check(sidebar == Px(224) && preview == Px(352),
        $"side panes stop taking width from the library at {dpi} DPI");
      Check(ManagerLayout.UsesCompactPanes(Px(820) - 1, dpi) &&
        !ManagerLayout.UsesCompactPanes(Px(820), dpi), $"compact pane breakpoint at {dpi} DPI");
      var wideTarget = new Size(1920, 1080);
      var lowPreview = ManagerLayout.PreviewBounds(new Size(Px(320), Px(300)), dpi, wideTarget);
      var tallPreview = ManagerLayout.PreviewBounds(new Size(Px(320), Px(660)), dpi, wideTarget);
      Check(lowPreview.Height == Px(120) && tallPreview.Size == new Size(Px(320), Px(180)),
        $"limited height scales the wide preview without stretching at {dpi} DPI");
      var portraitPreview = ManagerLayout.PreviewBounds(new Size(Px(320), Px(660)), dpi, new Size(4, 5));
      Check(Math.Abs(portraitPreview.Width / (double)portraitPreview.Height - 0.8) < 0.004 &&
        Math.Abs(portraitPreview.Left - (Px(320) - portraitPreview.Right)) <= 1,
        $"the preview centers a portrait Codex viewport at {dpi} DPI");
      var designPreview = ManagerLayout.PreviewBounds(
        new Size(Px(800), Px(660)), dpi, new Size(4, 5), design: true);
      Check(designPreview.Height > portraitPreview.Height &&
        Math.Abs(designPreview.Width / (double)designPreview.Height - 0.8) < 0.004,
        $"the expanded design canvas gives the same target ratio more space at {dpi} DPI");
    }

    VerifyThumbnailWindow();

    var compactScreen = new Size(1366, 720);
    var (compactMinimum, compactInitial) = ManagerLayout.WindowSizes(compactScreen, 168);
    Check(compactInitial == compactScreen && compactMinimum.Height <= compactScreen.Height &&
      ManagerLayout.UsesCompactPanes(compactInitial.Width, 168), "a 175% laptop work area opens in compact mode");
    var (desktopMinimum, desktopInitial) = ManagerLayout.WindowSizes(new Size(1920, 1032), 192);
    Check(desktopMinimum == new Size(1000, 840) && desktopInitial == new Size(1920, 1032),
      "a 200% work area bounds the initial window");

    var viewport = new SizeF(400, 200);
    var portrait = new SizeF(300, 600);
    Check(ManagerLayout.PreviewMediaBounds(viewport, portrait, false, 1, 0.5, 0.5) ==
      new RectangleF(0, -300, 400, 800), "cover fills the viewport and centers the cropped portrait");
    Check(ManagerLayout.PreviewMediaBounds(viewport, portrait, false, 2, 1, 0) ==
      new RectangleF(-400, 0, 800, 1600), "zoom compounds cover and preserves edge alignment");
    Check(ManagerLayout.PreviewMediaBounds(viewport, portrait, true, 3, 0, 1) ==
      new RectangleF(150, 0, 100, 200), "contain always centers the whole unzoomed image");
    Check(ManagerLayout.DragPreviewPosition(0.5, 150, 600) == 0.25 &&
      ManagerLayout.DragPreviewPosition(0.5, 999, 600) == 0 &&
      ManagerLayout.DragPreviewPosition(0.5, -999, 600) == 1 &&
      ManagerLayout.DragPreviewPosition(0.5, 150, 0) == 0.5,
      "dragging tracks the visible image, clamps both limits and preserves a fitted axis");
    Console.WriteLine("Manager layout checks passed.");
  }

  private static void VerifyThumbnailWindow()
  {
    const int count = 500;
    foreach (var dpi in new[] { 96, 144, 168, 192 })
    {
      int Px(int value) => (int)Math.Round(value * dpi / 96d);
      var viewport = new Rectangle(0, 0, Px(619), Px(450));
      var grid = ManagerLayout.ArrangeWallpapers(viewport.Width, viewport.Height, count, dpi, Px(17));
      var prefetch = ManagerLayout.CardThumbnailWindow(viewport, dpi, 1);
      var retention = ManagerLayout.CardThumbnailWindow(viewport, dpi, 2);
      var initial = CardsIn(prefetch, 0);
      Check(initial.SequenceEqual(Enumerable.Range(0, 4 * grid.Columns)),
        $"the first viewport loads only the first three rows and one nearby row at {dpi} DPI");

      var row = 100;
      var offset = grid.CardBounds(row * grid.Columns).Top;
      var scrolled = CardsIn(prefetch, offset);
      Check(scrolled.SequenceEqual(Enumerable.Range((row - 1) * grid.Columns, 5 * grid.Columns)),
        $"a scroll jump loads the visible rows and one row on either side at {dpi} DPI");
      var retained = CardsIn(retention, offset);
      Check(retained.Length == 7 * grid.Columns && !initial.Intersect(retained).Any(),
        $"far thumbnails can be released after scrolling at {dpi} DPI");

      int[] CardsIn(Rectangle window, int scrollTop) => Enumerable.Range(0, count)
        .Where(index =>
        {
          var bounds = grid.CardBounds(index);
          bounds.Offset(0, -scrollTop);
          return window.IntersectsWith(bounds);
        })
        .ToArray();
    }
  }

  private static void Check(bool condition, string assertion)
  {
    if (!condition)
    {
      throw new InvalidOperationException(assertion);
    }
  }
}
