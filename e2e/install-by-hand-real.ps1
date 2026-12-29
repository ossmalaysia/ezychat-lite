# A person runs the installer by hand over a running background service, for a throwaway CI machine only
# (.github/workflows/update-check.yml): installs an older release, puts a service with the app's own service id on its
# program file, then clicks through the wizard of the new installer. The service must be stopped for the install
# (apps/desktop/build/installer.nsh) and run again afterwards. The inbox server itself never starts: the service only
# keeps the program file in use, so nothing contacts WhatsApp or the usage stats.
#
#   powershell -File e2e/install-by-hand-real.ps1 -From 0.1.103 -Installer <new installer.exe>
param([Parameter(Mandatory)][string]$From, [Parameter(Mandatory)][string]$Installer)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (-not $env:CI) { throw 'CI machines only' }

$id = 'wa-team-inbox'
$root = Join-Path $PSScriptRoot '..'
$app = 'C:\Program Files\EzyChat Lite'
$work = Join-Path $env:RUNNER_TEMP 'install-by-hand'
$to = (Get-Content -Raw (Join-Path $root 'package.json') | ConvertFrom-Json).version
New-Item -ItemType Directory -Force $work | Out-Null

function Get-InstalledVersion {
  (Get-Content -Raw "$app\resources\app.asar.unpacked\dist\package.json" | ConvertFrom-Json).version
}
function Assert-That([string]$What, [bool]$Ok, $Detail) {
  Write-Output "$(if ($Ok) { 'PASS' } else { 'FAIL' }) ${What}: $Detail"
  if (-not $Ok) { exit 1 }
}

Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Wizard {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Each f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static string Text(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  static string Class(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); return s.ToString(); }
  // Every visible text of the process's windows; enabled buttons as "[text]".
  public static string[] Read(int pid) { return Walk(pid, null); }
  public static bool Click(int pid, string text) { return Walk(pid, text).Length > 0; }
  static string[] Walk(int pid, string click) {
    var seen = new List<string>();
    EnumWindows((h, l) => {
      uint owner; GetWindowThreadProcessId(h, out owner);
      if (owner != pid || !IsWindowVisible(h)) return true;
      if (click == null) seen.Add(Text(h));
      EnumChildWindows(h, (c, k) => {
        if (!IsWindowVisible(c) || Text(c) == "") return true;
        bool button = Class(c) == "Button" && IsWindowEnabled(c);
        string text = Text(c).Replace("&", "");
        if (click == null) seen.Add(button ? "[" + text + "]" : text);
        else if (button && text == click) { PostMessage(c, 0x00F5, IntPtr.Zero, IntPtr.Zero); seen.Add(text); }
        return true;
      }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
    return seen.ToArray();
  }
}
'@

$old = Join-Path $work "EzyChat-Lite-$From-win-x64.exe"
& curl.exe --proto '=https' -fsSL -o $old "https://github.com/ossmalaysia/ezychat-lite/releases/download/v$From/EzyChat-Lite-$From-win-x64.exe"
Start-Process -FilePath $old -ArgumentList '/S' -Wait
Assert-That 'the older release is installed' ((Get-InstalledVersion) -eq $From) (Get-InstalledVersion)

# The app's own service wrapper and service id, on the installed program file.
$service = Join-Path $work "$id.exe"
Copy-Item "$app\resources\winsw\WinSW-x64.exe" $service
@"
<service><id>$id</id><name>EzyChat Lite</name><description>test</description>
<executable>$app\EzyChat Lite.exe</executable><arguments>-e "setInterval(() => {}, 1000)"</arguments>
<env name="ELECTRON_RUN_AS_NODE" value="1"/><stoptimeout>15 sec</stoptimeout></service>
"@ | Set-Content -Encoding utf8 (Join-Path $work "$id.xml")
& $service install | Out-Null
Start-Service $id
Start-Sleep 5
$before = @(Get-Process 'EzyChat Lite' -ErrorAction SilentlyContinue).Id
Assert-That 'the background service runs from the program folder' (((Get-Service $id).Status -eq 'Running') -and $before) "process $before"

$setup = Start-Process -FilePath $Installer -PassThru
$stopped = $false
$last = ''
$finished = $false
for ($i = 0; $i -lt 600 -and -not $finished; $i++) {
  Start-Sleep -Milliseconds 500
  if ((Get-Service $id).Status -eq 'Stopped') { $stopped = $true }
  $screen = [Wizard]::Read($setup.Id)
  $now = $screen -join ' | '
  if ($now -ne $last) { Write-Output "screen: $now"; $last = $now }
  if ($screen -contains '[Finish]') { $finished = $true }
  elseif ($screen -contains '[Next >]') { [void][Wizard]::Click($setup.Id, 'Next >') }
  elseif ($screen -contains '[Install]') { [void][Wizard]::Click($setup.Id, 'Install') }
  elseif ($setup.HasExited) { break }
}
Assert-That 'the wizard reaches its last page' $finished $last
# Closed here, not with Finish: that would open the app.
Stop-Process -Id $setup.Id -Force
Assert-That 'the service was stopped for the install' $stopped $stopped
Assert-That 'the new version is installed' ((Get-InstalledVersion) -eq $to) (Get-InstalledVersion)
Start-Sleep 5
$after = @(Get-Process 'EzyChat Lite' -ErrorAction SilentlyContinue).Id
Assert-That 'the service runs again on the new version' (((Get-Service $id).Status -eq 'Running') -and $after -and ($after -ne $before)) "$((Get-Service $id).Status), process $after"
