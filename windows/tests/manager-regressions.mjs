// CI passes one shell per matrix job. Release must exercise both before packaging.
import { execFileSync } from "node:child_process";

const supported = ["powershell.exe", "pwsh.exe"];
const shells = process.argv.length > 2 ? process.argv.slice(2) : supported;
if (shells.some(name => !supported.includes(name))) throw new Error("Unexpected Windows shell");

const run = (command, args) => execFileSync(command, args, { stdio: "inherit" });
run("dotnet", ["run", "--configuration", "Release", "--project",
  "windows/app/CodexDreamSkin.Manager.Tests/CodexDreamSkin.Manager.Tests.csproj"]);
for (const shell of shells) {
  run(process.execPath, ["windows/tests/saved-scene.windows.mjs", shell]);
  run(process.execPath, ["windows/tests/wallpaper-framing.windows.mjs", shell]);
}
