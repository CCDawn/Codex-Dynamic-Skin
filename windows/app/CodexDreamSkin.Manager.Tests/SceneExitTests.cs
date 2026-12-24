using System.Diagnostics;
using CodexDreamSkin.Manager;

internal static class SceneExitTests
{
  public static void Run()
  {
    CheckPolicy();
    CheckPromptLocalization();
    CheckPauseStore();
    CheckCoordinatorAsync().GetAwaiter().GetResult();
    Console.WriteLine("Scene exit checks passed.");
  }

  private static void CheckPolicy()
  {
    Check(SceneExitPolicy.DefaultChoice == SceneExitChoice.KeepPlayingInTray,
      "scene exit defaults to keeping the scene playing in the tray");
    Check(SceneExitPolicy.FromDialogResult(DialogResult.Yes) == SceneExitChoice.KeepPlayingInTray &&
      SceneExitPolicy.FromDialogResult(DialogResult.No) == SceneExitChoice.ExitAndPauseScene &&
      SceneExitPolicy.FromDialogResult(DialogResult.Cancel) == SceneExitChoice.KeepPlayingInTray,
      "only an explicit No chooses to exit and pause the scene");
    Check(SceneExitPolicy.DecideStartupRestore(paused: false, exitPauseRecorded: false) == SceneStartupRestore.RestoreScene &&
      SceneExitPolicy.DecideStartupRestore(paused: true, exitPauseRecorded: false) == SceneStartupRestore.RespectUserPause &&
      SceneExitPolicy.DecideStartupRestore(paused: true, exitPauseRecorded: true) == SceneStartupRestore.ResumeAfterManagerExit,
      "startup restores a running scene, resumes an exit pause, and respects a user pause");
  }

  private static void CheckPromptLocalization()
  {
    var previous = ManagerLanguage.Selection;
    try
    {
      ManagerLanguage.RefreshSelection(LanguagePreference.Chinese);
      var chineseTitle = SceneExitPolicy.ExitPromptTitle;
      var chinese = SceneExitPolicy.ExitPromptMessage;
      Check(chineseTitle.Contains("退出管理器", StringComparison.Ordinal) &&
        chinese.Contains("继续在托盘播放场景壁纸吗？", StringComparison.Ordinal) &&
        chinese.Contains("选择「是」（默认）：隐藏管理器，场景继续播放", StringComparison.Ordinal) &&
        chinese.Contains("选择「否」：暂停场景并退出管理器", StringComparison.Ordinal) &&
        chinese.Contains("场景来源会保留，重新打开管理器会自动恢复", StringComparison.Ordinal),
        "the Chinese exit prompt offers hide-to-tray by default and explains pause recovery");
      ManagerLanguage.RefreshSelection(LanguagePreference.English);
      var englishTitle = SceneExitPolicy.ExitPromptTitle;
      var english = SceneExitPolicy.ExitPromptMessage;
      Check(englishTitle.Contains("Exit manager", StringComparison.Ordinal) &&
        english.Contains("Keep the scene wallpaper playing in the tray?", StringComparison.Ordinal) &&
        english.Contains("Yes (default): Hide the manager and keep the scene playing", StringComparison.Ordinal) &&
        english.Contains("No: Pause the scene and exit the manager", StringComparison.Ordinal) &&
        english.Contains("The scene source is kept, and reopening the manager restores it automatically", StringComparison.Ordinal),
        "the English exit prompt offers hide-to-tray by default and explains pause recovery");
    }
    finally
    {
      ManagerLanguage.RefreshSelection(previous);
    }
  }

  private static void CheckPauseStore()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-exit-pause-tests-");
    try
    {
      var store = new SceneExitPauseStore(fixture.FullName);
      var pause = store.PauseFilePath;
      File.WriteAllText(pause, "paused\r\n");
      Check(!store.MatchesCurrentPause(), "a pause with no exit marker is treated as a user pause");
      store.RecordCurrentPause();
      Check(store.MatchesCurrentPause(), "the pause written for manager exit is recognized on the next start");
      var firstExitPause = File.ReadAllText(store.MarkerFilePath);
      File.SetLastWriteTimeUtc(pause, DateTime.UtcNow.AddMinutes(1));
      store.RecordCurrentPause();
      Check(store.MatchesCurrentPause() && File.ReadAllText(store.MarkerFilePath) != firstExitPause,
        "a newer exit pause record replaces the earlier timestamp");
      File.SetLastWriteTimeUtc(pause, DateTime.UtcNow.AddMinutes(3));
      Check(!store.MatchesCurrentPause(), "a later pause write is not mistaken for the manager-exit pause");
      store.Clear();
      Check(!File.Exists(store.MarkerFilePath) && !store.MatchesCurrentPause(),
        "clearing the exit marker forgets the exit pause");
      store.RecordCurrentPause();
      File.Delete(pause);
      Check(!store.MatchesCurrentPause(), "a missing pause file never matches an exit marker");
      File.WriteAllText(pause, "paused\r\n");
      File.SetLastWriteTimeUtc(pause, DateTime.UtcNow.AddMinutes(3));
      Check(!store.MatchesCurrentPause(), "a stale marker with a different pause timestamp stays a user pause");
      store.Clear();
      File.Delete(pause);
      var missingPauseRejected = false;
      try
      {
        store.RecordCurrentPause();
      }
      catch (IOException)
      {
        missingPauseRejected = true;
      }
      Check(missingPauseRejected, "recording an exit pause fails when the pause marker was not written");

      File.WriteAllText(pause, "paused\r\n");
      store.RecordCurrentPause();
      File.WriteAllText(store.MarkerFilePath, new string('9', 4096));
      Check(!store.MatchesCurrentPause(), "an oversized exit pause marker is rejected without loading it");
      store.Clear();
      File.Delete(pause);

      File.WriteAllText(pause, "paused\r\n");
      store.RecordCurrentPause();
      var linkedRoot = Path.Combine(fixture.FullName, "linked-root");
      CreateDirectoryLinkForTest(linkedRoot, fixture.FullName);
      try
      {
        var linkedStore = new SceneExitPauseStore(linkedRoot);
        Check(!linkedStore.MatchesCurrentPause(),
          "an exit pause marker under a redirected state folder is never read");
        var redirectedRecordRejected = false;
        try
        {
          linkedStore.RecordCurrentPause();
        }
        catch (IOException)
        {
          redirectedRecordRejected = true;
        }
        Check(redirectedRecordRejected, "recording an exit pause refuses a redirected state folder");
      }
      finally
      {
        Directory.Delete(linkedRoot);
      }
      store.Clear();
      File.Delete(pause);
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static async Task CheckCoordinatorAsync()
  {
    var nonScene = new FakeExitFlow { ActiveScene = false };
    await nonScene.Create().RequestExitAsync();
    Check(nonScene.PromptCount == 0 && nonScene.StopCount == 0 && nonScene.HideCount == 0 && nonScene.ExitCount == 1,
      "tray exit without an active scene exits immediately as before");

    var busyNonScene = new FakeExitFlow { ActiveScene = false, Busy = true };
    await busyNonScene.Create().RequestExitAsync();
    Check(busyNonScene.BusyNoticeCount == 0 && busyNonScene.PromptCount == 0 &&
      busyNonScene.StopCount == 0 && busyNonScene.HideCount == 0 && busyNonScene.ExitCount == 1,
      "tray exit without an active scene stays immediate while another operation is busy");

    var keepPlaying = new FakeExitFlow { ActiveScene = true, PromptResult = SceneExitChoice.KeepPlayingInTray };
    await keepPlaying.Create().RequestExitAsync();
    Check(keepPlaying.PromptCount == 1 && keepPlaying.HideCount == 1 && keepPlaying.StopCount == 0 && keepPlaying.ExitCount == 0,
      "the default tray exit choice only hides the manager and leaves the scene playing");

    var exitAndPause = new FakeExitFlow { ActiveScene = true, PromptResult = SceneExitChoice.ExitAndPauseScene };
    await exitAndPause.Create().RequestExitAsync();
    Check(exitAndPause.StopCount == 1 && exitAndPause.ExitCount == 1 && exitAndPause.HideCount == 0 &&
      exitAndPause.Calls.SequenceEqual(["prompt", "stop", "exit"]),
      "the explicit exit choice stops the scene before exiting the manager");

    var failing = new FakeExitFlow
    {
      ActiveScene = true,
      PromptResult = SceneExitChoice.ExitAndPauseScene,
      Stop = _ => Task.FromException(new InvalidOperationException("renderer cleanup failed")),
    };
    var failingCoordinator = failing.Create();
    await failingCoordinator.RequestExitAsync();
    Check(failing.Failure is InvalidOperationException && failing.ExitCount == 0 && failing.HideCount == 0 &&
      !failingCoordinator.IsExitInProgress,
      "a failed scene stop keeps the manager running and reports the failure");
    failing.Stop = null;
    await failingCoordinator.RequestExitAsync();
    Check(failing.StopCount == 2 && failing.ExitCount == 1 && failing.Failure is InvalidOperationException,
      "the exit attempt can be retried after the scene stop succeeds");

    var promptFailure = new FakeExitFlow
    {
      ActiveScene = true,
      Prompt = Task.FromException<SceneExitChoice>(new InvalidOperationException("prompt failed")),
    };
    var promptFailureCoordinator = promptFailure.Create();
    await promptFailureCoordinator.RequestExitAsync();
    Check(promptFailure.Failure is InvalidOperationException && promptFailure.StopCount == 0 &&
      promptFailure.HideCount == 0 && promptFailure.ExitCount == 0 && !promptFailureCoordinator.IsExitInProgress,
      "a failed exit prompt keeps the manager running and reports the failure");
    promptFailure.Prompt = null;
    promptFailure.PromptResult = SceneExitChoice.ExitAndPauseScene;
    await promptFailureCoordinator.RequestExitAsync();
    Check(promptFailure.StopCount == 1 && promptFailure.ExitCount == 1,
      "the exit attempt can be retried after a failed prompt");

    var busy = new FakeExitFlow { ActiveScene = true, Busy = true, PromptResult = SceneExitChoice.ExitAndPauseScene };
    await busy.Create().RequestExitAsync();
    Check(busy.BusyNoticeCount == 1 && busy.PromptCount == 0 && busy.StopCount == 0 &&
      busy.ExitCount == 0 && busy.HideCount == 0,
      "a busy manager refuses tray exit without prompting or stopping the scene");

    var promptGate = new TaskCompletionSource<SceneExitChoice>(TaskCreationOptions.RunContinuationsAsynchronously);
    var concurrentPrompt = new FakeExitFlow { ActiveScene = true, Prompt = promptGate.Task };
    var concurrentPromptCoordinator = concurrentPrompt.Create();
    var firstPromptExit = concurrentPromptCoordinator.RequestExitAsync();
    Check(concurrentPromptCoordinator.IsExitInProgress && concurrentPrompt.PromptCount == 1,
      "the tray exit request enters the prompt guard");
    await concurrentPromptCoordinator.RequestExitAsync();
    promptGate.SetResult(SceneExitChoice.ExitAndPauseScene);
    await firstPromptExit;
    Check(concurrentPrompt.PromptCount == 1 && concurrentPrompt.StopCount == 1 && concurrentPrompt.ExitCount == 1,
      "a repeated tray exit while the prompt is open is ignored");

    var stopGate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
    var concurrentStop = new FakeExitFlow
    {
      ActiveScene = true,
      PromptResult = SceneExitChoice.ExitAndPauseScene,
      Stop = async _ =>
      {
        await stopGate.Task;
      },
    };
    var concurrentStopCoordinator = concurrentStop.Create();
    var firstStopExit = concurrentStopCoordinator.RequestExitAsync();
    Check(concurrentStopCoordinator.IsExitInProgress && concurrentStop.StopCount == 1,
      "the tray exit request enters the stop guard");
    await concurrentStopCoordinator.RequestExitAsync();
    stopGate.SetResult(true);
    await firstStopExit;
    Check(concurrentStop.PromptCount == 1 && concurrentStop.StopCount == 1 && concurrentStop.ExitCount == 1,
      "a repeated tray exit while the scene is stopping is ignored");

    using var cancellations = new CancellationTokenSource();
    var cancelled = new FakeExitFlow
    {
      ActiveScene = true,
      PromptResult = SceneExitChoice.ExitAndPauseScene,
    };
    var cancelledCoordinator = cancelled.Create(cancellations.Token);
    cancelled.Stop = token =>
    {
      cancellations.Cancel();
      token.ThrowIfCancellationRequested();
      return Task.CompletedTask;
    };
    await cancelledCoordinator.RequestExitAsync();
    Check(cancelled.ExitCount == 0 && cancelled.Failure is null,
      "cancelling during shutdown does not exit or report a false failure");
  }

  private sealed class FakeExitFlow
  {
    public bool ActiveScene = true;
    public bool Busy;
    public SceneExitChoice PromptResult = SceneExitChoice.KeepPlayingInTray;
    public Task<SceneExitChoice>? Prompt;
    public Func<CancellationToken, Task>? Stop;
    public int PromptCount;
    public int StopCount;
    public int HideCount;
    public int ExitCount;
    public int BusyNoticeCount;
    public Exception? Failure;
    public List<string> Calls { get; } = new();

    public SceneExitCoordinator Create(CancellationToken cancellationToken = default) => new(
      hasActiveScene: () => ActiveScene,
      isBusy: () => Busy,
      promptAsync: async () =>
      {
        PromptCount++;
        Calls.Add("prompt");
        return Prompt is not null ? await Prompt : PromptResult;
      },
      stopSceneAsync: async token =>
      {
        StopCount++;
        Calls.Add("stop");
        if (Stop is not null)
        {
          await Stop(token);
        }
      },
      hideToTray: () =>
      {
        HideCount++;
        Calls.Add("hide");
      },
      exit: () =>
      {
        ExitCount++;
        Calls.Add("exit");
      },
      reportFailure: exception =>
      {
        Failure = exception;
        Calls.Add("failure");
      },
      reportBusy: () =>
      {
        BusyNoticeCount++;
        Calls.Add("busy");
      },
      lifetimeToken: cancellationToken);
  }

  private static void CreateDirectoryLinkForTest(string path, string target)
  {
    if (!OperatingSystem.IsWindows())
    {
      Directory.CreateSymbolicLink(path, target);
      return;
    }
    var startInfo = new ProcessStartInfo
    {
      FileName = Path.Combine(Environment.SystemDirectory, "cmd.exe"),
      Arguments = "/d /c mklink /J \"%DREAMSKIN_EXIT_LINK%\" \"%DREAMSKIN_EXIT_TARGET%\"",
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      UseShellExecute = false,
    };
    startInfo.Environment["DREAMSKIN_EXIT_LINK"] = path;
    startInfo.Environment["DREAMSKIN_EXIT_TARGET"] = target;
    using var process = Process.Start(startInfo) ?? throw new InvalidOperationException("Could not start mklink.");
    process.StandardOutput.ReadToEnd();
    process.StandardError.ReadToEnd();
    process.WaitForExit();
    Check(process.ExitCode == 0, "created isolated exit-pause junction fixture");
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