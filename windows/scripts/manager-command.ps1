[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('SetWallpaper', 'SetReveal', 'Pause', 'Resume', 'Status', 'GetFraming', 'ListThemes', 'SaveTheme', 'UseTheme', 'ListWallpaperEngine', 'UseWallpaperEngine', 'ResolveScene', 'UseSceneStream')]
  [string]$Action,
  [string]$Path,
  [string]$Name,
  [string]$ThemeId,
  [string]$SteamLibraryPath,
  [string]$StreamUrl,
  [switch]$RefreshActiveScene,
  [string]$FramingSourcePath,
  [ValidateSet('cover', 'contain')]
  [string]$FramingMode,
  [double]$FramingZoom = 1.0,
  [double]$FramingX = 0.5,
  [double]$FramingY = 0.5,
  [ValidateRange(0, 100)]
  [int]$Percent = 100,
  [string]$StateRoot = (Join-Path $env:LOCALAPPDATA 'CodexDreamSkin')
)

$ErrorActionPreference = 'Stop'
$utf8Output = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8Output
$OutputEncoding = $utf8Output
. (Join-Path $PSScriptRoot 'common-windows.ps1')
. (Join-Path $PSScriptRoot 'theme-windows.ps1')

$paths = Get-DreamSkinThemePaths -StateRoot $StateRoot
$requestedFraming = if ($FramingMode) {
  ConvertTo-DreamSkinWallpaperFraming -Value ([pscustomobject]@{
    mode = $FramingMode.ToLowerInvariant(); zoom = $FramingZoom; x = $FramingX; y = $FramingY
  })
}

function ConvertTo-DreamSkinManagerThemeResult {
  param(
    [Parameter(Mandatory = $true)][string]$Action,
    [Parameter(Mandatory = $true)][object]$LoadedTheme
  )
  [pscustomobject]@{
    action = $Action
    themeId = "$($LoadedTheme.Theme.id)"
    name = "$($LoadedTheme.Theme.name)"
    mediaPath = $LoadedTheme.MediaPath
    mediaType = $LoadedTheme.MediaType
    source = if ($LoadedTheme.Theme.media -and $LoadedTheme.Theme.media.source) {
      "$($LoadedTheme.Theme.media.source)"
    } else { 'managed' }
    reveal = Get-DreamSkinThemeMediaOpacity -Theme $LoadedTheme.Theme
    wallpaperFraming = ConvertTo-DreamSkinWallpaperFraming -Value $LoadedTheme.Theme.wallpaperFraming
  }
}

function Initialize-DreamSkinManagerThemeStore {
  Initialize-DreamSkinThemeStore -SkillRoot (Split-Path -Parent $PSScriptRoot) `
    -StateRoot $StateRoot | Out-Null
}

function Find-DreamSkinManagerSavedTheme {
  $matches = @(
    Get-DreamSkinSavedThemes -StateRoot $StateRoot -SkipImageMetadata |
      Where-Object { $_.Id -ceq $ThemeId }
  )
  if ($matches.Count -ne 1) { throw "Saved theme was not found: $ThemeId" }
  return $matches[0]
}

switch ($Action) {
  'GetFraming' {
    if ($ThemeId -and -not $Path) {
      $saved = Find-DreamSkinManagerSavedTheme
      $identity = Get-DreamSkinWallpaperFramingIdentity -ThemeId $ThemeId
      $framing = Read-DreamSkinWallpaperFramingPreference -Paths $paths -Identity $identity
      if ($null -eq $framing) {
        $metadata = Read-DreamSkinThemeMetadata -ThemePath (Join-Path $saved.Path 'theme.json')
        $framing = ConvertTo-DreamSkinWallpaperFraming -Value $metadata.wallpaperFraming
        if ($null -eq $framing) {
          $framing = ConvertTo-DreamSkinWallpaperFraming -Value ([pscustomobject]@{
            mode = 'cover'; zoom = 1.0; x = $metadata.art.focusX; y = $metadata.art.focusY
          })
        }
      }
    } elseif ($Path -and -not $ThemeId) {
      $identity = Get-DreamSkinWallpaperFramingIdentity -MediaPath $Path
      $framing = Read-DreamSkinWallpaperFramingPreference -Paths $paths -Identity $identity
    } else {
      throw 'GetFraming requires one of -Path or -ThemeId.'
    }
    [pscustomobject]@{ action = $Action; wallpaperFraming = $framing } | ConvertTo-Json -Depth 5
  }
  'SetWallpaper' {
    if (-not $Path) { throw 'SetWallpaper requires -Path.' }
    $fullPath = [System.IO.Path]::GetFullPath($Path)
    $theme = $null
    if (Test-Path -LiteralPath $paths.Active -PathType Container) {
      try {
        $theme = (Read-DreamSkinTheme -ThemeDirectory $paths.Active -SkipImageMetadata).Theme
      } catch {
        $theme = $null
      }
    }
    $framingPath = if ($FramingSourcePath) { $FramingSourcePath } else { $fullPath }
    $result = Set-DreamSkinActiveTheme -ImagePath $fullPath -Theme $theme `
      -Name ([System.IO.Path]::GetFileNameWithoutExtension($fullPath)) -StateRoot $StateRoot `
      -FramingIdentity (Get-DreamSkinWallpaperFramingIdentity -MediaPath $framingPath) -WallpaperFraming $requestedFraming
    [pscustomobject]@{
      action = $Action
      mediaPath = $result.MediaPath
      mediaType = $result.MediaType
      name = $result.Theme.name
      reveal = Get-DreamSkinThemeMediaOpacity -Theme $result.Theme
      wallpaperFraming = ConvertTo-DreamSkinWallpaperFraming -Value $result.Theme.wallpaperFraming
    } | ConvertTo-Json -Depth 5
  }
  'SetReveal' {
    $result = Set-DreamSkinActiveThemeMediaOpacity -Opacity ([double]$Percent / 100) `
      -StateRoot $StateRoot
    [pscustomobject]@{
      action = $Action
      percent = $Percent
      reveal = Get-DreamSkinThemeMediaOpacity -Theme $result.Theme
    } | ConvertTo-Json -Depth 5
  }
  'ListThemes' {
    Initialize-DreamSkinManagerThemeStore
    $themes = @(
      Get-DreamSkinSavedThemes -StateRoot $StateRoot -SkipImageMetadata |
        ForEach-Object {
          [pscustomobject]@{
            id = $_.Id
            name = $_.Name
            mediaType = $_.MediaType
          }
        }
    )
    [pscustomobject]@{
      action = $Action
      themes = $themes
    } | ConvertTo-Json -Depth 5
  }
  'SaveTheme' {
    if (-not $Name) { throw 'SaveTheme requires -Name.' }
    Initialize-DreamSkinManagerThemeStore
    ConvertTo-DreamSkinManagerThemeResult -Action $Action `
      -LoadedTheme (Save-DreamSkinCurrentTheme -Name $Name -StateRoot $StateRoot) |
      ConvertTo-Json -Depth 5
  }
  'UseTheme' {
    if (-not $ThemeId) { throw 'UseTheme requires -ThemeId.' }
    Initialize-DreamSkinManagerThemeStore
    $saved = Find-DreamSkinManagerSavedTheme
    ConvertTo-DreamSkinManagerThemeResult -Action $Action `
      -LoadedTheme (Use-DreamSkinSavedTheme -ThemeDirectory $saved.Path -StateRoot $StateRoot `
        -ScenePath $Path -StreamUrl $StreamUrl -WallpaperFraming $requestedFraming) |
      ConvertTo-Json -Depth 5
  }
  'ListWallpaperEngine' {
    $items = @(
      Get-DreamSkinWallpaperEngineProjects -SteamLibraryPath $SteamLibraryPath |
        ForEach-Object {
          [pscustomobject]@{
            workshopId = $_.WorkshopId
            name = $_.Name
            workshopRoot = $_.WorkshopRoot
            projectDirectory = $_.ProjectDirectory
            relativePath = $_.RelativePath
            mediaPath = $_.MediaPath
            mediaType = $_.MediaType
            length = $_.Length
          }
        }
    )
    [pscustomobject]@{
      action = $Action
      items = $items
    } | ConvertTo-Json -Depth 5
  }
  'UseWallpaperEngine' {
    if (-not $Path) { throw 'UseWallpaperEngine requires -Path.' }
    Initialize-DreamSkinManagerThemeStore
    $applyArguments = if (Test-Path -LiteralPath $Path -PathType Leaf) {
      @{ MediaPath = $Path }
    } else {
      @{ ProjectDirectory = $Path }
    }
    ConvertTo-DreamSkinManagerThemeResult -Action $Action `
      -LoadedTheme (Set-DreamSkinActiveWallpaperEngineTheme @applyArguments -Theme $null `
        -Name $Name -StateRoot $StateRoot -WallpaperFraming $requestedFraming) |
      ConvertTo-Json -Depth 5
  }
  'ResolveScene' {
    $activeThemePath = Join-Path $paths.Active 'theme.json'
    $project = if ($Path) {
      Get-DreamSkinSceneProjectFromPath -ScenePath $Path
    } elseif ($ThemeId) {
      $saved = Find-DreamSkinManagerSavedTheme
      if ($saved.MediaType -ceq 'scene') {
        $loaded = Read-DreamSkinSavedTheme -ThemeDirectory $saved.Path -StateRoot $StateRoot
        Get-DreamSkinSceneThemeProject -LoadedTheme $loaded
      }
    } elseif (Test-Path -LiteralPath $activeThemePath -PathType Leaf) {
      $metadata = Read-DreamSkinThemeMetadata -ThemePath $activeThemePath
      if ($metadata.media.type -ceq 'scene' -or
          [System.IO.Path]::GetExtension("$($metadata.image)") -ieq '.pkg') {
        $loaded = Read-DreamSkinTheme -ThemeDirectory $paths.Active -SkipImageMetadata
        Get-DreamSkinSceneThemeProject -LoadedTheme $loaded
      }
    }
    [pscustomobject]@{ action = $Action; scenePath = $project.MediaPath } | ConvertTo-Json -Depth 5
  }
  'UseSceneStream' {
    if (-not $Path -or -not $StreamUrl) {
      throw 'UseSceneStream requires -Path and -StreamUrl.'
    }
    $applyArguments = @{}
    if ($RefreshActiveScene) {
      $applyArguments.LoadedTheme = Read-DreamSkinTheme -ThemeDirectory $paths.Active
      $safeCssPath = Join-Path $paths.Active 'theme.css'
      if (Test-Path -LiteralPath $safeCssPath -PathType Leaf) { $applyArguments.SafeCssPath = $safeCssPath }
    } else {
      Initialize-DreamSkinManagerThemeStore
      $applyArguments.FramingIdentity = Get-DreamSkinWallpaperFramingIdentity -MediaPath $Path
      $applyArguments.WallpaperFraming = $requestedFraming
    }
    ConvertTo-DreamSkinManagerThemeResult -Action $Action `
      -LoadedTheme (Set-DreamSkinActiveSceneStreamTheme @applyArguments -ScenePath $Path `
        -StreamUrl $StreamUrl -Name $Name -StateRoot $StateRoot) |
      ConvertTo-Json -Depth 5
  }
  'Pause' {
    Set-DreamSkinPaused -Paused $true -StateRoot $StateRoot | Out-Null
    [pscustomobject]@{ action = $Action; paused = $true } | ConvertTo-Json
  }
  'Resume' {
    Set-DreamSkinPaused -Paused $false -StateRoot $StateRoot | Out-Null
    [pscustomobject]@{ action = $Action; paused = $false } | ConvertTo-Json
  }
  'Status' {
    $active = $null
    if (Test-Path -LiteralPath $paths.Active -PathType Container) {
      try {
        $active = Read-DreamSkinTheme -ThemeDirectory $paths.Active -SkipImageMetadata
      } catch {
        $active = $null
      }
    }
    [pscustomobject]@{
      action = $Action
      paused = Test-DreamSkinPaused -StateRoot $StateRoot
      activeTheme = if ($null -ne $active) { $active.Theme.name } else { $null }
      mediaPath = if ($null -ne $active) { $active.MediaPath } else { $null }
      mediaType = if ($null -ne $active) { $active.MediaType } else { $null }
      reveal = if ($null -ne $active) {
        Get-DreamSkinThemeMediaOpacity -Theme $active.Theme
      } else { [double]1 }
    } | ConvertTo-Json -Depth 5
  }
}
