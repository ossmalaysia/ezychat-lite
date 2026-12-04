<#
.SYNOPSIS
  Switches this computer's installed EzyChat (Lite or Enterprise) to a dev build, back to the latest
  release, or back to the program it ran before. Data, WhatsApp logins, agents and settings never move.

.DESCRIPTION
  Owner rule 2026-12-04: the owner's own install runs dev builds of the newest source on its real data, and
  can go back to the latest release any time. Design and decision log: docs/dev-builds.md.

  Every switch follows the steps of the app's own update helper (apps/desktop/src/updater/install.ts):
    1. Administrator check; the installer is checked (SHA-256; a release also its Anchor Sprint signature);
    2. a new stage under ProgramData locked to SYSTEM + Administrators gets the installer, a copy of the
       current program folder (`old-app`) and a copy of the database (`db\`), taken while the app is stopped;
    3. the background service and every process of the program folder stop (one program at a time);
    4. the new program goes into the same Program Files folder (installer `/S /D=`, or a mirror copy for
       -Rollback), so the service never runs files ordinary users can change (security invariant);
    5. checks: the expected program is there, its database migrations are not older than the database,
       then the service starts and /api/health answers with the app, edition, mode "service" and version;
    6. any failure (stopping included) puts the old program back and starts it; if that fails too, both
       errors and the path of the kept copy are printed.
  It never deletes data or a WhatsApp login: only stages (an installer, program files and a database copy)
  beyond the newest 3 are removed.

  -Build <folder>   install a folder made by dev-build.ps1 (checks build.json and the installer's SHA-256).
  -Latest           download the newest release (Lite: GitHub; Enterprise: dl.ezychat.ai), check SHA-256,
                    size and the Anchor Sprint Pte. Ltd. signature, and install it.
  -Rollback         put back the program from before the last switch (one step further each time).
  -List             show what runs now, the kept program copies and the builds in D:\ezychat-builds.

.EXAMPLE
  pwsh -File scripts\switch-build.ps1 -Edition enterprise -Build D:\ezychat-builds\enterprise-0.1.43-…
.EXAMPLE
  pwsh -File scripts\switch-build.ps1 -Edition enterprise -Latest
#>
[CmdletBinding(DefaultParameterSetName = 'List')]
param(
  [Parameter(Mandatory, ParameterSetName = 'Build')]
  [Parameter(Mandatory, ParameterSetName = 'Latest')]
  [Parameter(Mandatory, ParameterSetName = 'Rollback')]
  [Parameter(Mandatory, ParameterSetName = 'List')]
  [ValidateSet('lite', 'enterprise')][string]$Edition,
  [Parameter(Mandatory, ParameterSetName = 'Build')][string]$Build,
  [Parameter(Mandatory, ParameterSetName = 'Latest')][switch]$Latest,
  [Parameter(Mandatory, ParameterSetName = 'Rollback')][switch]$Rollback,
  [Parameter(ParameterSetName = 'List')][switch]$List,
  [Parameter(Mandatory, ParameterSetName = 'SelfTest')][switch]$SelfTest,
  [string]$BuildsRoot = $(if (Test-Path -LiteralPath 'D:') { 'D:\ezychat-builds' } else { Join-Path $HOME 'ezychat-builds' })
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version Latest

# ---------------------------------------------------------------- pure parts (covered by -SelfTest)

# Program copies kept for -Rollback (each is a whole program folder, ~0.5 GB, plus a database copy).
$KEEP_PROGRAM_COPIES = 3
# SIDs that may own or write a stage: SYSTEM, Administrators, TrustedInstaller, CREATOR OWNER.
$TRUSTED_SIDS = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464', 'S-1-3-0')

function Get-EditionInfo([string]$Name) {
  # Upgrade contracts from apps/desktop/src/product.ts (Lite) and the Enterprise product: never change.
  switch ($Name) {
    'lite' {
      return @{ Edition = 'lite'; ProductName = 'EzyChat Lite'; AppDirName = 'wa-team-inbox'; ServiceId = 'wa-team-inbox'
        Feed = 'https://api.github.com/repos/ossmalaysia/ezychat-lite/releases/latest'; FeedKind = 'github'; AssetPrefix = 'EzyChat-Lite-' }
    }
    'enterprise' {
      return @{ Edition = 'enterprise'; ProductName = 'EzyChat Enterprise'; AppDirName = 'ezychat-enterprise'; ServiceId = 'ezychat-enterprise'
        Feed = 'https://dl.ezychat.ai/enterprise/latest.json'; FeedKind = 'manifest'; AssetPrefix = 'EzyChat-Enterprise-' }
    }
  }
  throw "Unknown edition $Name"
}

<# The Windows installer of a release feed: { version, name, url, sha256, size }. Refuses anything unexpected. #>
function Select-WinAsset($Feed, [hashtable]$Info) {
  $suffix = '-win-x64.exe'
  if ($Info.FeedKind -eq 'github') {
    $version = ([string]$Feed.tag_name) -replace '^v', ''
    $asset = @($Feed.assets | Where-Object { ([string]$_.name).StartsWith($Info.AssetPrefix) -and ([string]$_.name).EndsWith($suffix) })
    if ($asset.Count -ne 1) { throw 'The release has no single Windows installer' }
    $digest = [string]$asset[0].digest
    if ($digest -notmatch '^sha256:([0-9a-fA-F]{64})$') { throw 'The release installer has no SHA-256 digest' }
    $result = @{ version = $version; name = [string]$asset[0].name; url = [string]$asset[0].browser_download_url; sha256 = $Matches[1].ToLowerInvariant(); size = [long]$asset[0].size }
  } else {
    $version = [string]$Feed.version
    $asset = @($Feed.assets | Where-Object { ([string]$_.name).StartsWith($Info.AssetPrefix) -and ([string]$_.name).EndsWith($suffix) })
    if ($asset.Count -ne 1) { throw 'The release has no single Windows installer' }
    $sha = [string]$asset[0].sha256
    if ($sha -notmatch '^[0-9a-fA-F]{64}$') { throw 'The release installer has no SHA-256' }
    $result = @{ version = $version; name = [string]$asset[0].name; url = [string]$asset[0].url; sha256 = $sha.ToLowerInvariant(); size = [long]$asset[0].size }
  }
  if ($result.version -notmatch '^\d+\.\d+\.\d+$') { throw "Unexpected release version '$($result.version)'" }
  if (-not $result.name.Contains($result.version)) { throw 'The installer name does not match the release version' }
  $uri = [Uri]$result.url
  $hosts = @('github.com', 'objects.githubusercontent.com', 'dl.ezychat.ai')
  if ($uri.Scheme -ne 'https' -or $hosts -notcontains $uri.Host) { throw "Unexpected download address $($result.url)" }
  if ($result.size -le 0) { throw 'The release installer has no size' }
  return $result
}

<# A dev-build.ps1 installer: …-win-x64-DEV-<commit>[-core-<lite commit>].exe (never a release file name). #>
function Test-DevInstallerName([string]$Path) {
  return [IO.Path]::GetFileName($Path) -match '-win-x64-DEV-[0-9a-f]{7,40}(-core-[0-9a-f]{7,40})?\.exe$'
}

<# The publisher check of the nightly updater (apps/desktop/src/updater/nightly.ts): the subject's CN exactly. #>
function Test-Signer([string]$Subject) {
  return $Subject -match '(^|,\s*)CN="?Anchor Sprint Pte\. Ltd\."?(,|$)'
}

<# True when $Path is $Root itself or inside it (no `..` tricks: both are made absolute first). #>
function Test-IsUnder([string]$Path, [string]$Root) {
  $p = [IO.Path]::GetFullPath($Path).TrimEnd('\')
  $r = [IO.Path]::GetFullPath($Root).TrimEnd('\')
  return $p.Equals($r, [StringComparison]::OrdinalIgnoreCase) -or $p.StartsWith("$r\", [StringComparison]::OrdinalIgnoreCase)
}

<# Stage folder names (yyyyMMdd-HHmmss[-rolledback]) beyond the newest $Keep: the ones a switch prunes. #>
function Get-StagesToPrune([string[]]$Names, [int]$Keep) {
  $stages = @($Names | Where-Object { $_ -match '^\d{8}-\d{6}(-rolledback)?$' } | Sort-Object -Descending)
  if ($stages.Count -le $Keep) { return @() }
  return @($stages[$Keep..($stages.Count - 1)])
}

<# SQLite keeps PRAGMA user_version as a big-endian 32-bit number at byte 60 of the file header. #>
function Read-UserVersion([byte[]]$Header) {
  if ($Header.Length -lt 64) { return $null }
  $magic = [Text.Encoding]::ASCII.GetString($Header, 0, 15)
  if ($magic -ne 'SQLite format 3') { return $null }
  return ([int]$Header[60] -shl 24) -bor ([int]$Header[61] -shl 16) -bor ([int]$Header[62] -shl 8) -bor [int]$Header[63]
}

<# The highest NNN of NNN_*.sql names (the user_version of a fully migrated database). #>
function Get-HighestMigration([string[]]$Names) {
  $numbers = @($Names | Where-Object { $_ -match '^(\d{3,})_.*\.sql$' } | ForEach-Object { [int]($_ -replace '^(\d+)_.*$', '$1') })
  if ($numbers.Count -eq 0) { return $null }
  return ($numbers | Measure-Object -Maximum).Maximum
}

if ($SelfTest) {
  $failures = 0
  function Assert-That([bool]$Ok, [string]$What) { if (-not $Ok) { Write-Host "FAIL: $What"; $script:failures++ } }
  $ent = Get-EditionInfo 'enterprise'
  $manifest = '{"version":"0.1.43","assets":[{"name":"EzyChat-Enterprise-0.1.43-mac-arm64.dmg","url":"https://dl.ezychat.ai/a.dmg","sha256":"' + ('a' * 64) + '","size":1},{"name":"EzyChat-Enterprise-0.1.43-win-x64.exe","url":"https://dl.ezychat.ai/enterprise/v0.1.43/EzyChat-Enterprise-0.1.43-win-x64.exe","sha256":"' + ('B' * 64) + '","size":209363192}]}' | ConvertFrom-Json
  $a = Select-WinAsset $manifest $ent
  Assert-That ($a.version -eq '0.1.43' -and $a.sha256 -eq ('b' * 64) -and $a.size -eq 209363192) 'Enterprise manifest asset'
  $lite = Get-EditionInfo 'lite'
  $gh = '{"tag_name":"v0.1.98","assets":[{"name":"EzyChat-Lite-0.1.98-win-x64.exe","browser_download_url":"https://github.com/ossmalaysia/ezychat-lite/releases/download/v0.1.98/EzyChat-Lite-0.1.98-win-x64.exe","digest":"sha256:' + ('c' * 64) + '","size":163611024}]}' | ConvertFrom-Json
  $b = Select-WinAsset $gh $lite
  Assert-That ($b.version -eq '0.1.98' -and $b.sha256 -eq ('c' * 64)) 'Lite GitHub asset'
  $bad = @(
    @{ what = 'foreign host'; fix = { param($j) $j.assets[0].browser_download_url = 'https://evil.example/EzyChat-Lite-0.1.98-win-x64.exe' } },
    @{ what = 'missing digest'; fix = { param($j) $j.assets[0].digest = '' } },
    @{ what = 'plain http'; fix = { param($j) $j.assets[0].browser_download_url = 'http://github.com/x/EzyChat-Lite-0.1.98-win-x64.exe' } }
  )
  foreach ($case in $bad) {
    $j = $gh | ConvertTo-Json -Depth 5 | ConvertFrom-Json
    & $case.fix $j
    $threw = $false
    try { Select-WinAsset $j $lite | Out-Null } catch { $threw = $true }
    Assert-That $threw "refuses $($case.what)"
  }
  Assert-That (Test-Signer 'CN=Anchor Sprint Pte. Ltd., O=Anchor Sprint Pte. Ltd., L=Singapore, C=SG') 'signer: real subject'
  Assert-That (Test-Signer 'CN="Anchor Sprint Pte. Ltd.", O=Anchor Sprint Pte. Ltd.') 'signer: quoted CN'
  Assert-That (-not (Test-Signer 'CN=Evil Ltd, O=Anchor Sprint Pte. Ltd.')) 'signer: O only'
  Assert-That (-not (Test-Signer 'CN=XAnchor Sprint Pte. Ltd.')) 'signer: prefix'
  Assert-That (-not (Test-Signer 'CN=Anchor Sprint Pte. Ltd.Evil')) 'signer: suffix'
  Assert-That (Test-DevInstallerName 'D:\b\EzyChat-Enterprise-0.1.43-win-x64-DEV-aed7204-core-cf2a3715.exe') 'dev name: Enterprise'
  Assert-That (Test-DevInstallerName 'EzyChat-Lite-0.1.98-win-x64-DEV-cf2a3715.exe') 'dev name: Lite'
  Assert-That (-not (Test-DevInstallerName 'EzyChat-Enterprise-0.1.43-win-x64.exe')) 'dev name: a release file'
  Assert-That (-not (Test-DevInstallerName 'EzyChat-Lite-0.1.98-win-x64-DEV-evil.exe')) 'dev name: not a commit'
  Assert-That (Test-IsUnder 'C:\ProgramData\x-switch\20261204-120000' 'C:\ProgramData\x-switch') 'path inside'
  Assert-That (-not (Test-IsUnder 'C:\ProgramData\x-switch\..\x\data' 'C:\ProgramData\x-switch')) 'path with ..'
  Assert-That (-not (Test-IsUnder 'C:\ProgramData\x-switch2' 'C:\ProgramData\x-switch')) 'sibling with the same prefix'
  $prune = @(Get-StagesToPrune @('20261201-010101', '20261203-010101-rolledback', 'current.json', '20261204-010101', '20261202-010101', 'notes') 3)
  Assert-That (($prune -join ',') -eq '20261201-010101') "prunes only the oldest stage (got '$($prune -join ',')')"
  Assert-That (@(Get-StagesToPrune @('20261201-010101') 3).Count -eq 0) 'keeps all when few'
  $header = [byte[]]::new(100)
  [Text.Encoding]::ASCII.GetBytes('SQLite format 3').CopyTo($header, 0)
  $header[63] = 47; $header[62] = 1
  Assert-That ((Read-UserVersion $header) -eq 303) 'user_version from the header'
  Assert-That ($null -eq (Read-UserVersion ([byte[]]::new(100)))) 'not a SQLite file'
  Assert-That ((Get-HighestMigration @('001_init.sql', '047_media_thumb_own.sql', '010_x.sql', 'README.md')) -eq 47) 'highest migration'
  Assert-That ($null -eq (Get-HighestMigration @('README.md'))) 'no migrations'
  if ($failures -gt 0) { Write-Host "SELFTEST FAILED ($failures)"; exit 1 }
  Write-Host 'SELFTEST OK'
  exit 0
}

# ---------------------------------------------------------------- machine parts

$info = Get-EditionInfo $Edition
$machineDir = Join-Path $env:ProgramData $info.AppDirName
$switchRoot = Join-Path $env:ProgramData "$($info.AppDirName)-switch"
$serviceXml = Join-Path $machineDir "service\$($info.ServiceId).xml"

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this as Administrator (right-click Terminal → Run as administrator), then run the same command again.'
  }
}

function Assert-NotLink([string]$Path) {
  $item = Get-Item -LiteralPath $Path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refusing a link: $Path" }
}

<#
  Refuses a folder that an ordinary user owns or may write (ProgramData lets any user create folders,
  so a stage could be planted before the first switch). Same idea as Assert-Locked in the update helper.
#>
function Assert-Locked([string]$Path) {
  Assert-NotLink $Path
  $acl = Get-Acl -LiteralPath $Path
  $sid = [Security.Principal.SecurityIdentifier]
  $owner = $acl.GetOwner($sid).Value
  if ($TRUSTED_SIDS -notcontains $owner) { throw "Not protected (owner $owner): $Path" }
  $write = [Security.AccessControl.FileSystemRights]'WriteData, AppendData, WriteExtendedAttributes, WriteAttributes, Delete, DeleteSubdirectoriesAndFiles, ChangePermissions, TakeOwnership'
  foreach ($rule in $acl.GetAccessRules($true, $true, $sid)) {
    if ($rule.AccessControlType -ne 'Allow') { continue }
    if (($rule.FileSystemRights -band $write) -and $TRUSTED_SIDS -notcontains $rule.IdentityReference.Value) {
      throw "Not protected ($($rule.IdentityReference.Value) may write): $Path"
    }
  }
}

<# The program folder: the service's runtime when the service is installed, else the installer's own record. #>
function Get-InstallDir {
  try {
    # Locked to SYSTEM + Administrators: without Administrator rights this falls back to the installer record.
    if (Test-Path -LiteralPath $serviceXml) {
      $config = New-Object Xml.XmlDocument; $config.XmlResolver = $null; $config.Load($serviceXml)
      $exe = [string]$config.service.executable
      if ($exe) { return Split-Path -Parent $exe }
    }
  } catch [UnauthorizedAccessException] { }
  $keys = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
  foreach ($k in $keys) {
    $hit = Get-ItemProperty $k -ErrorAction SilentlyContinue | Where-Object { $_.PSObject.Properties['DisplayName'] -and ([string]$_.DisplayName).StartsWith($info.ProductName) -and $_.PSObject.Properties['InstallLocation'] } | Select-Object -First 1
    if ($hit -and $hit.InstallLocation) { return ([string]$hit.InstallLocation).TrimEnd('\') }
  }
  return Join-Path $env:ProgramFiles $info.ProductName
}

function Get-InstalledVersion([string]$ProgramDir) {
  $pkg = Join-Path $ProgramDir 'resources\app.asar.unpacked\dist\package.json'
  if (-not (Test-Path -LiteralPath $pkg)) { return $null }
  return [string](Get-Content -LiteralPath $pkg -Raw | ConvertFrom-Json).version
}

function Get-AsarHash([string]$ProgramDir) {
  $asar = Join-Path $ProgramDir 'resources\app.asar'
  if (-not (Test-Path -LiteralPath $asar)) { return $null }
  return (Get-FileHash -LiteralPath $asar -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-ServiceOrNull { Get-Service -Name $info.ServiceId -ErrorAction SilentlyContinue }

<# Copies $From to $To exactly (robocopy /MIR: missing files added, changed replaced, extra removed). #>
function Copy-Mirror([string]$From, [string]$To) {
  # /MIR also removes files that are not in $From: never point it at the data folder.
  if ((Test-IsUnder $To $machineDir) -or (Test-IsUnder $machineDir $To)) { throw "Refusing to mirror into the data folder: $To" }
  robocopy $From $To /MIR /R:5 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copying $From to $To failed (robocopy $LASTEXITCODE)" }
}

<#
  Refuses a program whose database migrations are older than the data's database: an older server
  never migrates back and would run on tables it does not know. Called while the service is stopped,
  so the header is current (a clean stop checkpoints the WAL). Enterprise's own extension migrations
  are not compared (docs/dev-builds.md).
#>
function Assert-SchemaFits([string]$ProgramDir) {
  $db = Join-Path $machineDir 'app.db'
  if (-not (Test-Path -LiteralPath $db)) { return }
  $migrations = Join-Path $ProgramDir 'resources\app.asar.unpacked\dist\server\migrations'
  if (-not (Test-Path -LiteralPath $migrations)) { return }
  $highest = Get-HighestMigration @(Get-ChildItem -LiteralPath $migrations -File | ForEach-Object Name)
  $stream = [IO.File]::Open($db, 'Open', 'Read', 'ReadWrite')
  try { $header = [byte[]]::new(100); [void]$stream.Read($header, 0, 100) } finally { $stream.Dispose() }
  $current = Read-UserVersion $header
  if ($null -ne $highest -and $null -ne $current -and $current -gt $highest) {
    throw "The database is at migration $current, newer than this program knows ($highest). Install a newer build instead; the database copy in the stage is from before this switch."
  }
}

<# Stops the service and every process that runs from the program folder (app windows, tray). #>
function Stop-App([string]$ProgramDir) {
  $svc = Get-ServiceOrNull
  if ($svc -and $svc.Status -ne 'Stopped') {
    Write-Host "Stopping the $($info.ServiceId) service…"
    Stop-Service -Name $info.ServiceId
    (Get-Service -Name $info.ServiceId).WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60))
  }
  $deadline = [DateTime]::UtcNow.AddSeconds(60)
  do {
    $running = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and (Test-IsUnder $_.ExecutablePath $ProgramDir) })
    if ($running.Count -eq 0) { return }
    Write-Host "Closing $($running.Count) $($info.ProductName) process(es)…"
    $running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "$($info.ProductName) did not close in 60 seconds."
}

<# Starts the service (when installed) and waits for the expected version to answer /api/health. #>
function Start-AndCheck([string]$ExpectedVersion) {
  $svc = Get-ServiceOrNull
  if (-not $svc) {
    Write-Host 'No background service on this computer: open the app from the Start menu.'
    return
  }
  Start-Service -Name $info.ServiceId
  (Get-Service -Name $info.ServiceId).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
  $portFile = Join-Path $machineDir 'run\port.json'
  $deadline = [DateTime]::UtcNow.AddSeconds(90)
  while ([DateTime]::UtcNow -lt $deadline) {
    try {
      $port = [int](Get-Content -LiteralPath $portFile -Raw | ConvertFrom-Json).port
      if ($port -ge 1 -and $port -le 65535) {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 2
        $edition = if ($health.PSObject.Properties['edition']) { [string]$health.edition } else { 'lite' }
        if ($health.app -eq 'wa-team-inbox' -and $edition -eq $info.Edition -and $health.mode -eq 'service' -and $health.version -eq $ExpectedVersion) {
          Write-Host "Running: $($info.ProductName) $ExpectedVersion on port $port."
          return
        }
      }
    } catch { }
    Start-Sleep -Milliseconds 500
  }
  throw "The service did not answer as $($info.ProductName) $ExpectedVersion in 90 seconds"
}

<# Locks the switch folder to SYSTEM + Administrators and makes a new stage in it. #>
function New-Stage {
  if (-not (Test-Path -LiteralPath $switchRoot)) { New-Item -ItemType Directory -Path $switchRoot | Out-Null }
  Assert-NotLink $switchRoot
  icacls $switchRoot /setowner '*S-1-5-32-544' /Q | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'Cannot secure the switch folder' }
  icacls $switchRoot /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /Q | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'Cannot secure the switch folder' }
  Assert-Locked $switchRoot
  $stage = Join-Path $switchRoot (Get-Date -Format 'yyyyMMdd-HHmmss')
  if (Test-Path -LiteralPath $stage) { throw 'A stage with this name exists already: wait a moment and run it again.' }
  New-Item -ItemType Directory -Path $stage | Out-Null
  Assert-Locked $stage
  return $stage
}

function Write-Current([hashtable]$Current) {
  $Current.at = (Get-Date).ToUniversalTime().ToString('o')
  $Current | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $switchRoot 'current.json') -Encoding utf8
}

function Remove-OldStages {
  $names = @(Get-ChildItem -LiteralPath $switchRoot -Directory | ForEach-Object Name)
  foreach ($name in @(Get-StagesToPrune $names $KEEP_PROGRAM_COPIES)) {
    $path = Join-Path $switchRoot $name
    if (-not (Test-IsUnder $path $switchRoot)) { continue }
    Assert-NotLink $path
    # A stage holds an installer, program files and a database copy: never the live data or a login.
    Remove-Item -LiteralPath $path -Recurse -Force
    Write-Host "Removed an old program copy: $name"
  }
}

<#
  One switch. $Place puts the new program into the program folder; $Verify throws when the program there
  is not the expected one. Every step after the stage is made is undone on failure.
#>
function Invoke-Switch([string]$Expected, [scriptblock]$Place, [scriptblock]$Verify, [hashtable]$Current) {
  $programDir = Get-InstallDir
  if (-not (Test-Path -LiteralPath (Join-Path $programDir "$($info.ProductName).exe"))) {
    throw "$($info.ProductName) is not installed in $programDir. Install it once with its normal installer first."
  }
  Assert-NotLink $programDir
  $oldVersion = Get-InstalledVersion $programDir
  $oldAsar = Get-AsarHash $programDir
  $stage = New-Stage
  $backup = Join-Path $stage 'old-app'
  Write-Host "Keeping a copy of $($info.ProductName) $oldVersion in $stage…"
  Copy-Mirror $programDir $backup
  if ((Get-AsarHash $backup) -ne $oldAsar) { throw 'The program copy does not match the program: nothing was changed.' }
  @{ from = @{ version = $oldVersion; appAsarSha256 = $oldAsar }; to = $Current } | ConvertTo-Json -Depth 6 |
    Set-Content -LiteralPath (Join-Path $stage 'stage.json') -Encoding utf8
  $stopped = $false
  try {
    $stopped = $true
    Stop-App $programDir
    # The app is stopped: a consistent copy of the database (kept in the locked stage, pruned with it).
    $dbCopy = Join-Path $stage 'db'
    New-Item -ItemType Directory -Path $dbCopy | Out-Null
    foreach ($name in @('app.db', 'app.db-wal', 'app.db-shm')) {
      $file = Join-Path $machineDir $name
      if (Test-Path -LiteralPath $file) { Copy-Item -LiteralPath $file -Destination $dbCopy }
    }
    & $Place $programDir $stage
    & $Verify $programDir
    Assert-SchemaFits $programDir
    Start-AndCheck $Expected
  } catch {
    $first = $_
    Write-Host "Switch failed: $($first.Exception.Message)"
    if ($stopped) {
      try {
        Write-Host "Putting $($info.ProductName) $oldVersion back…"
        Stop-App $programDir
        Copy-Mirror $backup $programDir
        if ((Get-AsarHash $programDir) -ne $oldAsar) { throw 'the restored program does not match its copy' }
        Start-AndCheck $oldVersion
        Write-Host "$($info.ProductName) $oldVersion runs again. Your data was not touched."
      } catch {
        Write-Host "UNDO FAILED: $($_.Exception.Message)"
        Write-Host "The previous program is kept in $backup and the database copy in $stage\db."
        Write-Host "Your data folder $machineDir was not touched. Copy $backup back to $programDir and start the service."
      }
    }
    throw $first
  }
  Write-Current $Current
  Remove-OldStages
}

<#
  The installer step for -Build and -Latest: copy the installer ($script:InstallerPath) into the stage,
  check it there ($script:CheckInstaller), run it silently. Script-scope values, not closures:
  GetNewClosure would hide this script's own functions from the block.
#>
$PlaceInstaller = {
  param([string]$ProgramDir, [string]$Stage)
  $private = Join-Path $Stage 'installer.exe'
  Copy-Item -LiteralPath $script:InstallerPath -Destination $private
  & $script:CheckInstaller $private
  Write-Host 'Installing…'
  $process = Start-Process -FilePath $private -ArgumentList @('/S', ('/D=' + $ProgramDir)) -Wait -PassThru -WindowStyle Hidden
  if ($process.ExitCode -ne 0) { throw "The installer failed (exit $($process.ExitCode))" }
}

# ---------------------------------------------------------------- actions

if ($PSCmdlet.ParameterSetName -eq 'List') {
  $programDir = Get-InstallDir
  Write-Host "$($info.ProductName) in $programDir"
  Write-Host "  installed version: $(Get-InstalledVersion $programDir)"
  $stages = $null
  try {
    if (Test-Path -LiteralPath $switchRoot) { $stages = @(Get-ChildItem -LiteralPath $switchRoot -Directory -ErrorAction Stop | Sort-Object Name -Descending) }
    $current = Join-Path $switchRoot 'current.json'
    if (Test-Path -LiteralPath $current) { Write-Host "  last switch: $((Get-Content -LiteralPath $current -Raw -ErrorAction Stop).Trim())" }
  } catch [UnauthorizedAccessException] {
    Write-Host '  (run as Administrator to see the last switch and the kept program copies)'
  }
  if ($stages) {
    Write-Host 'Program copies kept for -Rollback (newest first):'
    foreach ($s in $stages) {
      $json = Join-Path $s.FullName 'stage.json'
      $from = if (Test-Path -LiteralPath $json) { (Get-Content -LiteralPath $json -Raw | ConvertFrom-Json).from.version } else { '?' }
      Write-Host "  $($s.Name)  (program $from)"
    }
  }
  if (Test-Path -LiteralPath $BuildsRoot) {
    Write-Host "Builds in ${BuildsRoot}:"
    Get-ChildItem -LiteralPath $BuildsRoot -Directory -Filter "$Edition-*" | Sort-Object Name -Descending | ForEach-Object { Write-Host "  $($_.FullName)" }
  }
  exit 0
}

Assert-Admin

if ($PSCmdlet.ParameterSetName -eq 'Build') {
  $folder = (Resolve-Path -LiteralPath $Build).Path
  Assert-NotLink $folder
  $meta = Get-Content -LiteralPath (Join-Path $folder 'build.json') -Raw | ConvertFrom-Json
  if ($meta.edition -ne $Edition) { throw "This is a $($meta.edition) build, not $Edition" }
  $installer = Join-Path $folder ([IO.Path]::GetFileName([string]$meta.installer.name))
  if (-not (Test-DevInstallerName $installer)) { throw 'Not a dev build installer (…-win-x64-DEV-<commit>.exe): use -Latest for a release.' }
  Assert-NotLink $installer
  $wantInstaller = ([string]$meta.installer.sha256).ToLowerInvariant()
  $wantAsar = ([string]$meta.appAsarSha256).ToLowerInvariant()
  $checkInstaller = {
    param([string]$Path)
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $wantInstaller) { throw 'The installer does not match build.json' }
  }
  & $checkInstaller $installer
  $verify = { param([string]$ProgramDir) if ((Get-AsarHash $ProgramDir) -ne $wantAsar) { throw 'The installed program is not this build' } }
  $current = @{ kind = 'build'; folder = $folder; version = [string]$meta.version; lite = $meta.lite; enterprise = $meta.enterprise }
  $script:InstallerPath = $installer; $script:CheckInstaller = $checkInstaller
  Invoke-Switch ([string]$meta.version) $PlaceInstaller $verify $current
  Write-Host "Done. $($info.ProductName) now runs the dev build $([IO.Path]::GetFileName($folder)). Open the app again if you use its window."
  exit 0
}

if ($PSCmdlet.ParameterSetName -eq 'Latest') {
  Write-Host "Reading the newest $($info.ProductName) release…"
  $feed = Invoke-RestMethod -Uri $info.Feed -Headers @{ 'User-Agent' = 'ezychat-switch-build' } -TimeoutSec 30
  $asset = Select-WinAsset $feed $info
  $download = Join-Path ([IO.Path]::GetTempPath()) ('ezychat-switch-' + [Guid]::NewGuid().ToString('N') + '.exe')
  try {
    Write-Host "Downloading $($asset.name) ($([math]::Round($asset.size / 1MB)) MB)…"
    Invoke-WebRequest -Uri $asset.url -OutFile $download -TimeoutSec 900 -MaximumRedirection 5
    if ((Get-Item -LiteralPath $download).Length -ne $asset.size) { throw 'The download has the wrong size' }
    $wantSha = $asset.sha256
    $checkInstaller = {
      param([string]$Path)
      if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $wantSha) { throw 'The download does not match the release SHA-256' }
      $sig = Get-AuthenticodeSignature -LiteralPath $Path
      if ($sig.Status -ne 'Valid' -or -not $sig.SignerCertificate -or -not (Test-Signer $sig.SignerCertificate.Subject)) {
        throw 'The installer is not signed by Anchor Sprint Pte. Ltd.'
      }
    }
    & $checkInstaller $download
    $wantVersion = $asset.version
    $verify = { param([string]$ProgramDir) if ((Get-InstalledVersion $ProgramDir) -ne $wantVersion) { throw 'The installed version is not the release' } }
    $script:InstallerPath = $download; $script:CheckInstaller = $checkInstaller
    Invoke-Switch $asset.version $PlaceInstaller $verify @{ kind = 'release'; version = $asset.version; sha256 = $asset.sha256 }
  } finally {
    Remove-Item -LiteralPath $download -Force -ErrorAction SilentlyContinue
  }
  Write-Host "Done. $($info.ProductName) $($asset.version) (the latest release) runs again."
  exit 0
}

if ($PSCmdlet.ParameterSetName -eq 'Rollback') {
  if (-not (Test-Path -LiteralPath $switchRoot)) { throw 'No earlier switch to undo.' }
  Assert-Locked $switchRoot
  $candidate = Get-ChildItem -LiteralPath $switchRoot -Directory | Where-Object { $_.Name -match '^\d{8}-\d{6}$' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'old-app')) } |
    Sort-Object Name -Descending | Select-Object -First 1
  if (-not $candidate) { throw 'No program copy left to go back to.' }
  $source = Join-Path $candidate.FullName 'old-app'
  Assert-Locked $candidate.FullName
  Assert-Locked $source
  $recorded = (Get-Content -LiteralPath (Join-Path $candidate.FullName 'stage.json') -Raw | ConvertFrom-Json).from
  $wantAsar = [string]$recorded.appAsarSha256
  $version = [string]$recorded.version
  if (-not $wantAsar -or -not $version) { throw "The stage $($candidate.Name) has no record of its program." }
  if ((Get-AsarHash $source) -ne $wantAsar) { throw "The program copy in $($candidate.Name) does not match its record: refusing it." }
  Write-Host "Going back to $($info.ProductName) $version (from $($candidate.Name))…"
  $place = { param([string]$ProgramDir, [string]$Stage) Copy-Mirror $source $ProgramDir }
  $verify = { param([string]$ProgramDir) if ((Get-AsarHash $ProgramDir) -ne $wantAsar) { throw 'The restored program does not match its copy' } }
  Invoke-Switch $version $place $verify @{ kind = 'rollback'; version = $version; stage = $candidate.Name }
  Rename-Item -LiteralPath $candidate.FullName -NewName "$($candidate.Name)-rolledback"
  Write-Host "Done. $($info.ProductName) $version runs again. Run -Rollback again to go one step further back."
  exit 0
}
