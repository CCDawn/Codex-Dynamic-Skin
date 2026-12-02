using System.Drawing.Drawing2D;

namespace CodexDreamSkin.Manager;

internal enum ActionGlyph
{
  Play,
  Pause,
  Add,
  ChangeLibrary,
  OpenFolder,
  SavedThemes,
  Workshop,
  Apply,
  Adjust,
  Reset,
  Back,
  Close,
  Trash,
  Settings,
  Window,
}

internal sealed class ActionButton : Button
{
  private ActionGlyph _glyph;

  public ActionButton(ActionGlyph glyph)
  {
    _glyph = glyph;
    TextImageRelation = TextImageRelation.ImageBeforeText;
    UpdateImage();
  }

  public ActionGlyph Glyph
  {
    get => _glyph;
    set
    {
      if (_glyph == value)
      {
        return;
      }
      _glyph = value;
      UpdateImage();
    }
  }

  protected override void OnForeColorChanged(EventArgs e)
  {
    base.OnForeColorChanged(e);
    UpdateImage();
  }

  protected override void OnDpiChangedAfterParent(EventArgs e)
  {
    base.OnDpiChangedAfterParent(e);
    UpdateImage();
  }

  protected override void OnHandleCreated(EventArgs e)
  {
    base.OnHandleCreated(e);
    UpdateImage();
  }

  protected override void Dispose(bool disposing)
  {
    if (disposing)
    {
      var previous = Image;
      Image = null;
      previous?.Dispose();
    }
    base.Dispose(disposing);
  }

  private void UpdateImage()
  {
    var previous = Image;
    Image = DrawGlyph(_glyph, ForeColor, DeviceDpi, includeGap: true);
    previous?.Dispose();
  }

  internal static Bitmap DrawGlyph(ActionGlyph glyph, Color color, int dpi, bool includeGap = false)
  {
    const int size = 18;
    var scale = dpi / 96f;
    var width = includeGap ? size + 6 : size;
    var image = new Bitmap((int)Math.Ceiling(width * scale), (int)Math.Ceiling(size * scale));
    using var graphics = Graphics.FromImage(image);
    graphics.SmoothingMode = SmoothingMode.AntiAlias;
    graphics.ScaleTransform(scale, scale);
    using var pen = new Pen(color, 1.5f)
    {
      StartCap = LineCap.Round,
      EndCap = LineCap.Round,
      LineJoin = LineJoin.Round,
    };

    void Line(params PointF[] points) => graphics.DrawLines(pen, points);
    void Folder() => Line(new(2, 14), new(2, 4), new(7, 4), new(9, 6), new(16, 6));
    switch (glyph)
    {
      case ActionGlyph.Play:
        graphics.DrawPolygon(pen, [new PointF(6, 3.5f), new PointF(14, 9), new PointF(6, 14.5f)]);
        break;
      case ActionGlyph.Pause:
        Line(new(6, 4), new(6, 14));
        Line(new(12, 4), new(12, 14));
        break;
      case ActionGlyph.Add:
        Line(new(4, 9), new(14, 9));
        Line(new(9, 4), new(9, 14));
        break;
      case ActionGlyph.ChangeLibrary:
        Folder();
        Line(new(5, 15), new(16, 15), new(16, 11), new(9, 11));
        Line(new(11, 9), new(9, 11), new(11, 13));
        break;
      case ActionGlyph.OpenFolder:
        Folder();
        Line(new(2, 14), new(5, 8), new(16, 8), new(13, 14), new(2, 14));
        break;
      case ActionGlyph.SavedThemes:
        graphics.DrawPolygon(pen, [new PointF(5, 3), new PointF(13, 3), new PointF(13, 15), new PointF(9, 12), new PointF(5, 15)]);
        break;
      case ActionGlyph.Workshop:
        graphics.DrawRectangle(pen, 2, 3, 14, 12);
        Line(new(2, 13), new(6, 9), new(9, 12), new(12, 8), new(16, 12));
        graphics.DrawEllipse(pen, 6.5f, 5.5f, 1.5f, 1.5f);
        break;
      case ActionGlyph.Apply:
        Line(new(3.5f, 9), new(7, 12.5f), new(14.5f, 5));
        break;
      case ActionGlyph.Adjust:
        Line(new(5, 2), new(5, 13), new(16, 13));
        Line(new(2, 5), new(13, 5), new(13, 16));
        break;
      case ActionGlyph.Reset:
        graphics.DrawArc(pen, 3, 3, 12, 12, -127, 290);
        Line(new(3, 3), new(3, 8), new(8, 8));
        break;
      case ActionGlyph.Back:
        Line(new(4, 9), new(14, 9));
        Line(new(8, 5), new(4, 9), new(8, 13));
        break;
      case ActionGlyph.Close:
        Line(new(4, 4), new(14, 14));
        Line(new(14, 4), new(4, 14));
        break;
      case ActionGlyph.Trash:
        Line(new(3, 5), new(15, 5));
        Line(new(7, 5), new(7, 3), new(11, 3), new(11, 5));
        Line(new(5, 5), new(6, 15), new(12, 15), new(13, 5));
        break;
      case ActionGlyph.Settings:
        Line(new(3, 5), new(15, 5));
        Line(new(7, 3), new(7, 7));
        Line(new(3, 9), new(15, 9));
        Line(new(11, 7), new(11, 11));
        Line(new(3, 13), new(15, 13));
        Line(new(6, 11), new(6, 15));
        break;
      case ActionGlyph.Window:
        graphics.DrawRectangle(pen, 2, 3, 14, 12);
        Line(new(2, 7), new(16, 7));
        break;
    }

    return image;
  }
}
