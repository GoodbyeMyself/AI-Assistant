# 迁移前停用旧的 Windows Runner 计划任务，Compose 使用独立容器。
[CmdletBinding()]
param([ValidateSet('stop', 'status')][string]$Action = 'status')

$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$local = Join-Path $root '.data/integrations'
$runnerEnv = Join-Path $local 'runner.env'
$taskName = 'AssistantLocalIntegrationRunner'
$runner = Join-Path $PSScriptRoot 'integration-runner.mjs'
$runnerArguments = "--env-file=`"$runnerEnv`" `"$runner`""

# Task Scheduler 停止外层任务后，清理同一工作区和配置的 Node 子进程。
function Stop-RunnerProcess {
    $processes = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'"
    foreach ($process in $processes) {
        if ($process.CommandLine -and
            $process.CommandLine.EndsWith(" $runnerArguments", [StringComparison]::OrdinalIgnoreCase)) {
            $child = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
            if ($child) {
                Stop-Process -InputObject $child
                if (!$child.WaitForExit(5000)) { throw 'Integration runner process did not exit.' }
            }
        }
    }
}

$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task -and $task.Actions.WorkingDirectory -ne $root) {
    throw 'The existing integration runner task belongs to another workspace.'
}
switch ($Action) {
    'stop' {
        if ($task) {
            $null = Disable-ScheduledTask -TaskName $taskName
            if ($task.State -eq 'Running') { Stop-ScheduledTask -TaskName $taskName }
            Stop-RunnerProcess
            Write-Host 'Integration runner stopped.'
        }
    }
    'status' {
        if ($task) {
            Write-Host "Integration runner task: $($task.State)"
        } else {
            Write-Host 'Integration runner task: not registered'
        }
    }
}
