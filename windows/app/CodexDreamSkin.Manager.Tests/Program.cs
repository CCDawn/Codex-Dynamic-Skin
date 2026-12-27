using System.Diagnostics;
using System.Globalization;
using CodexDreamSkin.Manager;

if (ScenePreviewTests.RunSidecarFixture())
{
  return;
}

var fixture = Directory.CreateTempSubdirectory("dreamskin-workshop-tests-");
try
{
  var languageRoot = Path.Combine(fixture.FullName, "language");
  var english = CultureInfo.GetCultureInfo("en-US");
  var chinese = CultureInfo.GetCultureInfo("zh-CN");
  var french = CultureInfo.GetCultureInfo("fr-FR");
  var system = ManagerLanguage.ReadPreference(languageRoot, null);
  Check(system == LanguagePreference.System && ManagerLanguage.UsesChinese(system, chinese) &&
    !ManagerLanguage.UsesChinese(system, english) && !ManagerLanguage.UsesChinese(system, french),
    "the default follows the Windows display language and falls back to English");
  ManagerLanguage.SavePreference(languageRoot, LanguagePreference.English);
  var saved = ManagerLanguage.ReadPreference(languageRoot, null);
  Check(saved == LanguagePreference.English && !ManagerLanguage.UsesChinese(saved, chinese),
    "the English selection is saved independently of the Windows display language");
  var forced = ManagerLanguage.ReadPreference(languageRoot, " zh-TW ");
  Check(forced == LanguagePreference.Chinese && ManagerLanguage.UsesChinese(forced, english),
    "the existing environment override takes precedence over the saved preference");
  ManagerLanguage.SavePreference(languageRoot, LanguagePreference.Chinese);
  Check(ManagerLanguage.ReadPreference(languageRoot, null) == LanguagePreference.Chinese &&
    File.ReadAllText(Path.Combine(languageRoot, "language.txt")).Trim() == "zh-CN",
    "switching to Chinese updates the preference shared with the PowerShell tray");
  ManagerLanguage.SavePreference(languageRoot, LanguagePreference.System);
  Check(ManagerLanguage.ReadPreference(languageRoot, null) == LanguagePreference.System &&
    !File.Exists(Path.Combine(languageRoot, "language.txt")),
    "switching back to System removes the override");

  var previousLanguage = ManagerLanguage.Selection;
  try
  {
    const string builtInTheme = "preset-arina-hashimoto";
    const string defaultName = "默认（无壁纸）";
    ManagerLanguage.RefreshSelection(LanguagePreference.English);
    Check(ManagerLanguage.ThemeDisplayName(builtInTheme, defaultName) == "Default (no wallpaper)" &&
      ManagerLanguage.ThemeDisplayName("user-theme", defaultName) == defaultName &&
      ManagerLanguage.ThemeDisplayName(builtInTheme, "重命名的主题") == "重命名的主题",
      "only the original built-in theme name is localized");
    ManagerLanguage.RefreshSelection(LanguagePreference.Chinese);
    Check(ManagerLanguage.ThemeDisplayName(builtInTheme, defaultName) == defaultName,
      "the built-in theme retains its Chinese label in Chinese mode");
  }
  finally
  {
    ManagerLanguage.RefreshSelection(previousLanguage);
  }

  var workshopRoot = Path.Combine(fixture.FullName, "steamapps", "workshop", "content", "431960");
  var video = Reference("1001", Path.Combine("videos", "wallpaper.mp4"), "Workshop Video");
  var scene = Reference("1002", "scene.pkg", "Workshop Scene");
  var imports = new List<WallpaperEngineReference> { video, scene };
  var videoPath = WriteFixture(video);
  WriteFixture(scene);

  Check(Resolve(imports, out var changed).Count == 2 && !changed, "online imports resolve");
  var offlineRoot = Path.Combine(fixture.FullName, "offline");
  Directory.Move(workshopRoot, offlineRoot);
  Check(Resolve(imports, out changed).Count == 0 && !changed && imports.SequenceEqual([video, scene]),
    "an offline Workshop hides cards without removing the imports");
  Directory.Move(offlineRoot, workshopRoot);
  var restored = Resolve(imports, out changed, "workshop");
  Check(!changed && restored.Count == 2 &&
    restored.Any(item => item.Kind == WallpaperKind.Video && item.WallpaperEngineReference == video) &&
    restored.Any(item => item.Kind == WallpaperKind.Scene && item.WallpaperEngineReference == scene),
    "restoring the Workshop brings back both original cards");
  Check(Resolve(imports, out changed, "scene").Single().WallpaperEngineReference == scene && !changed &&
    imports.SequenceEqual([video, scene]), "search preserves imports");

  File.Delete(videoPath);
  Check(Resolve(imports, out changed).Single().WallpaperEngineReference == scene && !changed &&
    imports.SequenceEqual([video, scene]), "a missing individual download stays imported");
  WriteFixture(video);
  Check(Resolve(imports, out changed).Count == 2 && !changed, "a redownload restores its card");

  Directory.Move(workshopRoot, offlineRoot);
  var wrongRoot = Reference("1003", "wallpaper.webm", "Wrong root");
  wrongRoot.WorkshopRoot = Path.Combine(fixture.FullName, "not-steamapps", "workshop", "content", "431960");
  var invalidRoot = Reference("1003", "wallpaper.webm", "Invalid path");
  invalidRoot.WorkshopRoot += "\0";
  imports.AddRange([
    wrongRoot,
    invalidRoot,
    Reference("bad-id", "wallpaper.webm", "Invalid ID"),
    Reference("1003", Path.Combine("..", "outside.mp4"), "Traversal"),
    Reference("1003", videoPath, "Absolute media"),
    Reference("1003", "bad?.mp4", "Invalid file name"),
    Reference("1003", "wallpaper.mp4:extra.mp4", "Alternate data stream"),
    Reference("1003", "preview.png", "Unsupported media"),
    null!,
  ]);
  Check(Resolve(imports, out changed).Count == 0 && changed && imports.SequenceEqual([video, scene]),
    "invalid references are pruned even while the legitimate Workshop is offline");
  Check(Resolve(imports, out changed).Count == 0 && !changed,
    "repeated offline refreshes leave the retained imports unchanged");
  Directory.Move(offlineRoot, workshopRoot);

  var directoryMedia = Reference("1003", "wallpaper.webm", "Directory");
  Directory.CreateDirectory(Path.Combine(workshopRoot, directoryMedia.WorkshopId, directoryMedia.RelativePath));
  imports.Add(directoryMedia);
  Check(Resolve(imports, out changed).Count == 2 && changed && imports.SequenceEqual([video, scene]),
    "a directory cannot be registered as a media file");

  var outsideDirectory = Directory.CreateDirectory(Path.Combine(fixture.FullName, "outside"));
  File.WriteAllText(Path.Combine(outsideDirectory.FullName, "wallpaper.webm"), "fixture");
  var redirected = Reference("1004", "wallpaper.webm", "Redirected");
  var projectDirectory = Path.Combine(workshopRoot, redirected.WorkshopId);
  CreateDirectoryLink(projectDirectory, outsideDirectory.FullName);
  try
  {
    imports.Add(redirected);
    Check(Resolve(imports, out changed).Count == 2 && changed && imports.SequenceEqual([video, scene]),
      "a redirected project directory is pruned");
    var missingRedirected = Reference("1004", "missing.webm", "Redirected missing");
    imports.Add(missingRedirected);
    Check(Resolve(imports, out changed).Count == 2 && changed && imports.SequenceEqual([video, scene]),
      "a missing leaf does not hide a redirected project directory");
  }
  finally
  {
    Directory.Delete(projectDirectory);
  }

  WallpaperEngineReference Reference(string id, string relativePath, string name) => new()
  {
    WorkshopId = id,
    WorkshopRoot = workshopRoot,
    RelativePath = relativePath,
    Name = name,
  };

  string WriteFixture(WallpaperEngineReference reference)
  {
    var path = Path.Combine(reference.WorkshopRoot, reference.WorkshopId, reference.RelativePath);
    Directory.CreateDirectory(Path.GetDirectoryName(path)!);
    File.WriteAllText(path, "fixture");
    return path;
  }
}
finally
{
  fixture.Delete(recursive: true);
}

CoverTests.Run(CreateDirectoryLink);
LayoutTests.Run();
SceneExitTests.Run();
PerformanceModeTests.Run();
PlaybackStatusTests.Run();
WallpaperCatalogTests.Run();
StatusRefreshTests.Run();
ManagerUiTests.Run();
SceneStreamResolutionTests.Run();
SceneStreamHostTests.Run();
ScenePreviewTests.Run();

static IReadOnlyList<WallpaperItem> Resolve(
  List<WallpaperEngineReference> imports, out bool changed, string? search = null) =>
  WallpaperEngineReferenceCatalog.ResolveAndPrune(imports, search, out changed);

static void Check(bool condition, string message)
{
  if (!condition)
  {
    throw new InvalidOperationException(message);
  }
  Console.WriteLine($"PASS {message}");
}

static void CreateDirectoryLink(string path, string target)
{
  // Junctions exercise reparse-point rejection without granting symlink privileges.
  var startInfo = new ProcessStartInfo
  {
    FileName = Path.Combine(Environment.SystemDirectory, "cmd.exe"),
    Arguments = "/d /c mklink /J \"%DREAMSKIN_TEST_JUNCTION%\" \"%DREAMSKIN_TEST_TARGET%\"",
    RedirectStandardOutput = true,
    UseShellExecute = false,
  };
  startInfo.Environment["DREAMSKIN_TEST_JUNCTION"] = path;
  startInfo.Environment["DREAMSKIN_TEST_TARGET"] = target;
  using var process = Process.Start(startInfo) ?? throw new InvalidOperationException("Could not start mklink.");
  process.StandardOutput.ReadToEnd();
  process.WaitForExit();
  Check(process.ExitCode == 0, "created isolated junction fixture");
}
