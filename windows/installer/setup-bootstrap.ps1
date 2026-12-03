[CmdletBinding()]
param(
  [switch]$Install,
  [switch]$LaunchTray,
  [switch]$ShowWindow,
  [switch]$Uninstall,
  [switch]$Silent,
  [ValidateSet('en-US', 'zh-CN')][string]$SetupLanguage
)

$ErrorActionPreference = 'Stop'
$payloadRoot = Join-Path $PSScriptRoot 'payload'
$payloadScripts = Join-Path $payloadRoot 'scripts'
$commonPath = Join-Path $payloadScripts 'common-windows.ps1'
$themePath = Join-Path $payloadScripts 'theme-windows.ps1'
$localizationPath = Join-Path $payloadScripts 'localization-windows.ps1'
$stateRoot = Join-Path $env:LOCALAPPDATA 'CodexDreamSkin'
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'Codex 动态壁纸.lnk'
$legacyStartupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'Codex Dream Skin.lnk'
$managerMaintenance = $null

$bootstrapLanguage = if ($SetupLanguage) {
  $SetupLanguage
} elseif ([System.Globalization.CultureInfo]::CurrentUICulture.Name -match '^zh(?:-|$)') {
  'zh-CN'
} else {
  'en-US'
}

$bootstrapMessages = @{
  'en-US' = @{
    Title = 'Codex Dynamic Skin'
    SetupTitle = 'Codex Dynamic Skin Setup'
    CloseCodex = 'Close Codex before installing or updating Codex Dynamic Skin.'
    RetrySetup = 'Codex is currently running. Close it, then click Retry to continue setup.'
    SetupCancelled = 'Setup was cancelled because Codex is still running.'
    InvalidAction = 'Choose exactly one installer bootstrap action.'
    IncompletePayload = 'The installer payload is incomplete. Download Setup.exe again.'
    MissingRestoreEngine = 'The installed restore engine is missing. Reinstall Codex Dynamic Skin, then uninstall again so Codex can be restored safely.'
    MissingNode = 'The installer payload is missing its bundled Node.js runtime. Download Setup.exe again.'
    InvalidPayloadVersion = 'The installer payload version is invalid ({0}). Download Setup.exe again.'
    NewerVersionInstalled = 'A newer Codex Dynamic Skin v{0} is already installed. Download that version or newer instead of downgrading to v{1}.'
    IncompleteRuntime = 'Runtime installation did not commit a complete managed engine.'
    MissingManager = 'The wallpaper manager is missing. Reinstall Codex Dynamic Skin.'
  }
  'zh-CN' = @{
    Title = 'Codex 动态壁纸'
    SetupTitle = 'Codex 动态壁纸安装程序'
    CloseCodex = '请先关闭 Codex，再安装或更新 Codex 动态壁纸。'
    RetrySetup = 'Codex 正在运行。请先关闭 Codex，再点击“重试”继续安装。'
    SetupCancelled = 'Codex 仍在运行，安装已取消。'
    InvalidAction = '只能选择一项安装程序操作。'
    IncompletePayload = '安装包不完整。请重新下载 Setup.exe。'
    MissingRestoreEngine = '缺少已安装的恢复引擎。请重新安装 Codex 动态壁纸后再卸载，以便安全恢复 Codex。'
    MissingNode = '安装包缺少内置的 Node.js 运行时。请重新下载 Setup.exe。'
    InvalidPayloadVersion = '安装包版本无效（{0}）。请重新下载 Setup.exe。'
    NewerVersionInstalled = '已安装较新的 Codex 动态壁纸 v{0}。请下载该版本或更新版本，避免降级到 v{1}。'
    IncompleteRuntime = '运行时安装未能写入完整的受管引擎。'
    MissingManager = '缺少壁纸管理器。请重新安装 Codex 动态壁纸。'
  }
}

function Show-DreamSkinBootstrapMessage {
  param(
    [Parameter(Mandatory = $true)][string]$Message,
    [ValidateSet('Info', 'Error')][string]$Kind = 'Info'
  )
  if ($Silent) { return }
  Add-Type -AssemblyName System.Windows.Forms
  $icon = if ($Kind -eq 'Error') {
    [System.Windows.Forms.MessageBoxIcon]::Error
  } else {
    [System.Windows.Forms.MessageBoxIcon]::Information
  }
  [void][System.Windows.Forms.MessageBox]::Show(
    $Message,
    $bootstrapMessages[$bootstrapLanguage].Title,
    [System.Windows.Forms.MessageBoxButtons]::OK,
    $icon
  )
}

function Wait-DreamSkinCodexClosedForSetup {
  while ($true) {
    $registered = @(Get-DreamSkinRegisteredCodexInstalls)
    $running = @($registered | Where-Object { (Get-DreamSkinCodexProcesses -Codex $_).Count -gt 0 })
    if ($running.Count -eq 0) { return }
    if ($Silent) { throw $bootstrapMessages[$bootstrapLanguage].CloseCodex }
    Add-Type -AssemblyName System.Windows.Forms
    $choice = [System.Windows.Forms.MessageBox]::Show(
      $bootstrapMessages[$bootstrapLanguage].RetrySetup,
      $bootstrapMessages[$bootstrapLanguage].SetupTitle,
      [System.Windows.Forms.MessageBoxButtons]::RetryCancel,
      [System.Windows.Forms.MessageBoxIcon]::Information
    )
    if ($choice -ne [System.Windows.Forms.DialogResult]::Retry) {
      throw $bootstrapMessages[$bootstrapLanguage].SetupCancelled
    }
  }
}

try {
  if (-not $SetupLanguage -and (Test-Path -LiteralPath $localizationPath -PathType Leaf)) {
    . $localizationPath
    $bootstrapLanguage = Resolve-DreamSkinLanguage -StateRoot $stateRoot
  }
  if ($Install -and ($LaunchTray -or $Uninstall)) {
    throw $bootstrapMessages[$bootstrapLanguage].InvalidAction
  }
  if (-not (Test-Path -LiteralPath $commonPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $themePath -PathType Leaf)) {
    throw $bootstrapMessages[$bootstrapLanguage].IncompletePayload
  }
  . $commonPath
  . $themePath

  $engine = Get-DreamSkinRuntimeEnginePaths -StateRoot $stateRoot
  if ($Uninstall) {
    Stop-DreamSkinTrayProcess -ScriptPaths @($engine.Tray) -RequireStopped
    Stop-DreamSkinThemeManagerProcess -StateRoot $stateRoot
    $managerMaintenance = Enter-DreamSkinThemeManagerMaintenance
    $restoreRequired = (Test-Path -LiteralPath $engine.Root -PathType Container) -or
      (Test-Path -LiteralPath (Join-Path $stateRoot 'config.before-dream-skin.toml') -PathType Leaf)
    if ($restoreRequired -and -not (Test-Path -LiteralPath $engine.Restore -PathType Leaf)) {
      throw $bootstrapMessages[$bootstrapLanguage].MissingRestoreEngine
    }
    if ($restoreRequired) {
      $restoreParameters = @{
        Uninstall = $true
        ForceRestart = $true
        NoRelaunch = $true
      }
      if (Test-Path -LiteralPath (Join-Path $stateRoot 'config.before-dream-skin.toml') -PathType Leaf) {
        $restoreParameters.RestoreBaseTheme = $true
      }
      & $engine.Restore @restoreParameters
    }
    if (Test-Path -LiteralPath $engine.Root -PathType Container) {
      Remove-DreamSkinRuntimeTree -Path $engine.Root -StateRoot $stateRoot
    }
    Remove-Item -LiteralPath $startupShortcut -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $legacyStartupShortcut -Force -ErrorAction SilentlyContinue
    exit 0
  }

  $payloadNode = Join-Path $payloadRoot 'runtime\node\node.exe'
  $payloadNodeLicense = Join-Path $payloadRoot 'runtime\node\LICENSE'
  if (-not (Test-Path -LiteralPath $payloadNode -PathType Leaf) -or
    -not (Test-Path -LiteralPath $payloadNodeLicense -PathType Leaf)) {
    throw $bootstrapMessages[$bootstrapLanguage].MissingNode
  }
  $payloadVersion = ([System.IO.File]::ReadAllText((Join-Path $payloadRoot 'VERSION'))).Trim()
  if ($payloadVersion -cnotmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$') {
    throw ($bootstrapMessages[$bootstrapLanguage].InvalidPayloadVersion -f $payloadVersion)
  }
  $installedVersion = if (Test-Path -LiteralPath $engine.Version -PathType Leaf) {
    ([System.IO.File]::ReadAllText($engine.Version)).Trim()
  } else { '' }
  if ($installedVersion -cmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' -and
    ([version]$installedVersion) -gt ([version]$payloadVersion)) {
    throw ($bootstrapMessages[$bootstrapLanguage].NewerVersionInstalled -f $installedVersion, $payloadVersion)
  }
  $backupExists = Test-Path -LiteralPath (Join-Path $stateRoot 'config.before-dream-skin.toml') -PathType Leaf
  $requiredEngineFiles = @(
    'VERSION',
    'assets\codex-dream-skin.ico',
    'assets\blank.png',
    'assets\default-preset.jpg',
    'assets\dream-skin.css',
    'assets\renderer-inject.js',
    'assets\safe-css-policy.json',
    'assets\safe-css-validator.mjs',
    'assets\selectors.json',
    'assets\theme-package-validator.mjs',
    'assets\theme.json',
    'presets\preset-gothic-void-crusade\background.jpg',
    'presets\preset-gothic-void-crusade\theme.json',
    'scripts\apply-community-theme.ps1',
    'scripts\check-update.ps1',
    'scripts\common-windows.ps1',
    'scripts\config-utf8.ps1',
    'scripts\image-metadata.mjs',
    'scripts\injector.mjs',
    'scripts\install-dream-skin.ps1',
    'scripts\localization-windows.ps1',
    'scripts\restore-dream-skin.ps1',
    'scripts\start-dream-skin.ps1',
    'scripts\theme-windows.ps1',
    'assets\theme-manager\DreamSkin.ThemeManager.exe',
    'scripts\tray-dream-skin.ps1',
    'scripts\validate-safe-css-file.mjs',
    'scripts\verify-dream-skin.ps1',
    'runtime\node\node.exe',
    'runtime\node\LICENSE'
  )
  $missingEngineFiles = @($requiredEngineFiles | Where-Object {
    -not (Test-Path -LiteralPath (Join-Path $engine.Root $_) -PathType Leaf)
  })
  $engineComplete = $missingEngineFiles.Count -eq 0
  $needsInstall = $Install -or $payloadVersion -cne $installedVersion -or
    -not $backupExists -or -not $engineComplete

  if ($needsInstall) {
    Wait-DreamSkinCodexClosedForSetup
    Stop-DreamSkinTrayProcess -ScriptPaths @($engine.Tray) -RequireStopped
    # Close before install acquires Operation: FormClosing must be able to
    # acquire that lock itself to save a pending transparency adjustment.
    Stop-DreamSkinThemeManagerProcess -StateRoot $stateRoot
    & (Join-Path $payloadScripts 'install-dream-skin.ps1') -NoShortcuts
    $engine = Get-DreamSkinRuntimeEnginePaths -StateRoot $stateRoot
    $committedVersion = if (Test-Path -LiteralPath $engine.Version -PathType Leaf) {
      ([System.IO.File]::ReadAllText($engine.Version)).Trim()
    } else { '' }
    $missingEngineFiles = @($requiredEngineFiles | Where-Object {
      -not (Test-Path -LiteralPath (Join-Path $engine.Root $_) -PathType Leaf)
    })
    if ($committedVersion -cne $payloadVersion -or $missingEngineFiles.Count -gt 0 -or
      -not (Test-Path -LiteralPath (Join-Path $stateRoot 'config.before-dream-skin.toml') -PathType Leaf)) {
      throw $bootstrapMessages[$bootstrapLanguage].IncompleteRuntime
    }
  }

  if ($LaunchTray) {
    $managerPath = Join-Path $payloadRoot 'CodexDreamSkinManager.exe'
    if (-not (Test-Path -LiteralPath $managerPath -PathType Leaf)) {
      throw $bootstrapMessages[$bootstrapLanguage].MissingManager
    }
    if ($ShowWindow) {
      Start-Process -FilePath $managerPath | Out-Null
    } else {
      Start-Process -FilePath $managerPath -ArgumentList '--minimized' | Out-Null
    }
  }
} catch {
  Show-DreamSkinBootstrapMessage -Message $_.Exception.Message -Kind Error
  Write-Error $_
  exit 1
} finally {
  if ($null -ne $managerMaintenance) {
    $managerMaintenance.ReleaseMutex()
    $managerMaintenance.Dispose()
  }
}
