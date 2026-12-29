namespace CodexDreamSkin.Manager;

internal static class ManagerLayout
{
  private const int CardHeight = 190;
  private const int CardGap = 14;

  internal static (Size Minimum, Size Initial) WindowSizes(Size workArea, int dpi) => (
    new Size(Math.Min(workArea.Width, Scale(500, dpi)), Math.Min(workArea.Height, Scale(420, dpi))),
    new Size(Math.Min(workArea.Width, Scale(1280, dpi)), Math.Min(workArea.Height, Scale(800, dpi))));

  internal static bool UsesCompactPanes(int width, int dpi) => width < Scale(820, dpi);

  internal static (int Sidebar, int Preview) SidePaneWidths(int width, int dpi)
  {
    return (
      Math.Clamp(width * 18 / 100, Scale(176, dpi), Scale(224, dpi)),
      Math.Clamp(width * 28 / 100, Scale(248, dpi), Scale(352, dpi)));
  }

  internal static Rectangle PreviewBounds(Size available, int dpi, Size target, bool design = false)
  {
    if (available.Width <= 0 || available.Height <= 0 || target.Width <= 0 || target.Height <= 0)
    {
      return Rectangle.Empty;
    }
    var heightLimit = Math.Max(Scale(90, dpi), available.Height * (design ? 3 : 2) / 5);
    var scale = Math.Min(available.Width / (double)target.Width, heightLimit / (double)target.Height);
    var width = Math.Max(1, (int)Math.Round(target.Width * scale));
    var height = Math.Max(1, (int)Math.Round(target.Height * scale));
    return new Rectangle((available.Width - width) / 2, 0, width, height);
  }

  internal static RectangleF PreviewMediaBounds(
    SizeF viewport, SizeF media, bool contain, double zoom, double x, double y)
  {
    if (viewport.Width <= 0 || viewport.Height <= 0 || media.Width <= 0 || media.Height <= 0)
    {
      return RectangleF.Empty;
    }
    var widthScale = viewport.Width / (double)media.Width;
    var heightScale = viewport.Height / (double)media.Height;
    var scale = contain ? Math.Min(widthScale, heightScale) : Math.Max(widthScale, heightScale) * zoom;
    var width = (float)(media.Width * scale);
    var height = (float)(media.Height * scale);
    return new RectangleF(
      (float)((viewport.Width - width) * (contain ? 0.5 : x)),
      (float)((viewport.Height - height) * (contain ? 0.5 : y)),
      width,
      height);
  }

  internal static double DragPreviewPosition(double origin, double offset, double overflow) =>
    overflow > 0.001 ? Math.Clamp(origin - offset / overflow, 0, 1) : origin;

  internal static Rectangle CardThumbnailWindow(Rectangle viewport, int dpi, int extraRows)
  {
    var rowHeight = Scale(CardHeight, dpi) + Scale(CardGap, dpi);
    viewport.Inflate(0, extraRows * rowHeight);
    return viewport;
  }

  internal static WallpaperGrid ArrangeWallpapers(int width, int height, int count, int dpi, int scrollbarWidth)
  {
    var gap = Scale(CardGap, dpi);
    var top = Scale(6, dpi);
    var bottom = Scale(12, dpi);
    var cardHeight = Scale(CardHeight, dpi);
    var minimumWidth = Scale(210, dpi);
    var innerWidth = Math.Max(0, width - Scale(4, dpi));
    var columns = ColumnsFor(innerWidth);

    // A vertical scrollbar can push the last column onto a new row.
    // Decide whether it is needed before placing cards.
    if (ContentHeight(columns) > height)
    {
      innerWidth = Math.Max(0, innerWidth - scrollbarWidth);
      columns = ColumnsFor(innerWidth);
    }
    return new WallpaperGrid(innerWidth, columns, cardHeight, gap, top, ContentHeight(columns));

    int ColumnsFor(int availableWidth) => Math.Max(1, (availableWidth + gap) / (minimumWidth + gap));

    int ContentHeight(int columnCount)
    {
      var rows = (count + columnCount - 1) / columnCount;
      return rows == 0 ? 0 : top + bottom + rows * cardHeight + (rows - 1) * gap;
    }
  }

  private static int Scale(int value, int dpi) => (int)Math.Round(value * dpi / 96d);
}

internal readonly record struct WallpaperGrid(int Width, int Columns, int CardHeight, int Gap, int Top, int ContentHeight)
{
  internal Rectangle CardBounds(int index)
  {
    var column = index % Columns;
    var row = index / Columns;
    var totalCardWidth = Width - Gap * (Columns - 1);
    var left = totalCardWidth * column / Columns;
    var right = totalCardWidth * (column + 1) / Columns;
    return new Rectangle(left + Gap * column, Top + (CardHeight + Gap) * row, right - left, CardHeight);
  }
}
