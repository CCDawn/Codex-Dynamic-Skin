using System.Globalization;

namespace CodexDreamSkin.Manager;

internal enum LanguagePreference
{
  System,
  English,
  Chinese,
}

internal static class ManagerLanguage
{
  private static readonly string StateRoot = Path.Combine(
    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CodexDreamSkin");
  public static LanguagePreference Selection { get; private set; } = ReadPreference(
    StateRoot, Environment.GetEnvironmentVariable("DREAMSKIN_LANG"));
  private static bool Chinese => UsesChinese(Selection, CultureInfo.CurrentUICulture);

  public static string EnvironmentValue => Chinese ? "zh-CN" : "en-US";
  public static string ProductName => Text("Codex 动态壁纸", "Codex Dynamic Skin");
  public static string Text(string chinese, string english) => Chinese ? chinese : english;

  public static string ThemeDisplayName(string? id, string name) =>
    id == "preset-arina-hashimoto" && name == "默认（无壁纸）"
      ? Text(name, "Default (no wallpaper)")
      : name;

  public static bool UsesChinese(LanguagePreference preference, CultureInfo culture) => preference switch
  {
    LanguagePreference.Chinese => true,
    LanguagePreference.English => false,
    _ => culture.TwoLetterISOLanguageName == "zh",
  };

  public static LanguagePreference ParseOverride(string? language)
  {
    var value = language?.Trim().ToLowerInvariant() ?? string.Empty;
    return value switch
    {
      "zh" or "chinese" => LanguagePreference.Chinese,
      "en" or "english" => LanguagePreference.English,
      _ when value.StartsWith("zh-", StringComparison.Ordinal) || value.StartsWith("zh_", StringComparison.Ordinal) => LanguagePreference.Chinese,
      _ when value.StartsWith("en-", StringComparison.Ordinal) || value.StartsWith("en_", StringComparison.Ordinal) => LanguagePreference.English,
      _ => LanguagePreference.System,
    };
  }

  public static LanguagePreference ReadPreference(string stateRoot, string? languageOverride)
  {
    var explicitPreference = ParseOverride(languageOverride);
    if (explicitPreference != LanguagePreference.System)
    {
      return explicitPreference;
    }

    try
    {
      var file = new FileInfo(Path.Combine(stateRoot, "language.txt"));
      if (file.Exists && file.Length <= 16 && (file.Attributes & FileAttributes.ReparsePoint) == 0)
      {
        return File.ReadAllText(file.FullName).Trim() switch
        {
          "zh-CN" => LanguagePreference.Chinese,
          "en-US" => LanguagePreference.English,
          _ => LanguagePreference.System,
        };
      }
    }
    catch (IOException) { }
    catch (UnauthorizedAccessException) { }
    return LanguagePreference.System;
  }

  public static void RefreshSelection(LanguagePreference preference) => Selection = preference;

  public static void SavePreference(string stateRoot, LanguagePreference preference)
  {
    var file = Path.Combine(stateRoot, "language.txt");
    if (preference == LanguagePreference.System && !Directory.Exists(stateRoot))
    {
      return;
    }

    var root = Directory.CreateDirectory(stateRoot);
    if ((root.Attributes & FileAttributes.ReparsePoint) != 0)
    {
      throw new IOException(Text("无法在重定向目录中保存语言设置。", "Language settings cannot be saved in a redirected folder."));
    }

    if (preference == LanguagePreference.System)
    {
      File.Delete(file);
      return;
    }

    var temporary = Path.Combine(stateRoot, $".language.{Guid.NewGuid():N}.tmp");
    try
    {
      File.WriteAllText(temporary, preference == LanguagePreference.Chinese ? "zh-CN\n" : "en-US\n");
      File.Move(temporary, file, overwrite: true);
    }
    finally
    {
      File.Delete(temporary);
    }
  }
}
