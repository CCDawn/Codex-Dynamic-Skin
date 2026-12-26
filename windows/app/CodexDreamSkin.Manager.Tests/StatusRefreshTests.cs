using CodexDreamSkin.Manager;

internal static class StatusRefreshTests
{
  public static void Run()
  {
    Check(StatusRefreshPolicy.IntervalMilliseconds(visible: true, minimized: false) == 4_000,
      "visible normal windows refresh status every four seconds");
    Check(StatusRefreshPolicy.IntervalMilliseconds(visible: true, minimized: true) == 30_000,
      "minimized windows slow status refresh while keeping tray updates alive");
    Check(StatusRefreshPolicy.IntervalMilliseconds(visible: false, minimized: false) == 30_000,
      "tray-hidden windows slow status refresh while keeping tray updates alive");
    Check(StatusRefreshPolicy.IntervalMilliseconds(visible: false, minimized: true) == 30_000,
      "hidden minimized windows use the background cadence");
    Check(StatusRefreshPolicy.BackgroundIntervalMilliseconds >
      StatusRefreshPolicy.ForegroundIntervalMilliseconds,
      "background refresh is slower than foreground refresh");
    Check(StatusRefreshPolicy.ShouldRefreshImmediately(wasBackground: true, isBackground: false),
      "restoring from tray or minimized state refreshes immediately");
    Check(!StatusRefreshPolicy.ShouldRefreshImmediately(wasBackground: false, isBackground: true),
      "entering tray or minimized state waits for the slower cadence");
    Check(!StatusRefreshPolicy.ShouldRefreshImmediately(wasBackground: false, isBackground: false) &&
      !StatusRefreshPolicy.ShouldRefreshImmediately(wasBackground: true, isBackground: true),
      "repeated foreground or background events do not trigger redundant immediate refreshes");
    Console.WriteLine("Status refresh checks passed.");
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
