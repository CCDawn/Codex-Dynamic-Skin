[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$script:passes = 0
$root = Join-Path ([System.IO.Path]::GetTempPath()) ('dreamskin-performance-mode-' + [guid]::NewGuid().ToString('N'))
$utf8 = [System.Text.UTF8Encoding]::new($false)
$minimalMp4 = [byte[]]@(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D, 0, 0, 0, 0)

function Check([bool]$Condition, [string]$Name) {
  if (-not $Condition) { throw $Name }
  $script:passes++
  Write-Host "PASS $Name"
}

function Refuses([scriptblock]$Action, [string]$Name) {
  $rejected = $false
  try { & $Action } catch { $rejected = $true }
  Check $rejected $Name
}

function Write-VideoFixture([string]$Path, [byte[]]$Bytes = $minimalMp4) {
  New-Item -ItemType Directory -Path (Split-Path -Parent $Path) -Force | Out-Null
  [System.IO.File]::WriteAllBytes($Path, $Bytes)
}

try {
  New-Item -ItemType Directory -Path $root -Force | Out-Null
  . (Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts\common-windows.ps1')
  . (Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts\theme-windows.ps1')

  $stateRoot = Join-Path $root 'state'
  $paths = Get-DreamSkinThemePaths -StateRoot $stateRoot
  Check ($paths.PerformanceMode -ceq (Join-Path $stateRoot 'performance-mode.json') -and
    $paths.ThemePreferences -ceq (Join-Path $stateRoot 'theme-preferences.json')) `
    'performance settings live beside theme preferences'
  Check ((Get-DreamSkinPerformanceMode -StateRoot $stateRoot) -ceq 'smooth' -and
    -not (Test-Path -LiteralPath $paths.PerformanceMode)) `
    'missing performance settings default to smooth without writing'

  New-Item -ItemType Directory -Path $stateRoot -Force | Out-Null
  $preferencesBefore = "{\r\n  `"schemaVersion`": 1,\r\n  `"themes`": { `"perf`": { `"transparency`": 35 } }\r\n}\r\n"
  [System.IO.File]::WriteAllText($paths.ThemePreferences, $preferencesBefore, $utf8)
  foreach ($mode in @('smooth', 'balanced', 'saver')) {
    Check ((Set-DreamSkinPerformanceMode -Mode $mode -StateRoot $stateRoot) -ceq $mode) "sets $mode performance mode"
    Check ((Get-DreamSkinPerformanceMode -StateRoot $stateRoot) -ceq $mode) "loads saved $mode performance mode"
    $written = [System.IO.File]::ReadAllText($paths.PerformanceMode, $utf8)
    Check ($written -ceq ('{"schemaVersion":1,"mode":"' + $mode + '"}' + "`r`n")) `
      "$mode mode uses the exact independent schema"
    Check ([System.IO.File]::ReadAllText($paths.ThemePreferences, $utf8) -ceq $preferencesBefore) `
      "saving $mode mode preserves theme preferences"
    Check (@(Get-ChildItem -LiteralPath $stateRoot -Filter '.performance-mode.*.tmp' -Force).Count -eq 0) `
      "saving $mode mode leaves no temporary file"
  }

  foreach ($invalid in @('', '{broken', '[]', '{"schemaVersion":2,"mode":"saver"}',
      '{"schemaVersion":"1","mode":"saver"}', '{"schemaVersion":1,"mode":"turbo"}',
      '{"schemaVersion":1,"mode":true}', '{"schemaVersion":1}', (' ' * 1025))) {
    [System.IO.File]::WriteAllBytes($paths.PerformanceMode, $utf8.GetBytes($invalid))
    Check ((Get-DreamSkinPerformanceMode -StateRoot $stateRoot) -ceq 'smooth') `
      'damaged or unsupported performance settings fall back to smooth'
    $remaining = [System.IO.File]::ReadAllBytes($paths.PerformanceMode)
    Check ($remaining.Length -eq $utf8.GetByteCount($invalid)) 'invalid read leaves the file untouched'
  }
  $invalidBefore = [System.IO.File]::ReadAllBytes($paths.PerformanceMode)
  Refuses { Set-DreamSkinPerformanceMode -Mode 'turbo' -StateRoot $stateRoot } 'rejects an unknown performance mode'
  Refuses { Set-DreamSkinPerformanceMode -Mode ' Balanced' -StateRoot $stateRoot } 'rejects a loose performance mode value'
  Check ([System.Convert]::ToBase64String($invalidBefore) -ceq
    [System.Convert]::ToBase64String([System.IO.File]::ReadAllBytes($paths.PerformanceMode))) `
    'invalid writes leave existing performance settings intact'

  $dims = @{
    FullHd60 = [pscustomobject]@{ Width = 1920; Height = 1080; FrameRateMilli = 60000; FramesPerSecond = 60.0 }
    Hd60 = [pscustomobject]@{ Width = 1280; Height = 720; FrameRateMilli = 60000; FramesPerSecond = 60.0 }
    Hd30 = [pscustomobject]@{ Width = 1920; Height = 1080; FrameRateMilli = 30000; FramesPerSecond = 30.0 }
    Hd25 = [pscustomobject]@{ Width = 1280; Height = 720; FrameRateMilli = 25000; FramesPerSecond = 25.0 }
    Hd23976 = [pscustomobject]@{ Width = 1280; Height = 720; FrameRateMilli = 23976; FramesPerSecond = 23.976 }
    Uhd60 = [pscustomobject]@{ Width = 3840; Height = 2160; FrameRateMilli = 60000; FramesPerSecond = 60.0 }
    Uhd25 = [pscustomobject]@{ Width = 3840; Height = 2160; FrameRateMilli = 25000; FramesPerSecond = 25.0 }
    UhdUnknown = [pscustomobject]@{ Width = 3840; Height = 2160; FrameRateMilli = $null; FramesPerSecond = $null }
    Vertical60 = [pscustomobject]@{ Width = 2160; Height = 3840; FrameRateMilli = 60000; FramesPerSecond = 60.0 }
    Ultrawide60 = [pscustomobject]@{ Width = 3440; Height = 1440; FrameRateMilli = 60000; FramesPerSecond = 60.0 }
  }
  $smooth = Get-DreamSkinPerformanceProxyPlan -Mode smooth -Dimensions $dims.Uhd60 -CachePrefix '1234' -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p
  Check ($null -ne $smooth -and $smooth.CacheName -ceq '1234-10-20-1080p.mp4' -and
    $smooth.Width -eq 1920 -and $smooth.Height -eq 1080 -and -not $smooth.SetFrameRate) `
    'smooth keeps the legacy 1080p proxy contract for over-1080 video'
  Check ($null -eq (Get-DreamSkinPerformanceProxyPlan -Mode smooth -Dimensions $dims.Uhd60 `
      -CachePrefix 'local-0123456789abcdef' -SourceLength 10 -SourceVersion 20)) `
    'smooth leaves local over-1080 video at its original resolution'
  Check ($null -eq (Get-DreamSkinPerformanceProxyPlan -Mode smooth -Dimensions $dims.FullHd60 `
      -CachePrefix '1234' -SourceLength 10 -SourceVersion 20)) `
    'smooth leaves 1080p high-frame-rate video on the original playback path'

  $balanced = Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.FullHd60 -CachePrefix '1234' -SourceLength 10 -SourceVersion 20
  Check ($null -ne $balanced -and $balanced.CacheName -ceq '1234-10-20-1920x1080-30fps.mp4' -and
    $balanced.Width -eq 1920 -and $balanced.Height -eq 1080 -and $balanced.SetFrameRate -and
    $balanced.FrameRateNumerator -eq 30 -and $balanced.FrameRateDenominator -eq 1) `
    'balanced caps 1080p high-frame-rate video at 30 fps with its exact resolution'
  $saver = Get-DreamSkinPerformanceProxyPlan -Mode saver -Dimensions $dims.Hd60 -CachePrefix '1234' -SourceLength 10 -SourceVersion 20
  Check ($null -ne $saver -and $saver.CacheName -ceq '1234-10-20-1280x720-24fps.mp4' -and
    $saver.Width -eq 1280 -and $saver.Height -eq 720 -and $saver.FrameRateNumerator -eq 24 -and
    $saver.FrameRateDenominator -eq 1) `
    'saver caps 720p high-frame-rate video at 24 fps without changing resolution'
  $localUhdBalanced = Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.Uhd60 `
    -CachePrefix 'local-0123456789abcdef' -SourceLength 10 -SourceVersion 20
  Check ($null -ne $localUhdBalanced -and $localUhdBalanced.Width -eq 3840 -and
    $localUhdBalanced.Height -eq 2160 -and $localUhdBalanced.CacheName -ceq 'local-0123456789abcdef-10-20-3840x2160-30fps.mp4' -and
    $localUhdBalanced.FrameRateNumerator -eq 30) `
    'local high-frame-rate video keeps its original resolution when capped at 30 fps'
  $vertical = Get-DreamSkinPerformanceProxyPlan -Mode smooth -Dimensions $dims.Vertical60 `
    -CachePrefix '1234' -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p
  Check ($null -ne $vertical -and $vertical.Width -eq 608 -and $vertical.Height -eq 1080 -and
    $vertical.CacheName -ceq '1234-10-20-608x1080.mp4' -and
    (($vertical.Width % 2) -eq 0) -and (($vertical.Height % 2) -eq 0)) `
    'workshop over-1080 portrait video scales proportionally to even fit dimensions'
  $ultrawide = Get-DreamSkinPerformanceProxyPlan -Mode saver -Dimensions $dims.Ultrawide60 `
    -CachePrefix '1234' -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p
  Check ($null -ne $ultrawide -and $ultrawide.Width -eq 1920 -and $ultrawide.Height -eq 804 -and
    $ultrawide.CacheName -ceq '1234-10-20-1920x804-24fps.mp4' -and
    $ultrawide.FrameRateNumerator -eq 24 -and
    (($ultrawide.Width % 2) -eq 0) -and (($ultrawide.Height % 2) -eq 0)) `
    'workshop ultrawide video scales proportionally without distortion and caps fps'
  Check ($smooth.CacheName -cne (Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.Uhd60 `
      -CachePrefix '1234' -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p).CacheName -and
    (Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.Uhd60 -CachePrefix '1234' `
      -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p).CacheName -cne (Get-DreamSkinPerformanceProxyPlan -Mode saver `
      -Dimensions $dims.Uhd60 -CachePrefix '1234' -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p).CacheName) `
    'all three modes keep separate proxy cache names'
  foreach ($low in @($dims.Hd30, $dims.Hd25, $dims.Hd23976)) {
    Check ($null -eq (Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $low `
        -CachePrefix '1234' -SourceLength 10 -SourceVersion 20)) `
      'balanced does not second-transcode a video already at or below 30 fps'
  }
  Check ($null -eq (Get-DreamSkinPerformanceProxyPlan -Mode saver -Dimensions $dims.Hd23976 `
      -CachePrefix '1234' -SourceLength 10 -SourceVersion 20)) `
    'saver does not second-transcode a video already at or below 24 fps'
  $uhdLow = Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.Uhd25 -CachePrefix '1234' -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p
  Check ($null -ne $uhdLow -and $uhdLow.CacheName -ceq '1234-10-20-1080p-30fps.mp4' -and
    $uhdLow.FrameRateNumerator -eq 25 -and $uhdLow.FrameRateDenominator -eq 1) `
    'an over-1080 video keeps its existing 1080p rule while avoiding an fps increase'
  $unknown = Get-DreamSkinPerformanceProxyPlan -Mode smooth -Dimensions $dims.UhdUnknown -CachePrefix '1234' -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p
  Check ($null -ne $unknown -and -not $unknown.SetFrameRate) `
    'unknown source frame rate does not block the existing over-1080 rule'
  $unknownBalanced = Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.UhdUnknown `
    -CachePrefix '1234' -SourceLength 10 -SourceVersion 20 -WorkshopLimit1080p
  Check ($null -ne $unknownBalanced -and -not $unknownBalanced.SetFrameRate -and
    $null -eq (Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.UhdUnknown `
      -CachePrefix 'local-0123456789abcdef' -SourceLength 10 -SourceVersion 20)) `
    'unknown frame rate keeps the workshop fit rule and never triggers a local fps proxy'

  Check ((Test-DreamSkinPerformanceProxyCacheForMode -FileName '1234-10-20-1080p.mp4' -WorkshopId '1234' -Mode smooth) -and
    -not (Test-DreamSkinPerformanceProxyCacheForMode -FileName '1234-10-20-1080p.mp4' -WorkshopId '1234' -Mode balanced) -and
    (Test-DreamSkinPerformanceProxyCacheForMode -FileName '1234-10-20-1080p-30fps.mp4' -WorkshopId '1234' -Mode balanced) -and
    -not (Test-DreamSkinPerformanceProxyCacheForMode -FileName '1234-10-20-1080p-30fps.mp4' -WorkshopId '1234' -Mode saver) -and
    (Test-DreamSkinPerformanceProxyCacheForMode -FileName '1234-10-20-608x1080.mp4' -WorkshopId '1234' -Mode smooth) -and
    (Test-DreamSkinPerformanceProxyCacheForMode -FileName '1234-10-20-1280x720-24fps.mp4' -WorkshopId '1234' -Mode saver) -and
    (Test-DreamSkinPerformanceProxyCacheForMode -FileName 'local-0123456789abcdef-10-20-3840x2160-30fps.mp4' -WorkshopId '' -Mode balanced) -and
    -not (Test-DreamSkinPerformanceProxyCacheForMode -FileName 'local-0123456789abcdef-10-20-3840x2160-30fps.mp4' -WorkshopId '' -Mode saver) -and
    -not (Test-DreamSkinPerformanceProxyCacheForMode -FileName 'local-0123456789abcdef-10-20-3840x2160-30fps.mp4' -WorkshopId '' -Mode smooth)) `
    'cached workshop proxies are reused only by their own performance mode'

  $localA = Join-Path $root 'local\a.mp4'
  $localB = Join-Path $root 'local\b.mp4'
  $localDifferent = Join-Path $root 'local\c.mp4'
  Write-VideoFixture $localA
  Write-VideoFixture $localB
  Write-VideoFixture $localDifferent ([byte[]]($minimalMp4 + 1))
  $prefixA = Get-DreamSkinPerformanceLocalCachePrefix -Path $localA
  $prefixB = Get-DreamSkinPerformanceLocalCachePrefix -Path $localB
  $prefixDifferent = Get-DreamSkinPerformanceLocalCachePrefix -Path $localDifferent
  Check ($prefixA -ceq $prefixB -and $prefixA -ne $prefixDifferent -and $prefixA -cmatch '^local-[a-f0-9]{16}$') `
    'local video cache identity follows content rather than the staged filename'

  $localState = Join-Path $root 'local-state'
  $localPaths = Get-DreamSkinThemePaths -StateRoot $localState
  New-Item -ItemType Directory -Path $localPaths.Active, $localPaths.MediaCache -Force | Out-Null
  Set-DreamSkinPerformanceMode -Mode balanced -StateRoot $localState | Out-Null
  Write-VideoFixture (Join-Path $localPaths.Active 'art.mp4')
  $localProxyName = 'local-0123456789abcdef-16-1-1920x1080-30fps.mp4'
  Write-VideoFixture (Join-Path $localPaths.MediaCache $localProxyName)
  $localTheme = [pscustomobject]@{
    schemaVersion = 1; id = 'local-proxy'; image = 'art.mp4'
    media = [pscustomobject]@{ type = 'video'; playbackRate = 1; opacity = 1; proxy = ('media-cache/' + $localProxyName) }
  }
  Write-DreamSkinTheme -ThemeDirectory $localPaths.Active -Theme $localTheme
  $loadedLocal = Read-DreamSkinTheme -ThemeDirectory $localPaths.Active
  Check ($loadedLocal.ImagePath -ceq (Join-Path $localPaths.Active 'art.mp4') -and
    $loadedLocal.MediaPath -ceq (Join-Path $localPaths.MediaCache $localProxyName)) `
    'local video keeps its real source path while playback resolves the safe proxy'
  Remove-Item -LiteralPath (Join-Path $localPaths.MediaCache $localProxyName) -Force
  $staleLocal = Read-DreamSkinTheme -ThemeDirectory $localPaths.Active
  Check ($staleLocal.MediaPath -ceq $staleLocal.ImagePath -and
    $null -eq $staleLocal.Theme.media.PSObject.Properties['proxy']) `
    'a missing local proxy falls back to the original video and drops stale metadata'

  $originalNewProxy = (Get-Command New-DreamSkinPerformanceProxy).ScriptBlock
  $script:proxyCalls = 0
  $script:proxyShouldFail = $false
  $script:proxyStub = $null
  Set-Item -Path Function:\New-DreamSkinPerformanceProxy -Value {
    param([object]$Reference, [string]$SourcePath, [string]$CachePrefix, [string]$Mode, [string]$StateRoot)
    $script:proxyCalls++
    if ($script:proxyShouldFail) { throw 'fixture transcode failure' }
    return $script:proxyStub
  }
  try {
    $fallbackState = Join-Path $root 'fallback-state'
    $fallbackSource = Join-Path $root 'fallback-source.mp4'
    Write-VideoFixture $fallbackSource
    $script:proxyShouldFail = $true
    $script:proxyCalls = 0
    $fallbackTheme = Set-DreamSkinActiveTheme -ImagePath $fallbackSource -Name 'fallback' -StateRoot $fallbackState
    $fallbackProxyProperty = $fallbackTheme.Theme.media.PSObject.Properties['proxy']
    Check ($script:proxyCalls -eq 1 -and $null -eq $fallbackProxyProperty -and
      $fallbackTheme.MediaPath -ceq (Join-Path (Get-DreamSkinThemePaths -StateRoot $fallbackState).Active (Split-Path -Leaf $fallbackTheme.ImagePath))) `
      'a failed local transcode keeps the original video playable without a proxy field'

    $proxyState = Join-Path $root 'proxy-state'
    $proxyPaths = Get-DreamSkinThemePaths -StateRoot $proxyState
    New-Item -ItemType Directory -Path $proxyPaths.MediaCache -Force | Out-Null
    Set-DreamSkinPerformanceMode -Mode balanced -StateRoot $proxyState | Out-Null
    $fakeProxyName = 'local-0123456789abcdef-16-1-1920x1080-30fps.mp4'
    $fakeProxyPath = Join-Path $proxyPaths.MediaCache $fakeProxyName
    Write-VideoFixture $fakeProxyPath
    $script:proxyShouldFail = $false
    $script:proxyStub = [pscustomobject]@{ Path = $fakeProxyPath; RelativePath = 'media-cache/' + $fakeProxyName }
    $proxySource = Join-Path $root 'proxy-source.mp4'
    Write-VideoFixture $proxySource
    $firstApply = Set-DreamSkinActiveTheme -ImagePath $proxySource -Name 'proxy' -StateRoot $proxyState `
      -FramingIdentity (Get-DreamSkinWallpaperFramingIdentity -MediaPath $proxySource) `
      -WallpaperFraming ([pscustomobject]@{ mode = 'cover'; zoom = 1.4; x = 0.4; y = 0.6 })
    $firstIdentity = $firstApply.Theme.wallpaperFramingIdentity
    Check ($firstApply.MediaPath -ceq $fakeProxyPath -and
      $firstApply.Theme.media.proxy -ceq ('media-cache/' + $fakeProxyName)) `
      'a generated local proxy is recorded separately from the original active video'

    $firstArchiveNames = @(Get-ChildItem -LiteralPath $proxyPaths.Images -File -Force |
      Sort-Object Name | ForEach-Object { $_.Name })
    Check ($firstArchiveNames.Count -eq 1 -and
      $firstArchiveNames[0] -ceq (Split-Path -Leaf $firstApply.ImagePath)) `
      'first applying a local video archives its active copy exactly once'

    $preservedCss = '[data-ds-part="root"] { color: var(--ds-theme-color-text); }' + "`r`n"
    [System.IO.File]::WriteAllText((Join-Path $proxyPaths.Active 'theme.css'), $preservedCss, $utf8)
    $firstApply.Theme.name = 'custom local name'
    $firstApply.Theme.media.playbackRate = 1.25
    $firstApply.Theme.media.opacity = 0.42
    Write-DreamSkinTheme -ThemeDirectory $proxyPaths.Active -Theme $firstApply.Theme
    $activeCopy = $firstApply.Theme | ConvertTo-Json -Depth 8 | ConvertFrom-Json
    $stagedIdentity = Get-DreamSkinWallpaperFramingIdentity -MediaPath $firstApply.ImagePath
    $firstApplyWriteTime = (Get-Item -LiteralPath $firstApply.ImagePath -Force).LastWriteTimeUtc
    $secondApply = Set-DreamSkinActiveTheme -ImagePath $firstApply.ImagePath -Theme $activeCopy `
      -Name ([System.IO.Path]::GetFileNameWithoutExtension($firstApply.ImagePath)) `
      -StateRoot $proxyState -FramingIdentity $stagedIdentity `
      -WallpaperFraming $firstApply.Theme.wallpaperFraming
    Check ($secondApply.Theme.wallpaperFramingIdentity -ceq $firstIdentity -and
      $secondApply.Theme.wallpaperFraming.zoom -eq 1.4 -and
      $secondApply.Theme.wallpaperFraming.x -eq 0.4) `
      'reapplying the staged active video preserves its original framing identity and crop'
    Check ($secondApply.Theme.name -ceq 'custom local name' -and
      $secondApply.Theme.media.playbackRate -eq 1.25 -and
      $secondApply.Theme.media.opacity -eq 0.42 -and
      (Get-FileHash -LiteralPath $secondApply.ImagePath -Algorithm SHA256).Hash -ceq
        (Get-FileHash -LiteralPath $proxySource -Algorithm SHA256).Hash -and
      (Test-Path -LiteralPath (Join-Path $proxyPaths.Active 'theme.css') -PathType Leaf) -and
      [System.IO.File]::ReadAllText((Join-Path $proxyPaths.Active 'theme.css'), $utf8) -ceq $preservedCss) `
      'reapplying the staged active video preserves CSS, name, opacity, rate, and video content'
    $reusedArchiveNames = @(Get-ChildItem -LiteralPath $proxyPaths.Images -File -Force |
      Sort-Object Name | ForEach-Object { $_.Name })
    Check ($reusedArchiveNames.Count -eq 1 -and
      $reusedArchiveNames[0] -ceq $firstArchiveNames[0] -and
      $secondApply.ImagePath -ceq $firstApply.ImagePath -and
      (Get-Item -LiteralPath $firstApply.ImagePath -Force).LastWriteTimeUtc -eq $firstApplyWriteTime) `
      'reapplying the staged active video reuses it in place without duplicating the images archive'

    $saved = Save-DreamSkinCurrentTheme -Name 'saved proxy' -StateRoot $proxyState
    Check ($saved.MediaPath -ceq $fakeProxyPath -and $saved.Theme.media.proxy -ceq ('media-cache/' + $fakeProxyName) -and
      (Split-Path -Leaf $saved.ImagePath) -like 'art-*') `
      'saving a local proxy theme keeps the source separate from the mode-specific cache'
    Set-DreamSkinPerformanceMode -Mode smooth -StateRoot $proxyState | Out-Null
    $script:proxyStub = $null
    $withoutProxy = Use-DreamSkinSavedTheme -ThemeDirectory $saved.Directory -StateRoot $proxyState
    Check ($withoutProxy.MediaPath -ne $fakeProxyPath -and
      $null -eq $withoutProxy.Theme.media.PSObject.Properties['proxy']) `
      'switching back to a no-proxy mode removes stale proxy metadata on reapply'

    $workshopState = Join-Path $root 'workshop-state'
    $workshopRoot = Join-Path $root 'steamapps\workshop\content\431960'
    $workshopVideo = Join-Path $workshopRoot '424242\wallpaper.mp4'
    Write-VideoFixture $workshopVideo
    $script:proxyStub = $null
    $firstWorkshop = Set-DreamSkinActiveWallpaperEngineTheme -MediaPath $workshopVideo -StateRoot $workshopState
    $workshopPaths = Get-DreamSkinThemePaths -StateRoot $workshopState
    $workshopCss = '[data-ds-part="composer"] { background-color: var(--ds-theme-color-panel); }' + "`r`n"
    [System.IO.File]::WriteAllText((Join-Path $workshopPaths.Active 'theme.css'), $workshopCss, $utf8)
    $firstWorkshop.Theme.name = 'custom workshop name'
    $firstWorkshop.Theme.media.playbackRate = 1.5
    $firstWorkshop.Theme.media.opacity = 0.37
    Write-DreamSkinTheme -ThemeDirectory $workshopPaths.Active -Theme $firstWorkshop.Theme
    $secondWorkshop = Set-DreamSkinActiveWallpaperEngineTheme -MediaPath $workshopVideo -StateRoot $workshopState
    Check ($secondWorkshop.Theme.name -ceq 'custom workshop name' -and
      $secondWorkshop.Theme.media.playbackRate -eq 1.5 -and
      $secondWorkshop.Theme.media.opacity -eq 0.37 -and
      $secondWorkshop.Theme.media.source -ceq 'wallpaper-engine-local' -and
      $secondWorkshop.Theme.media.workshopId -ceq '424242' -and
      (Test-Path -LiteralPath (Join-Path $workshopPaths.Active 'theme.css') -PathType Leaf) -and
      [System.IO.File]::ReadAllText((Join-Path $workshopPaths.Active 'theme.css'), $utf8) -ceq $workshopCss) `
      'reapplying a workshop video preserves CSS, name, opacity, rate, and source metadata'

    $sceneState = Join-Path $root 'scene-state'
    $sceneSource = Join-Path (Split-Path -Parent $PSScriptRoot) 'assets\blank.png'
    $sceneTheme = [pscustomobject]@{
      schemaVersion = 1; id = 'scene-fixture'; name = 'Scene fixture'; image = 'blank.png'
      media = [pscustomobject]@{ type = 'scene'; playbackRate = 1; opacity = 1;
        streamUrl = 'http://127.0.0.1:44444/aaaaaaaaaaaaaaaa/stream.mp4'; codec = 'avc1.42c01f' }
    }
    $script:proxyCalls = 0
    $sceneLoaded = Set-DreamSkinActiveTheme -ImagePath $sceneSource -Theme $sceneTheme -SceneStream -StateRoot $sceneState
    Check ($sceneLoaded.MediaType -ceq 'scene' -and $script:proxyCalls -eq 0 -and
      $null -eq $sceneLoaded.Theme.media.PSObject.Properties['proxy']) `
      'native scene streams never enter the video proxy transcode path'

    $powerShellExecutable = if ($PSVersionTable.PSEdition -eq 'Core') {
      Join-Path $PSHOME 'pwsh.exe'
    } else {
      Join-Path $PSHOME 'powershell.exe'
    }
    if (-not (Test-Path -LiteralPath $powerShellExecutable -PathType Leaf)) {
      $powerShellExecutable = (Get-Process -Id $PID -ErrorAction Stop).Path
    }
    $scriptsRoot = Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts'
    $childScript = Join-Path $root 'proxy-stderr-child.ps1'
    [IO.File]::WriteAllText($childScript, @'
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ScriptsRoot,
  [Parameter(Mandatory = $true)][string]$Scenario,
  [Parameter(Mandatory = $true)][string]$SourcePath,
  [Parameter(Mandatory = $true)][string]$StateRoot,
  [Parameter(Mandatory = $true)][string]$SensitivePath
)

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
. (Join-Path $ScriptsRoot 'common-windows.ps1')
. (Join-Path $ScriptsRoot 'theme-windows.ps1')
function New-DreamSkinPerformanceProxy {
  param([object]$Reference, [string]$SourcePath, [string]$CachePrefix, [string]$Mode, [string]$StateRoot)
  throw "simulated transcode failure for $SensitivePath"
}
if ($Scenario -ceq 'local') {
  $result = Set-DreamSkinActiveTheme -ImagePath $SourcePath -Name 'stderr local' -StateRoot $StateRoot
} elseif ($Scenario -ceq 'workshop') {
  $result = Set-DreamSkinActiveWallpaperEngineTheme -MediaPath $SourcePath -StateRoot $StateRoot
} else {
  throw 'Unknown proxy stderr scenario.'
}
$proxyProperty = if ($result.Theme.media) {
  $result.Theme.media.PSObject.Properties['proxy']
} else { $null }
[pscustomobject]@{
  scenario = $Scenario
  mediaPath = $result.MediaPath
  mediaType = $result.MediaType
  source = if ($result.Theme.media -and $result.Theme.media.source) { "$($result.Theme.media.source)" } else { $null }
  hasProxy = ($null -ne $proxyProperty)
  sha256 = (Get-FileHash -LiteralPath $result.MediaPath -Algorithm SHA256).Hash
} | ConvertTo-Json -Depth 4 -Compress
'@, [Text.UTF8Encoding]::new($true))

    $sensitivePath = Join-Path $root 'private-user-clip\do-not-print.mp4'
    $stderrLocal = Join-Path $root 'stderr-local.mp4'
    $stderrWorkshop = Join-Path $root 'stderr-workshop\steamapps\workshop\content\431960\525252\wallpaper.mp4'
    Write-VideoFixture $stderrLocal
    Write-VideoFixture $stderrWorkshop
    $expectedVideoHash = (Get-FileHash -LiteralPath $stderrLocal -Algorithm SHA256).Hash
    foreach ($case in @(
      [pscustomobject]@{
        Scenario = 'local'
        SourcePath = $stderrLocal
        StateRoot = (Join-Path $root 'stderr-local-state')
        ExpectedDiagnostic = 'DreamSkin warning: video performance proxy unavailable; using the original video.'
        ExpectedMediaPath = $null
        ExpectedSource = $null
      },
      [pscustomobject]@{
        Scenario = 'workshop'
        SourcePath = $stderrWorkshop
        StateRoot = (Join-Path $root 'stderr-workshop-state')
        ExpectedDiagnostic = 'DreamSkin warning: wallpaper performance proxy unavailable; using the original video.'
        ExpectedMediaPath = $stderrWorkshop
        ExpectedSource = 'wallpaper-engine-local'
      }
    )) {
      $child = Invoke-DreamSkinNative -FilePath $powerShellExecutable -ArgumentList @(
        '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', $childScript,
        '-ScriptsRoot', $scriptsRoot, '-Scenario', $case.Scenario, '-SourcePath', $case.SourcePath,
        '-StateRoot', $case.StateRoot, '-SensitivePath', $sensitivePath
      ) -SeparateStderr
      $stdout = ($child.Output -join [Environment]::NewLine)
      $stderr = ($child.ErrorOutput -join [Environment]::NewLine)
      $parsed = $null
      $validJson = $false
      try {
        $parsed = $stdout | ConvertFrom-Json -ErrorAction Stop
        $validJson = $null -ne $parsed
      } catch {}
      $trimmedStdout = $stdout.Trim()
      Check ($child.ExitCode -eq 0 -and $validJson -and @($child.Output).Count -eq 1 -and
        $trimmedStdout.StartsWith('{') -and $trimmedStdout.EndsWith('}') -and
        $stdout -cnotmatch '(?m)^WARNING:' -and
        $stderr -cmatch [regex]::Escape($case.ExpectedDiagnostic) -and
        $stderr -cnotmatch '(?m)^WARNING:' -and
        $stdout -notmatch [regex]::Escape($sensitivePath) -and
        $stderr -notmatch [regex]::Escape($sensitivePath)) `
        "$($case.Scenario) proxy failure keeps JSON-only stdout and writes a path-free stderr diagnostic"
      $usableOriginal = Test-Path -LiteralPath $parsed.mediaPath -PathType Leaf
      if ($case.ExpectedMediaPath) {
        $usableOriginal = $usableOriginal -and ($parsed.mediaPath -ceq $case.ExpectedMediaPath)
      }
      $sourceMatches = if ($null -eq $case.ExpectedSource) {
        $null -eq $parsed.source
      } else {
        $parsed.source -ceq $case.ExpectedSource
      }
      Check ($parsed.scenario -ceq $case.Scenario -and $parsed.mediaType -ceq 'video' -and
        -not [bool]$parsed.hasProxy -and $usableOriginal -and $sourceMatches -and
        $parsed.sha256 -ceq $expectedVideoHash) `
        "$($case.Scenario) proxy failure keeps the original video usable"
    }
  } finally {
    Set-Item -Path Function:\New-DreamSkinPerformanceProxy -Value $originalNewProxy
  }

  $cacheState = Join-Path $root 'reuse-cache-state'
  $cachePaths = Get-DreamSkinThemePaths -StateRoot $cacheState
  New-Item -ItemType Directory -Path $cachePaths.Active, $cachePaths.MediaCache -Force | Out-Null
  Set-DreamSkinPerformanceMode -Mode balanced -StateRoot $cacheState | Out-Null
  $cacheVideo = Join-Path $cachePaths.Active 'art-reused.mp4'
  Write-VideoFixture $cacheVideo
  $fixedSourceTime = [datetime]::new(2020, 1, 2, 3, 4, 5, [System.DateTimeKind]::Utc)
  [System.IO.File]::SetLastWriteTimeUtc($cacheVideo, $fixedSourceTime)
  $cacheLength = [System.IO.FileInfo]::new($cacheVideo).Length
  $cacheVersion = [System.IO.FileInfo]::new($cacheVideo).LastWriteTimeUtc.Ticks
  $cachePrefix = Get-DreamSkinPerformanceLocalCachePrefix -Path $cacheVideo
  $cachePlan = Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.FullHd60 `
    -CachePrefix $cachePrefix -SourceLength $cacheLength -SourceVersion $cacheVersion
  $cacheProxy = Join-Path $cachePaths.MediaCache $cachePlan.CacheName
  Write-VideoFixture $cacheProxy ([byte[]]($minimalMp4 + 7))
  $cacheTheme = [pscustomobject]@{
    schemaVersion = 1; id = 'reused-cache'; name = 'Reused cache'; image = 'art-reused.mp4'
    media = [pscustomobject]@{ type = 'video'; playbackRate = 1; opacity = 1 }
  }
  Write-DreamSkinTheme -ThemeDirectory $cachePaths.Active -Theme $cacheTheme

  $originalDimensions = (Get-Command Get-DreamSkinVideoDimensions).ScriptBlock
  $originalLocalPrefix = (Get-Command Get-DreamSkinPerformanceLocalCachePrefix).ScriptBlock
  $script:reapplyHashCalls = 0
  $script:reapplyDimensions = $dims.FullHd60
  $script:reapplyOriginalLocalPrefix = $originalLocalPrefix
  Set-Item -Path Function:\Get-DreamSkinVideoDimensions -Value {
    param([Parameter(Mandatory = $true)][string]$Path)
    return $script:reapplyDimensions
  }
  Set-Item -Path Function:\Get-DreamSkinPerformanceLocalCachePrefix -Value {
    param([Parameter(Mandatory = $true)][string]$Path)
    $script:reapplyHashCalls++
    $prefix = & $script:reapplyOriginalLocalPrefix -Path $Path
    return $prefix
  }
  try {
    $cacheThemeInput = $cacheTheme | ConvertTo-Json -Depth 8 | ConvertFrom-Json
    $cacheFirst = Set-DreamSkinActiveTheme -ImagePath $cacheVideo -Theme $cacheThemeInput -StateRoot $cacheState
    $activeVideos = @(Get-ChildItem -LiteralPath $cachePaths.Active -File -Force |
      Where-Object { $_.Extension -ieq '.mp4' })
    Check ($cacheFirst.ImagePath -ceq $cacheVideo -and $cacheFirst.MediaPath -ceq $cacheProxy -and
      $activeVideos.Count -eq 1 -and $script:reapplyHashCalls -eq 1 -and
      [System.IO.File]::GetLastWriteTimeUtc($cacheVideo).Ticks -eq $cacheVersion) `
      'reapplying an active video keeps the file and cache version in place with one content hash'

    Set-DreamSkinPerformanceMode -Mode smooth -StateRoot $cacheState | Out-Null
    $hashCallsBeforeSmooth = $script:reapplyHashCalls
    $cacheSmoothInput = $cacheFirst.Theme | ConvertTo-Json -Depth 8 | ConvertFrom-Json
    $cacheSmooth = Set-DreamSkinActiveTheme -ImagePath $cacheVideo -Theme $cacheSmoothInput -StateRoot $cacheState
    Check ($cacheSmooth.ImagePath -ceq $cacheVideo -and $cacheSmooth.MediaPath -ceq $cacheVideo -and
      $null -eq $cacheSmooth.Theme.media.PSObject.Properties['proxy'] -and
      $script:reapplyHashCalls -eq $hashCallsBeforeSmooth) `
      'switching an in-place active video to smooth skips proxy hashing'

    Set-DreamSkinPerformanceMode -Mode balanced -StateRoot $cacheState | Out-Null
    $hashCallsBeforeBalanced = $script:reapplyHashCalls
    $cacheBalancedInput = $cacheSmooth.Theme | ConvertTo-Json -Depth 8 | ConvertFrom-Json
    $cacheBalanced = Set-DreamSkinActiveTheme -ImagePath $cacheVideo -Theme $cacheBalancedInput -StateRoot $cacheState
    Check ($cacheBalanced.ImagePath -ceq $cacheVideo -and $cacheBalanced.MediaPath -ceq $cacheProxy -and
      $script:reapplyHashCalls -eq ($hashCallsBeforeBalanced + 1) -and
      [System.IO.File]::GetLastWriteTimeUtc($cacheVideo).Ticks -eq $cacheVersion) `
      'returning to a cached mode keeps the in-place cache identity and hashes only once'

    $changedBytes = [byte[]]($minimalMp4.Clone())
    $changedBytes[15] = 0x7f
    Write-VideoFixture $cacheVideo $changedBytes
    [System.IO.File]::SetLastWriteTimeUtc($cacheVideo, $fixedSourceTime)
    $changedPrefix = & $originalLocalPrefix -Path $cacheVideo
    $changedPlan = Get-DreamSkinPerformanceProxyPlan -Mode balanced -Dimensions $dims.FullHd60 `
      -CachePrefix $changedPrefix -SourceLength $cacheLength -SourceVersion $cacheVersion
    $changedProxy = Join-Path $cachePaths.MediaCache $changedPlan.CacheName
    Write-VideoFixture $changedProxy ([byte[]]($minimalMp4 + 9))
    $script:reapplyHashCalls = 0
    $cacheChangedInput = $cacheBalanced.Theme | ConvertTo-Json -Depth 8 | ConvertFrom-Json
    $cacheChanged = Set-DreamSkinActiveTheme -ImagePath $cacheVideo -Theme $cacheChangedInput -StateRoot $cacheState
    Check ($changedPrefix -cne $cachePrefix -and $changedPlan.CacheName -cne $cachePlan.CacheName -and
      $cacheChanged.ImagePath -ceq $cacheVideo -and $cacheChanged.MediaPath -ceq $changedProxy -and
      $cacheChanged.MediaPath -cne $cacheProxy -and
      (Get-Item -LiteralPath $cacheVideo -Force).Length -eq $cacheLength -and
      [System.IO.File]::GetLastWriteTimeUtc($cacheVideo).Ticks -eq $cacheVersion -and
      $script:reapplyHashCalls -eq 1) `
      'content hash preserves cache identity even when a changed video keeps its size and mtime'

    [System.IO.File]::WriteAllBytes($changedProxy, [byte[]]@(0, 0, 0, 0))
    $corruptFallback = Read-DreamSkinTheme -ThemeDirectory $cachePaths.Active
    Check ($corruptFallback.MediaPath -ceq $cacheVideo -and
      $null -eq $corruptFallback.Theme.media.PSObject.Properties['proxy'] -and
      (Test-Path -LiteralPath $cacheVideo -PathType Leaf) -and
      [System.IO.File]::GetLastWriteTimeUtc($cacheVideo).Ticks -eq $cacheVersion) `
      'a damaged cached proxy falls back to the in-place active video and drops stale metadata'

    [System.IO.File]::WriteAllBytes($cacheVideo, [byte[]]@(0, 0, 0, 0))
    $corruptInput = $cacheChanged.Theme | ConvertTo-Json -Depth 8 | ConvertFrom-Json
    Refuses { Set-DreamSkinActiveTheme -ImagePath $cacheVideo -Theme $corruptInput -StateRoot $cacheState } `
      'reapplying a corrupted active video still fails managed media validation'
  } finally {
    Set-Item -Path Function:\Get-DreamSkinVideoDimensions -Value $originalDimensions
    Set-Item -Path Function:\Get-DreamSkinPerformanceLocalCachePrefix -Value $originalLocalPrefix
  }

  Write-Host "$script:passes performance mode checks passed."
} finally {
  $resolvedRoot = [System.IO.Path]::GetFullPath($root)
  $tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd('\') + '\'
  if ($resolvedRoot.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase) -and
      [System.IO.Path]::GetFileName($resolvedRoot) -like 'dreamskin-performance-mode-*') {
    Remove-Item -LiteralPath $resolvedRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
