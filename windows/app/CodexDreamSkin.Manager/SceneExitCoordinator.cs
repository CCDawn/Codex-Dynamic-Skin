namespace CodexDreamSkin.Manager;

internal sealed class SceneExitCoordinator
{
  private readonly Func<bool> _hasActiveScene;
  private readonly Func<bool> _isBusy;
  private readonly Func<Task<SceneExitChoice>> _promptAsync;
  private readonly Func<CancellationToken, Task> _stopSceneAsync;
  private readonly Action _hideToTray;
  private readonly Action _exit;
  private readonly Action<Exception> _reportFailure;
  private readonly Action _reportBusy;
  private readonly CancellationToken _lifetimeToken;
  private bool _inProgress;

  public SceneExitCoordinator(
    Func<bool> hasActiveScene,
    Func<bool> isBusy,
    Func<Task<SceneExitChoice>> promptAsync,
    Func<CancellationToken, Task> stopSceneAsync,
    Action hideToTray,
    Action exit,
    Action<Exception> reportFailure,
    Action reportBusy,
    CancellationToken lifetimeToken)
  {
    _hasActiveScene = hasActiveScene;
    _isBusy = isBusy;
    _promptAsync = promptAsync;
    _stopSceneAsync = stopSceneAsync;
    _hideToTray = hideToTray;
    _exit = exit;
    _reportFailure = reportFailure;
    _reportBusy = reportBusy;
    _lifetimeToken = lifetimeToken;
  }

  public bool IsExitInProgress => _inProgress;

  public async Task RequestExitAsync()
  {
    if (_inProgress)
    {
      return;
    }
    if (!_hasActiveScene())
    {
      // Without a live scene, keep the original immediate exit behavior even
      // while another non-scene operation is still running.
      _exit();
      return;
    }
    if (_isBusy())
    {
      _reportBusy();
      return;
    }

    _inProgress = true;
    try
    {
      SceneExitChoice choice;
      try
      {
        choice = await _promptAsync();
      }
      catch (Exception exception)
      {
        _reportFailure(exception);
        return;
      }
      if (choice != SceneExitChoice.ExitAndPauseScene)
      {
        _hideToTray();
        return;
      }
      try
      {
        await _stopSceneAsync(_lifetimeToken);
      }
      catch (OperationCanceledException) when (_lifetimeToken.IsCancellationRequested)
      {
        return;
      }
      catch (Exception exception)
      {
        _reportFailure(exception);
        return;
      }
      _exit();
    }
    finally
    {
      _inProgress = false;
    }
  }
}