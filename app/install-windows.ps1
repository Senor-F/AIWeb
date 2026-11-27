# Adds AIWeb to the Windows Start menu (and the desktop with -Desktop) for this user.
# Run in PowerShell:  powershell -ExecutionPolicy Bypass -File app\install-windows.ps1 [-Desktop] [-Remove]
param([switch]$Desktop, [switch]$Remove)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$links = @((Join-Path ([Environment]::GetFolderPath("Programs")) "AIWeb.lnk"))
if ($Desktop) { $links += (Join-Path ([Environment]::GetFolderPath("Desktop")) "AIWeb.lnk") }
if ($Remove) {
  foreach ($l in $links) { if (Test-Path $l) { Remove-Item $l; "removed $l" } }
  exit 0
}
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "node not found on PATH: install Node.js 20 or newer first" }
$shell = New-Object -ComObject WScript.Shell
foreach ($l in $links) {
  $s = $shell.CreateShortcut($l)
  $s.TargetPath = $node
  $s.Arguments = '"' + (Join-Path $here "aiweb-app.mjs") + '"'
  $s.WorkingDirectory = $env:USERPROFILE
  $s.IconLocation = (Join-Path $here "icon.ico") + ",0"
  $s.WindowStyle = 7  # console starts minimized; it holds the server log while the window is open
  $s.Description = "Chat with pi and Claude Code sessions"
  $s.Save()
  "wrote $l"
}
