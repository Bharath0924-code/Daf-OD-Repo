$ErrorActionPreference = "Continue"
$repoRoot = "C:\Users\Bharath Kumar\Desktop\ovrline-terminal"
$logDir = Join-Path $repoRoot "logs"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null

Set-Location $repoRoot

while ($true) {
  # Prevent duplicate collectorWorker processes if restarted
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*collectorWorker.ts*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
  $logFile = Join-Path $logDir ("collector-{0}.log" -f (Get-Date -Format "yyyy-MM-dd"))
  Add-Content -Path $logFile -Value "[$stamp] Starting Playveer collectorWorker..."

  & npx.cmd tsx scripts\collectorWorker.ts *>> $logFile
  $exitCode = $LASTEXITCODE

  $stampEnd = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
  Add-Content -Path $logFile -Value "[$stampEnd] collectorWorker exited with code $exitCode. Restarting in 5s..."
  Start-Sleep -Seconds 5
}
