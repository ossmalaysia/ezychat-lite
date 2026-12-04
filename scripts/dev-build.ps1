<#
.SYNOPSIS
  Builds an EzyChat Windows installer from source into its own new folder (never over an older build).

.DESCRIPTION
  Owner rule 2026-12-04: the owner's own install runs dev builds of the newest source, on its real numbers,
  logins, agents and settings, and can go back to the latest release any time. This script only builds;
  `switch-build.ps1` (run as Administrator) installs a build, and `-Latest` goes back to the release.
  Design and decision log: docs/dev-builds.md.

  A dev build is never a release: it is unsigned, named `…-win-x64-DEV-<commit>.exe`, stays on the PC that
  built it and is installed only by `switch-build.ps1`. User installers come only from CI (release workflows).

  Lite:        builds this checkout (`npm run dist -w @ezychat/desktop`).
  Enterprise:  builds -EnterpriseDir on the core of this Lite checkout (`scripts/use-local-core.mjs` there,
               which installs `npm run pack:core` tarballs without touching package.json or the lockfile).

  Output: <OutRoot>\<edition>-<version>-<commit>[-core-<lite commit>]-<yyyyMMdd-HHmmss>\ with the installer,
  `win-unpacked\` and `build.json` (edition, version, commits, branches, installer SHA-256 and size, and the
  SHA-256 of `resources\app.asar`, which `switch-build.ps1` checks after installing).

.EXAMPLE
  pwsh scripts/dev-build.ps1 -Edition lite
.EXAMPLE
  pwsh scripts/dev-build.ps1 -Edition enterprise -EnterpriseDir D:\dev\ezychat-enterprise
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('lite', 'enterprise')][string]$Edition,
  [string]$LiteDir = (Split-Path -Parent $PSScriptRoot),
  [string]$EnterpriseDir,
  # D:\ezychat-builds when drive D: exists (the owner's PC), else %USERPROFILE%\ezychat-builds.
  [string]$OutRoot = $(if (Test-Path -LiteralPath 'D:') { 'D:\ezychat-builds' } else { Join-Path $HOME 'ezychat-builds' }),
  # Build even when a checkout has uncommitted changes (the build then does not match its commit).
  [switch]$AllowDirty
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Get-GitInfo([string]$Dir) {
  $commit = "$(git -C $Dir rev-parse --short HEAD)".Trim()
  if ($LASTEXITCODE -ne 0) { throw "Not a git checkout: $Dir" }
  $branch = "$(git -C $Dir branch --show-current)".Trim()
  if (-not $branch) { $branch = 'detached' }
  $dirty = [bool](git -C $Dir status --porcelain --untracked-files=no)
  if ($dirty -and -not $AllowDirty) {
    throw "$Dir has uncommitted changes: commit them first, or pass -AllowDirty (the build then does not match its commit)."
  }
  [ordered]@{ commit = $commit; branch = $branch; dirty = $dirty }
}

function Invoke-Checked([string]$What, [scriptblock]$Command) {
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$What failed (exit $LASTEXITCODE)" }
}

if (-not $IsWindows) { throw 'dev-build.ps1 builds the Windows installer: run it on Windows.' }
$LiteDir = (Resolve-Path -LiteralPath $LiteDir).Path
$lite = Get-GitInfo $LiteDir
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

if ($Edition -eq 'lite') {
  $buildDir = $LiteDir
  $version = (Get-Content -LiteralPath (Join-Path $LiteDir 'package.json') -Raw | ConvertFrom-Json).version
  $name = "lite-$version-$($lite.commit)-$stamp"
  $enterprise = $null
} else {
  if (-not $EnterpriseDir) { throw '-EnterpriseDir is required for an Enterprise build (a checkout of anchorsprint/ezychat-enterprise).' }
  $buildDir = (Resolve-Path -LiteralPath $EnterpriseDir).Path
  $enterprise = Get-GitInfo $buildDir
  $version = (Get-Content -LiteralPath (Join-Path $buildDir 'package.json') -Raw | ConvertFrom-Json).version
  $name = "enterprise-$version-$($enterprise.commit)-core-$($lite.commit)-$stamp"
}

$out = Join-Path $OutRoot $name
if (Test-Path -LiteralPath $out) { throw "Build folder already exists: $out" }
New-Item -ItemType Directory -Path $out -Force | Out-Null

# The app shows "<version>+dev.<commit>" in About, Status & Service and /api/health, so a dev build is never
# mistaken for a release. Semver build metadata (`+…`) does not change the order: the updater does not offer the
# same release again (it lacks the dev code) but does offer the next one.
$devTag = if ($Edition -eq 'lite') { "dev.$($lite.commit)" } else { "dev.$($enterprise.commit).core.$($lite.commit)" }
$devVersion = "$version+$devTag"
# Stamp it only for the build: every tracked package.json with this version, put back in `finally`.
$stamped = @{}
foreach ($rel in @(git -C $buildDir ls-files -- 'package.json' '*/package.json')) {
  $path = Join-Path $buildDir $rel
  $text = [IO.File]::ReadAllText($path)
  $needle = "`"version`": `"$version`""
  $at = $text.IndexOf($needle)
  if ($at -lt 0) { continue }
  $stamped[$path] = $text
  [IO.File]::WriteAllText($path, $text.Substring(0, $at) + "`"version`": `"$devVersion`"" + $text.Substring($at + $needle.Length))
}
function Restore-Stamped {
  foreach ($path in @($script:stamped.Keys)) { [IO.File]::WriteAllText($path, $script:stamped[$path]); $script:stamped.Remove($path) }
}
if ($stamped.Count -eq 0) { throw "No package.json with version $version in $buildDir" }
Write-Host "Building $Edition $devVersion into $out ($($stamped.Count) package.json stamped for the build)"

Push-Location -LiteralPath $buildDir
try {
  # electron-builder takes the extra arguments after `--`; the folder is new, so no running app uses it.
  if ($Edition -eq 'lite') {
    Invoke-Checked 'Lite build' { npm run dist -w '@ezychat/desktop' -- "--config.directories.output=$out" }
  } else {
    $env:EZYCHAT_LITE_DIR = $LiteDir
    try {
      Invoke-Checked 'Installing the local core' { node scripts/use-local-core.mjs }
    } finally {
      Remove-Item Env:EZYCHAT_LITE_DIR -ErrorAction SilentlyContinue
    }
    try {
      Invoke-Checked 'Enterprise build' { npm run dist -- "--config.directories.output=$out" }
    } finally {
      Restore-Stamped # before npm ci: it must see the checkout's own package.json files
      # use-local-core left this checkout on the local core under the pinned version number: put the
      # published core back, so later tests there never pass on an unreleased core by mistake.
      Write-Host 'Putting the published core back in the Enterprise checkout (npm ci)…'
      npm ci --no-audit --no-fund | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Warning "npm ci failed in ${buildDir}: run it there before any test." }
    }
  }
} finally {
  Restore-Stamped
  Pop-Location
}

$built = @(Get-ChildItem -LiteralPath $out -File -Filter '*-win-x64.exe')
if ($built.Count -ne 1) { throw "Expected one *-win-x64.exe in $out, found $($built.Count)" }
# Never a release file: release feeds and the in-app updater take only names that end in exactly
# `-win-x64.exe`, so a renamed dev installer can never pass as one (owner rule 2026-12-04).
$devCommit = if ($Edition -eq 'lite') { $lite.commit } else { "$($enterprise.commit)-core-$($lite.commit)" }
$devName = $built[0].Name -replace '-win-x64\.exe$', "-win-x64-DEV-$devCommit.exe"
Rename-Item -LiteralPath $built[0].FullName -NewName $devName
$installer = @(Get-Item -LiteralPath (Join-Path $out $devName))
$asar = Join-Path $out 'win-unpacked\resources\app.asar'
if (-not (Test-Path -LiteralPath $asar)) { throw "Missing $asar" }

$build = [ordered]@{
  schema = 1
  edition = $Edition
  version = $devVersion
  baseVersion = $version
  builtAt = (Get-Date).ToUniversalTime().ToString('o')
  lite = $lite
  enterprise = $enterprise
  installer = [ordered]@{
    name = $installer[0].Name
    sha256 = (Get-FileHash -LiteralPath $installer[0].FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    size = $installer[0].Length
  }
  appAsarSha256 = (Get-FileHash -LiteralPath $asar -Algorithm SHA256).Hash.ToLowerInvariant()
}
$build | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $out 'build.json') -Encoding utf8
Write-Host ''
Write-Host "Done: $out"
Write-Host "Install it (as Administrator):  pwsh -File $PSScriptRoot\switch-build.ps1 -Edition $Edition -Build `"$out`""
