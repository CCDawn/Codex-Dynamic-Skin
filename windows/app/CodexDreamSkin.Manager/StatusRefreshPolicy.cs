namespace CodexDreamSkin.Manager;

internal static class StatusRefreshPolicy
{
  internal const int ForegroundIntervalMilliseconds = 4_000;
  internal const int BackgroundIntervalMilliseconds = 30_000;

  internal static bool IsBackground(bool visible, bool minimized) => !visible || minimized;

  internal static int IntervalMilliseconds(bool visible, bool minimized) =>
    IsBackground(visible, minimized)
      ? BackgroundIntervalMilliseconds
      : ForegroundIntervalMilliseconds;

  internal static bool ShouldRefreshImmediately(bool wasBackground, bool isBackground) =>
    wasBackground && !isBackground;
}
