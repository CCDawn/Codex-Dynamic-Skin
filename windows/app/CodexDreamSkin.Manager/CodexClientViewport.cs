using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace CodexDreamSkin.Manager;

internal static class CodexClientViewport
{
  private const string PackageName = "OpenAI.Codex";
  private const string PublisherId = "2p2nqsd0c76g0";

  public static Size Find()
  {
    var largest = Size.Empty;
    foreach (var process in Process.GetProcessesByName("ChatGPT"))
    {
      using (process)
      {
        try
        {
          var window = process.MainWindowHandle;
          if (window == IntPtr.Zero || IsIconic(window) ||
              !GetClientRect(window, out var client) || !IsCodexProcess(process.Id))
          {
            continue;
          }
          var size = new Size(client.Right - client.Left, client.Bottom - client.Top);
          if (size.Width > 0 && size.Height > 0 && (long)size.Width * size.Height > (long)largest.Width * largest.Height)
          {
            largest = size;
          }
        }
        catch (Exception exception) when (exception is InvalidOperationException or Win32Exception)
        {
          // The process can exit while enumerating windows.
        }
      }
    }
    return largest;
  }

  private static bool IsCodexProcess(int processId)
  {
    const int queryLimitedInformation = 0x1000;
    using var process = OpenProcess(queryLimitedInformation, false, processId);
    if (process.IsInvalid)
    {
      return false;
    }
    var family = new StringBuilder(128);
    var length = (uint)family.Capacity;
    var result = GetPackageFamilyName(process, ref length, family);
    if (result == 0)
    {
      return family.ToString().Equals($"{PackageName}_{PublisherId}", StringComparison.OrdinalIgnoreCase);
    }

    // Directly launched Store executables can run without a package identity.
    const int noPackageIdentity = 15700;
    var imagePath = new StringBuilder(1024);
    length = (uint)imagePath.Capacity;
    return result == noPackageIdentity && QueryFullProcessImageName(process, 0, imagePath, ref length) &&
      IsCodexStoreExecutable(imagePath.ToString());
  }

  private static bool IsCodexStoreExecutable(string path)
  {
    var appDirectory = Path.GetDirectoryName(path);
    var packageDirectory = Path.GetDirectoryName(appDirectory);
    var packageName = Path.GetFileName(packageDirectory);
    var windowsApps = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "WindowsApps");
    return string.Equals(Path.GetFileName(path), "ChatGPT.exe", StringComparison.OrdinalIgnoreCase) &&
      string.Equals(Path.GetFileName(appDirectory), "app", StringComparison.OrdinalIgnoreCase) &&
      string.Equals(Path.GetDirectoryName(packageDirectory), windowsApps, StringComparison.OrdinalIgnoreCase) &&
      packageName is not null && packageName.StartsWith($"{PackageName}_", StringComparison.OrdinalIgnoreCase) &&
      packageName.EndsWith($"_{PublisherId}", StringComparison.OrdinalIgnoreCase);
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct ClientRect
  {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [DllImport("kernel32.dll", ExactSpelling = true)]
  private static extern SafeProcessHandle OpenProcess(int access, [MarshalAs(UnmanagedType.Bool)] bool inherit, int id);

  [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
  private static extern int GetPackageFamilyName(SafeProcessHandle process, ref uint length, StringBuilder family);

  [DllImport("kernel32.dll", EntryPoint = "QueryFullProcessImageNameW", CharSet = CharSet.Unicode)]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool QueryFullProcessImageName(
    SafeProcessHandle process, int flags, StringBuilder path, ref uint length);

  [DllImport("user32.dll", ExactSpelling = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool IsIconic(IntPtr window);

  [DllImport("user32.dll", ExactSpelling = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool GetClientRect(IntPtr window, out ClientRect client);
}
