namespace CodexDreamSkin.Manager;

internal enum SceneExitChoice
{
  KeepPlayingInTray,
  ExitAndPauseScene,
}

internal enum SceneStartupRestore
{
  RestoreScene,
  ResumeAfterManagerExit,
  RespectUserPause,
}

internal static class SceneExitPolicy
{
  public const SceneExitChoice DefaultChoice = SceneExitChoice.KeepPlayingInTray;

  public static SceneExitChoice FromDialogResult(DialogResult result) =>
    result == DialogResult.No ? SceneExitChoice.ExitAndPauseScene : DefaultChoice;

  public static SceneStartupRestore DecideStartupRestore(bool paused, bool exitPauseRecorded)
  {
    if (!paused)
    {
      return SceneStartupRestore.RestoreScene;
    }
    return exitPauseRecorded
      ? SceneStartupRestore.ResumeAfterManagerExit
      : SceneStartupRestore.RespectUserPause;
  }

  public static string ExitPromptTitle => ManagerLanguage.Text("退出管理器", "Exit manager");

  public static string ExitPromptMessage => ManagerLanguage.Text(
    "继续在托盘播放场景壁纸吗？\n\n" +
    "选择「是」（默认）：隐藏管理器，场景继续播放。\n" +
    "选择「否」：暂停场景并退出管理器；场景来源会保留，重新打开管理器会自动恢复。",
    "Keep the scene wallpaper playing in the tray?\n\n" +
    "Yes (default): Hide the manager and keep the scene playing.\n" +
    "No: Pause the scene and exit the manager. The scene source is kept, and reopening the manager restores it automatically.");

  public static string ExitingMessage => ManagerLanguage.Text(
    "正在暂停场景并退出管理器…",
    "Pausing the scene and exiting the manager…");

  public static string HiddenWithSceneNotification => ManagerLanguage.Text(
    "场景壁纸继续播放；管理器仍在任务栏托盘运行。",
    "The scene keeps playing; the manager is still running in the system tray.");

  public static string BusyNotification => ManagerLanguage.Text(
    "当前操作尚未完成，请稍后再退出管理器。",
    "The current operation is still running. Try exiting the manager again shortly.");
}