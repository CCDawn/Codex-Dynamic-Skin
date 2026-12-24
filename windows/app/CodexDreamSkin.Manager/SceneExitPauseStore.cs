using System.Globalization;
using System.Text;

namespace CodexDreamSkin.Manager;

internal sealed class SceneExitPauseStore
{
  private const string MarkerFileName = "manager-exit-pause";
  private const int MaxMarkerLength = 32;
  private readonly string _stateRoot;

  public SceneExitPauseStore(string stateRoot)
  {
    _stateRoot = stateRoot;
    PauseFilePath = Path.Combine(stateRoot, "paused");
    MarkerFilePath = Path.Combine(stateRoot, MarkerFileName);
  }

  public string PauseFilePath { get; }
  public string MarkerFilePath { get; }

  public void RecordCurrentPause()
  {
    if (!HasSafeStateRoot())
    {
      throw new IOException(ManagerLanguage.Text(
        "状态目录不可用或为重定向目录，无法记录退出时的场景暂停。",
        "The state folder is unavailable or redirected; the scene pause for exit could not be recorded."));
    }
    var pause = new FileInfo(PauseFilePath);
    if (!pause.Exists || pause.Length == 0 || (pause.Attributes & FileAttributes.ReparsePoint) != 0)
    {
      throw new IOException(ManagerLanguage.Text(
        "未找到安全的暂停标记，无法记录退出时的场景暂停。",
        "A safe pause marker was not found; the scene pause for exit could not be recorded."));
    }
    var recorded = pause.LastWriteTimeUtc.Ticks.ToString(CultureInfo.InvariantCulture);
    var temporary = MarkerFilePath + "." + Guid.NewGuid().ToString("N") + ".tmp";
    try
    {
      File.WriteAllText(temporary, recorded, new UTF8Encoding(false));
      File.Move(temporary, MarkerFilePath, true);
    }
    finally
    {
      if (File.Exists(temporary))
      {
        try
        {
          File.Delete(temporary);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
      }
    }
  }

  public bool MatchesCurrentPause()
  {
    try
    {
      if (!HasSafeStateRoot())
      {
        return false;
      }
      var marker = new FileInfo(MarkerFilePath);
      var pause = new FileInfo(PauseFilePath);
      if (!marker.Exists || !pause.Exists ||
          marker.Length is < 1 or > MaxMarkerLength || pause.Length == 0 ||
          (marker.Attributes & FileAttributes.ReparsePoint) != 0 ||
          (pause.Attributes & FileAttributes.ReparsePoint) != 0)
      {
        return false;
      }
      string recorded;
      using (var stream = new FileStream(
        MarkerFilePath,
        FileMode.Open,
        FileAccess.Read,
        FileShare.ReadWrite | FileShare.Delete))
      {
        var buffer = new byte[MaxMarkerLength + 1];
        var read = stream.ReadAtLeast(buffer, buffer.Length, throwOnEndOfStream: false);
        if (read < 1 || read > MaxMarkerLength)
        {
          return false;
        }
        recorded = Encoding.UTF8.GetString(buffer, 0, read).Trim();
      }
      if (recorded.Length is < 1 or > MaxMarkerLength)
      {
        return false;
      }
      var current = pause.LastWriteTimeUtc.Ticks.ToString(CultureInfo.InvariantCulture);
      return string.Equals(recorded, current, StringComparison.Ordinal);
    }
    catch (IOException)
    {
      return false;
    }
    catch (UnauthorizedAccessException)
    {
      return false;
    }
  }

  private bool HasSafeStateRoot()
  {
    try
    {
      var root = new DirectoryInfo(_stateRoot);
      return root.Exists && (root.Attributes & FileAttributes.ReparsePoint) == 0;
    }
    catch (IOException)
    {
      return false;
    }
    catch (UnauthorizedAccessException)
    {
      return false;
    }
  }

  public void Clear()
  {
    try
    {
      if (HasSafeStateRoot())
      {
        File.Delete(MarkerFilePath);
      }
    }
    catch (IOException)
    {
    }
    catch (UnauthorizedAccessException)
    {
    }
  }
}