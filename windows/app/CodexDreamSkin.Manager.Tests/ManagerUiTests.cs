namespace CodexDreamSkin.Manager;

internal static class ManagerUiTests
{
  public static void Run()
  {
    // This console suite has no message loop. Do not let WinForms install
    // a UI context that later async preview tests would wait on forever.
    var autoInstall = WindowsFormsSynchronizationContext.AutoInstall;
    try
    {
      WindowsFormsSynchronizationContext.AutoInstall = false;
      VerifyControls();
    }
    finally
    {
      WindowsFormsSynchronizationContext.AutoInstall = autoInstall;
    }
  }

  private static void VerifyControls()
  {
    using var choice = new ManagerUiStyle.ChoiceButton { Size = new Size(102, 38), Text = "均衡" };
    using var bitmap = new Bitmap(choice.Width, choice.Height);
    foreach (var (enabled, selected, fill) in new[]
    {
      (true, false, ManagerUiStyle.SurfaceRaised),
      (true, true, ManagerUiStyle.Accent),
      (false, false, ManagerUiStyle.SurfaceDisabled),
      (false, true, ManagerUiStyle.AccentDisabled),
    })
    {
      choice.Enabled = enabled;
      choice.Checked = selected;
      choice.DrawToBitmap(bitmap, choice.ClientRectangle);
      if (bitmap.GetPixel(5, 5).ToArgb() != fill.ToArgb())
        throw new InvalidOperationException($"Unexpected performance choice fill: {enabled}, {selected}");
    }
    Console.WriteLine("PASS performance mode selection and disabled states paint the expected colors");
    choice.Enabled = true;
    foreach (var key in new[] { Keys.Left, Keys.Right, Keys.Up, Keys.Down, Keys.Home, Keys.End, Keys.Enter })
    {
      const int WmKeyDown = 0x100;
      var message = Message.Create(choice.Handle, WmKeyDown, (IntPtr)key, IntPtr.Zero);
      if (choice.PreProcessControlMessage(ref message) != PreProcessControlState.MessageNeeded)
        throw new InvalidOperationException($"The mode picker must receive {key}");
    }
    Console.WriteLine("PASS performance mode keys reach the control before dialog navigation");
    using var button = new Button();
    ManagerUiStyle.ConfigureButton(button, "Apply", true);
    if (button.BackColor != ManagerUiStyle.Accent || button.ForeColor != ManagerUiStyle.AccentInk ||
        button.FlatAppearance.MouseOverBackColor != ManagerUiStyle.AccentHover)
      throw new InvalidOperationException("Unexpected primary action colors");
    Console.WriteLine("PASS primary actions share a readable foreground and hover state");
  }
}