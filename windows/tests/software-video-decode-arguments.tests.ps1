[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$Root)

$ErrorActionPreference = 'Stop'
. (Join-Path $Root 'scripts\common-windows.ps1')

$script:codex = [pscustomobject]@{ Executable = 'C:\Apps\Codex\ChatGPT.exe' }
$script:verifiedIdentity = [pscustomobject]@{ BrowserId = 'verified-browser' }

function Get-DreamSkinCodexProcesses {
  param([object]$Codex)
  throw 'Software-decode argument checks must not enumerate unrelated Codex processes.'
}
function Get-DreamSkinPortListeners {
  param([int]$Port)
  $index = $script:listenerReadIndex
  $script:listenerReadIndex += 1
  if ($index -eq 0) { return @($script:firstListeners) }
  return @($script:secondListeners)
}
function Get-DreamSkinVerifiedCdpIdentity {
  param([int]$Port, [object]$Codex)
  $script:identityCallCount += 1
  if ($script:identityMissing) { return $null }
  return $script:currentIdentity
}
function Get-CimInstance {
  [CmdletBinding()]
  param([Parameter(Position = 0)][string]$ClassName, [string]$Filter)
  $script:cimCallCount += 1
  $script:lastCimFilter = $Filter
  if ($script:cimThrows) { throw 'mock CIM failure' }
  return $script:ownerProcess
}
function Get-DreamSkinProcessExecutablePath {
  param([object]$ProcessInfo)
  if ($null -eq $ProcessInfo) { return $null }
  return "$($ProcessInfo.ExecutablePath)"
}
function Test-DreamSkinPathEqual {
  param([string]$Left, [string]$Right)
  return -not [string]::IsNullOrWhiteSpace($Left) -and
    -not [string]::IsNullOrWhiteSpace($Right) -and $Left -ieq $Right
}

function New-DreamSkinPortListener {
  param(
    [string]$Address = '127.0.0.1',
    [object]$ProcessId = 4242
  )
  return [pscustomobject]@{ LocalAddress = $Address; OwningProcess = $ProcessId }
}
function New-DreamSkinPortOwner {
  param(
    [int]$ProcessId = 4242,
    [string]$ExecutablePath = 'C:\Apps\Codex\ChatGPT.exe',
    [AllowNull()][object]$CommandLine = '"C:\Apps\Codex\ChatGPT.exe" --remote-debugging-port=9335 --disable-accelerated-video-decode'
  )
  return [pscustomobject]@{
    ProcessId = $ProcessId
    ExecutablePath = $ExecutablePath
    CommandLine = $CommandLine
  }
}
function Invoke-SoftwareDecodeArgumentFixture {
  param(
    [object[]]$FirstListeners = @(),
    [AllowNull()][object[]]$SecondListeners = $null,
    [AllowNull()][object]$OwnerProcess = $null,
    [AllowNull()][object]$CurrentIdentity = $null,
    [switch]$IdentityMissing,
    [switch]$CimThrows
  )
  $script:firstListeners = @($FirstListeners)
  $script:secondListeners = if ($null -eq $SecondListeners) {
    @($FirstListeners)
  } else {
    @($SecondListeners)
  }
  $script:ownerProcess = $OwnerProcess
  $script:currentIdentity = if ($IdentityMissing -or $null -ne $CurrentIdentity) {
    $CurrentIdentity
  } else {
    $script:verifiedIdentity
  }
  $script:identityMissing = [bool]$IdentityMissing
  $script:cimThrows = [bool]$CimThrows
  $script:listenerReadIndex = 0
  $script:cimCallCount = 0
  $script:identityCallCount = 0
  $script:lastCimFilter = ''
  $status = Get-DreamSkinCodexSoftwareVideoDecodeArgumentStatus `
    -Port 9335 -Codex $script:codex -VerifiedIdentity $script:verifiedIdentity
  return [pscustomobject]@{
    Status = $status
    CimCallCount = $script:cimCallCount
    IdentityCallCount = $script:identityCallCount
    ListenerReadCount = $script:listenerReadIndex
    LastCimFilter = $script:lastCimFilter
  }
}
function Assert-DecodeArgumentStatus {
  param([object]$Actual, [string]$Expected, [string]$Context)
  if ($Actual.Status -cne $Expected) {
    throw "$Context returned '$($Actual.Status)' instead of '$Expected'."
  }
}

$listener = New-DreamSkinPortListener
$forwarded = Invoke-SoftwareDecodeArgumentFixture `
  -FirstListeners @($listener) -OwnerProcess (New-DreamSkinPortOwner)
Assert-DecodeArgumentStatus $forwarded 'forwarded' 'Unique verified owner'
if ($forwarded.CimCallCount -ne 1 -or $forwarded.IdentityCallCount -ne 1 -or
  $forwarded.ListenerReadCount -ne 2 -or $forwarded.LastCimFilter -notlike '*ProcessId = 4242*') {
  throw 'Argument inspection did not bind to the one listener owner and recheck that owner.'
}

$dualStack = Invoke-SoftwareDecodeArgumentFixture `
  -FirstListeners @($listener, (New-DreamSkinPortListener -Address '::1')) `
  -OwnerProcess (New-DreamSkinPortOwner)
Assert-DecodeArgumentStatus $dualStack 'forwarded' 'Dual-stack listener with one owner PID'

$notForwarded = Invoke-SoftwareDecodeArgumentFixture `
  -FirstListeners @($listener) `
  -OwnerProcess (New-DreamSkinPortOwner -CommandLine '"C:\Apps\Codex\ChatGPT.exe" --remote-debugging-port=9335')
Assert-DecodeArgumentStatus $notForwarded 'not-forwarded' 'Verified owner without software-decode flag'
$unrelatedFlag = Invoke-SoftwareDecodeArgumentFixture `
  -FirstListeners @($listener) `
  -OwnerProcess (New-DreamSkinPortOwner -CommandLine '"C:\Apps\Codex\ChatGPT.exe" --remote-debugging-port=9335')
Assert-DecodeArgumentStatus $unrelatedFlag 'not-forwarded' 'Unrelated process carrying the same flag'
$quotedPath = '"C:\Apps\Codex\ChatGPT.exe" --remote-debugging-port=9335 --user-data-dir="C:\Users\Example\Profile --disable-accelerated-video-decode Data"'
$flagInsideQuotedPath = Invoke-SoftwareDecodeArgumentFixture `
  -FirstListeners @($listener) -OwnerProcess (New-DreamSkinPortOwner -CommandLine $quotedPath)
Assert-DecodeArgumentStatus $flagInsideQuotedPath 'not-forwarded' 'Flag text inside a quoted user-data-dir path'
if (Test-DreamSkinCommandLineStandaloneArgument -CommandLine $quotedPath `
  -Argument '--disable-accelerated-video-decode') {
  throw 'A flag fragment inside a quoted user-data-dir path was treated as a standalone argument.'
}
$standaloneAfterQuotedPath = Invoke-SoftwareDecodeArgumentFixture `
  -FirstListeners @($listener) `
  -OwnerProcess (New-DreamSkinPortOwner -CommandLine ($quotedPath + ' --disable-accelerated-video-decode'))
Assert-DecodeArgumentStatus $standaloneAfterQuotedPath 'forwarded' 'Standalone flag after a quoted user-data-dir path'

$identityMismatch = Invoke-SoftwareDecodeArgumentFixture `
  -FirstListeners @($listener) -OwnerProcess (New-DreamSkinPortOwner) `
  -CurrentIdentity ([pscustomobject]@{ BrowserId = 'replacement-browser' })
Assert-DecodeArgumentStatus $identityMismatch 'uninspectable' 'Replaced verified CDP identity'
if ($identityMismatch.CimCallCount -ne 0) {
  throw 'A replaced CDP identity reached command-line inspection for its PID.'
}
$ownerChanged = Invoke-SoftwareDecodeArgumentFixture `
  -FirstListeners @($listener) `
  -SecondListeners @((New-DreamSkinPortListener -ProcessId 4243)) `
  -OwnerProcess (New-DreamSkinPortOwner)
Assert-DecodeArgumentStatus $ownerChanged 'uninspectable' 'Port owner replaced during inspection'
if ($ownerChanged.CimCallCount -ne 1) {
  throw 'The listener owner was not rechecked after process inspection.'
}

foreach ($rejected in @(
  (Invoke-SoftwareDecodeArgumentFixture -FirstListeners @() -OwnerProcess (New-DreamSkinPortOwner)),
  (Invoke-SoftwareDecodeArgumentFixture `
    -FirstListeners @($listener, (New-DreamSkinPortListener -ProcessId 4243)) `
    -OwnerProcess (New-DreamSkinPortOwner)),
  (Invoke-SoftwareDecodeArgumentFixture `
    -FirstListeners @((New-DreamSkinPortListener -Address '0.0.0.0')) `
    -OwnerProcess (New-DreamSkinPortOwner)),
  (Invoke-SoftwareDecodeArgumentFixture `
    -FirstListeners @((New-DreamSkinPortListener -ProcessId 'invalid')) `
    -OwnerProcess (New-DreamSkinPortOwner)),
  (Invoke-SoftwareDecodeArgumentFixture `
    -FirstListeners @($listener) -OwnerProcess (New-DreamSkinPortOwner) -IdentityMissing),
  (Invoke-SoftwareDecodeArgumentFixture `
    -FirstListeners @($listener) `
    -OwnerProcess (New-DreamSkinPortOwner -ExecutablePath 'C:\Other\ChatGPT.exe')),
  (Invoke-SoftwareDecodeArgumentFixture `
    -FirstListeners @($listener) `
    -OwnerProcess (New-DreamSkinPortOwner -CommandLine '"C:\Apps\Codex\ChatGPT.exe" --disable-accelerated-video-decode')),
  (Invoke-SoftwareDecodeArgumentFixture `
    -FirstListeners @($listener) -OwnerProcess (New-DreamSkinPortOwner -CommandLine $null)),
  (Invoke-SoftwareDecodeArgumentFixture -FirstListeners @($listener) -OwnerProcess $null),
  (Invoke-SoftwareDecodeArgumentFixture `
    -FirstListeners @($listener) -OwnerProcess (New-DreamSkinPortOwner) -CimThrows)
)) {
  Assert-DecodeArgumentStatus $rejected 'uninspectable' 'Unsafe or drifted port ownership'
}

Write-Output 'PASS: software decode arguments follow the unique verified TCP owner and fail closed.'
