namespace CodexDreamSkin.Manager;

internal static class ManagerUiStyle
{
  internal static readonly Color Canvas = Color.FromArgb(17, 19, 24);
  internal static readonly Color Surface = Color.FromArgb(25, 28, 35);
  internal static readonly Color SurfaceRaised = Color.FromArgb(34, 38, 47);
  internal static readonly Color SurfaceHover = Color.FromArgb(44, 48, 58);
  internal static readonly Color SurfacePressed = Color.FromArgb(39, 43, 53);
  internal static readonly Color SurfaceDisabled = Color.FromArgb(30, 33, 41);
  internal static readonly Color Border = Color.FromArgb(70, 75, 88);
  internal static readonly Color BorderHover = Color.FromArgb(96, 101, 117);
  internal static readonly Color BorderDisabled = Color.FromArgb(51, 55, 66);
  internal static readonly Color Accent = Color.FromArgb(225, 105, 131);
  internal static readonly Color AccentHover = Color.FromArgb(240, 124, 149);
  internal static readonly Color AccentPressed = Color.FromArgb(210, 94, 119);
  internal static readonly Color AccentDisabled = Color.FromArgb(96, 58, 71);
  internal static readonly Color AccentInk = Color.FromArgb(37, 24, 32);
  internal static readonly Color TextPrimary = Color.FromArgb(244, 240, 243);
  internal static readonly Color TextMuted = Color.FromArgb(167, 170, 180);
  internal static readonly Color TextDisabled = Color.FromArgb(146, 150, 163);
  internal static readonly Color TextDisabledSelected = Color.FromArgb(229, 213, 220);
  internal static readonly Color ErrorText = Color.FromArgb(246, 128, 128);
  internal static readonly Color SelectedSurface = Color.FromArgb(67, 43, 52);
  internal static readonly Color MediaBackdrop = Color.FromArgb(9, 10, 13);
  internal static readonly Color DangerSurface = Color.FromArgb(64, 37, 43);
  internal static readonly Color DangerHover = Color.FromArgb(83, 44, 52);
  internal static readonly Color DangerPressed = Color.FromArgb(52, 31, 37);
  internal static readonly Color DangerBorder = Color.FromArgb(122, 65, 76);
  internal static readonly Color DangerText = Color.FromArgb(255, 178, 190);

  internal static void ConfigureButton(Button button, string text, bool primary, bool danger = false)
  {
    button.Text = text;
    button.FlatStyle = FlatStyle.Flat;
    button.UseVisualStyleBackColor = false;
    button.AutoEllipsis = true;
    button.FlatAppearance.BorderSize = primary ? 0 : 1;
    button.FlatAppearance.BorderColor = danger ? DangerBorder : Border;
    button.BackColor = primary ? Accent : danger ? DangerSurface : SurfaceRaised;
    button.ForeColor = primary ? AccentInk : danger ? DangerText : TextPrimary;
    button.Cursor = Cursors.Hand;
    button.TextAlign = ContentAlignment.MiddleCenter;
    button.FlatAppearance.MouseOverBackColor = primary ? AccentHover : danger ? DangerHover : SurfaceHover;
    button.FlatAppearance.MouseDownBackColor = primary ? AccentPressed : danger ? DangerPressed : SurfacePressed;
  }

  internal static void ApplyToggle(Button button, bool selected)
  {
    button.UseVisualStyleBackColor = false;
    button.BackColor = selected ? Accent : SurfaceRaised;
    button.ForeColor = selected ? AccentInk : TextPrimary;
    button.FlatAppearance.BorderSize = selected ? 0 : 1;
    button.FlatAppearance.BorderColor = Border;
    button.FlatAppearance.MouseOverBackColor = selected ? AccentHover : SurfaceHover;
    button.FlatAppearance.MouseDownBackColor = selected ? AccentPressed : SurfacePressed;
  }

  internal sealed class ChoiceButton : CheckBox
  {
    private bool _hovered;
    private bool _pressed;

    internal ChoiceButton()
    {
      Appearance = Appearance.Button;
      AutoCheck = false;
      FlatStyle = FlatStyle.Flat;
      TextAlign = ContentAlignment.MiddleCenter;
      AccessibleRole = AccessibleRole.RadioButton;
      Cursor = Cursors.Hand;
      SetStyle(
        ControlStyles.UserPaint |
        ControlStyles.AllPaintingInWmPaint |
        ControlStyles.OptimizedDoubleBuffer |
        ControlStyles.ResizeRedraw,
        true);
    }

    // WinForms otherwise routes arrows to dialog navigation before KeyDown.
    protected override bool IsInputKey(Keys keyData) =>
      keyData is Keys.Left or Keys.Right or Keys.Up or Keys.Down or Keys.Home or Keys.End or Keys.Enter
        || base.IsInputKey(keyData);

    protected override void OnEnabledChanged(EventArgs e)
    {
      base.OnEnabledChanged(e);
      Cursor = Enabled ? Cursors.Hand : Cursors.Default;
      _hovered = false;
      _pressed = false;
      Invalidate();
    }

    protected override void OnMouseEnter(EventArgs e)
    {
      base.OnMouseEnter(e);
      _hovered = true;
      Invalidate();
    }

    protected override void OnMouseLeave(EventArgs e)
    {
      base.OnMouseLeave(e);
      _hovered = false;
      _pressed = false;
      Invalidate();
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
      base.OnMouseDown(e);
      _pressed = e.Button == MouseButtons.Left;
      Invalidate();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
      base.OnMouseUp(e);
      _pressed = false;
      Invalidate();
    }

    protected override void OnMouseCaptureChanged(EventArgs e)
    {
      base.OnMouseCaptureChanged(e);
      _pressed = false;
      Invalidate();
    }

    protected override void OnGotFocus(EventArgs e)
    {
      base.OnGotFocus(e);
      Invalidate();
    }

    protected override void OnLostFocus(EventArgs e)
    {
      base.OnLostFocus(e);
      _pressed = false;
      Invalidate();
    }

    protected override void OnTextChanged(EventArgs e)
    {
      base.OnTextChanged(e);
      Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
      var background = !Enabled
        ? (Checked ? AccentDisabled : SurfaceDisabled)
        : Checked
          ? (_pressed ? AccentPressed : _hovered ? AccentHover : Accent)
          : (_pressed ? SurfacePressed : _hovered ? SurfaceHover : SurfaceRaised);
      var foreground = !Enabled
        ? (Checked ? TextDisabledSelected : TextDisabled)
        : Checked
          ? AccentInk
          : TextPrimary;
      using (var brush = new SolidBrush(background))
      {
        e.Graphics.FillRectangle(brush, ClientRectangle);
      }
      if (!Checked)
      {
        var borderColor = !Enabled ? BorderDisabled : _hovered || _pressed ? BorderHover : Border;
        using var pen = new Pen(borderColor);
        e.Graphics.DrawRectangle(pen, 0, 0, Math.Max(0, Width - 1), Math.Max(0, Height - 1));
      }
      var textBounds = Rectangle.Inflate(ClientRectangle, -2, -2);
      TextRenderer.DrawText(
        e.Graphics,
        Text,
        Font,
        textBounds,
        foreground,
        TextFormatFlags.HorizontalCenter |
        TextFormatFlags.VerticalCenter |
        TextFormatFlags.SingleLine |
        TextFormatFlags.EndEllipsis |
        TextFormatFlags.NoPrefix);
      if (Focused && ShowFocusCues)
      {
        var focusBounds = Rectangle.Inflate(ClientRectangle, -4, -4);
        ControlPaint.DrawFocusRectangle(e.Graphics, focusBounds, foreground, background);
      }
    }
  }
}
