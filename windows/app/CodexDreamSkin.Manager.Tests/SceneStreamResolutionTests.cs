using System.Text;
using System.Text.Json;
using CodexDreamSkin.Manager;

internal static class SceneStreamResolutionTests
{
  private const string Fallback = "1280x720";

  public static void Run()
  {
    var fixture = Directory.CreateTempSubdirectory("dreamskin-scene-resolution-");
    try
    {
      var packagePath = Path.Combine(fixture.FullName, "scene.pkg");
      CheckCanvas("PKGV0019", 576, 896, "576x896", "original portrait resolution");
      CheckCanvas("PKGV0001", 5120, 1440, "1280x360", "legacy ultrawide scene");
      CheckCanvas("PKGV0023", 1080, 1920, "720x1280", "portrait encoding budget");
      CheckCanvas("PKGV0023", 3840, 2160, Fallback, "existing 16:9 encoding dimensions");
      CheckCanvas("PKGV0013", 1600, 1200, "960x720", "4:3 source ratio");
      CheckCanvas("PKGV0021", 960, 960, "720x720", "square source ratio");
      CheckCanvas("PKGV0019", 575, 897, "576x896", "even encoder dimensions");
      CheckCanvas("PKGV0019", 0, 896, Fallback, "invalid dimensions");
      CheckCanvas("PKGS0000", 576, 896, Fallback, "unrecognized package layout");

      WritePackage(packagePath, "PKGV0019", ("scene.json", "{\"general\":[]}"));
      Check(packagePath, Fallback, "unknown scene canvas");
      WritePackage(packagePath, "PKGV0019", ("scene.json", "{"));
      Check(packagePath, Fallback, "invalid scene document");
      WritePackage(packagePath, "PKGV0019", ("folder/scene.json", SceneJson(576, 896)));
      Check(packagePath, Fallback, "lookup only reads the root scene entry");
      WritePackage(packagePath, "PKGV0019", ("scene.json", SceneJson(576, 896)), ("scene.json", SceneJson(200, 400)));
      Check(packagePath, Fallback, "ambiguous scene entry");
      WritePackage(packagePath, "PKGV0019", ("scene.json", SceneJson(576, 896)));
      using (var incomplete = File.OpenWrite(packagePath))
      {
        incomplete.SetLength(incomplete.Length - 1);
      }
      Check(packagePath, Fallback, "scene entry extends beyond the package");
      File.WriteAllBytes(packagePath, [8, 0, 0, 0, (byte)'P']);
      Check(packagePath, Fallback, "truncated package header");
      File.Delete(packagePath);
      Check(packagePath, Fallback, "missing package metadata");

      void CheckCanvas(string version, int width, int height, string expected, string scenario)
      {
        // Real Workshop packages store byte-sized names and offsets relative to
        // the complete index, with scene.json often between unrelated entries.
        WritePackage(packagePath, version,
          ("models/洛琪希.json", "{}"), ("scene.json", SceneJson(width, height)), ("effects/waves.json", "{}"));
        Check(packagePath, expected, scenario);
      }
    }
    finally
    {
      fixture.Delete(recursive: true);
    }
  }

  private static string SceneJson(int width, int height) =>
    JsonSerializer.Serialize(new { general = new { orthogonalprojection = new { width, height } } });

  private static void WritePackage(string path, string version, params (string Name, string Content)[] entries)
  {
    using var writer = new BinaryWriter(File.Create(path));
    var versionBytes = Encoding.ASCII.GetBytes(version);
    writer.Write(versionBytes.Length);
    writer.Write(versionBytes);
    writer.Write(entries.Length);
    var payloads = entries.Select(entry => Encoding.UTF8.GetBytes(entry.Content)).ToArray();
    var offset = 0;
    for (var index = 0; index < entries.Length; index++)
    {
      var name = Encoding.UTF8.GetBytes(entries[index].Name);
      writer.Write(name.Length);
      writer.Write(name);
      writer.Write(offset);
      writer.Write(payloads[index].Length);
      offset += payloads[index].Length;
    }
    foreach (var payload in payloads)
    {
      writer.Write(payload);
    }
  }

  private static void Check(string packagePath, string expected, string scenario)
  {
    var actual = SceneStreamResolution.ForPackage(packagePath);
    if (actual != expected)
    {
      throw new InvalidOperationException($"{scenario}: expected {expected}, got {actual}.");
    }
    Console.WriteLine($"PASS scene resolution: {scenario} ({actual})");
  }
}
