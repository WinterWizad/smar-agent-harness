param(
  [string]$Serial = "",
  [string]$AppId = "com.smar.harness",
  [string]$EngineId = "com.smar.harness.linux"
)

$ErrorActionPreference = "Stop"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$outDir = Join-Path $PSScriptRoot "..\runs\$stamp"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$adbArgs = @()
if ($Serial) { $adbArgs += @("-s", $Serial) }

function Invoke-Adb {
  param([string[]]$Cmd)
  & adb @adbArgs @Cmd
}

Write-Host "Pulling SMAR whitebox traces to $outDir ..."

# 1. Pull app whitebox JSONL via run-as (debug builds)
$traceOut = Join-Path $outDir "smar-whitebox-traces.jsonl"
$tmpRemote = "/data/local/tmp/smar-whitebox-traces.jsonl"
Invoke-Adb @("shell", "run-as $AppId cat files/smar-whitebox-traces.jsonl > $tmpRemote 2>/dev/null || true")
Invoke-Adb @("pull", $tmpRemote, $traceOut) 2>$null | Out-Null
Invoke-Adb @("shell", "rm -f $tmpRemote") | Out-Null
if ((Test-Path $traceOut) -and ((Get-Item $traceOut).Length -eq 0)) {
  Remove-Item $traceOut -Force
  Write-Host "No app whitebox trace file found (or empty). You can also use 'Export whitebox trace' in Settings -> Advanced."
} elseif (Test-Path $traceOut) {
  Write-Host "Saved $traceOut"
}

# 2. Pull engine journal + session logs
$journalOut = Join-Path $outDir "engine-journal.json"
$tmpJournal = "/data/local/tmp/smar-engine-journal.json"
Invoke-Adb @("shell", "run-as $EngineId cat files/data/state/journal.json > $tmpJournal 2>/dev/null || true")
Invoke-Adb @("pull", $tmpJournal, $journalOut) 2>$null | Out-Null
Invoke-Adb @("shell", "rm -f $tmpJournal") | Out-Null
if ((Test-Path $journalOut) -and ((Get-Item $journalOut).Length -eq 0)) {
  Remove-Item $journalOut -Force
}

$sessionsDir = Join-Path $outDir "sessions"
New-Item -ItemType Directory -Force -Path $sessionsDir | Out-Null
$sessionList = Invoke-Adb @("shell", "run-as $EngineId ls files/logs/sessions 2>/dev/null || true")
foreach ($file in ($sessionList -split "`r?`n")) {
  $name = $file.Trim()
  if (-not $name) { continue }
  $tmpSess = "/data/local/tmp/smar-$name"
  $localSess = Join-Path $sessionsDir $name
  Invoke-Adb @("shell", "run-as $EngineId cat files/logs/sessions/$name > $tmpSess 2>/dev/null || true")
  Invoke-Adb @("pull", $tmpSess, $localSess) 2>$null | Out-Null
  Invoke-Adb @("shell", "rm -f $tmpSess") | Out-Null
}

Write-Host "Done. Analyze with:"
Write-Host "  node tester/scripts/analyze-trace.mjs $outDir\smar-whitebox-traces.jsonl"
