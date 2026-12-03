# 管理当前 Windows 用户的本机集成运行服务。
[CmdletBinding()]
param([ValidateSet('start', 'stop', 'status', 'logs', 'run')][string]$Action = 'status')

$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$local = Join-Path $root '.data/integrations'
$runnerEnv = Join-Path $local 'runner.env'
$stdout = Join-Path $local 'runner.log'
$stderr = Join-Path $local 'runner-error.log'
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

if ($Action -eq 'run') {
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $process = Start-Process -FilePath $node -ArgumentList $runnerArguments `
        -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $stdout `
        -RedirectStandardError $stderr -PassThru -Wait
    exit $process.ExitCode
}

$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task -and $task.Actions.WorkingDirectory -ne $root) {
    throw 'The existing integration runner task belongs to another workspace.'
}
switch ($Action) {
    'start' {
        if (!(Test-Path -LiteralPath $runnerEnv -PathType Leaf)) {
            throw 'Local integration runner configuration is missing.'
        }
        $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
        # 用当前已能运行本脚本的 PowerShell，避免切到另一套执行策略。
        $shell = (Get-Process -Id $PID).Path
        $taskArguments = "-NoProfile -NonInteractive -WindowStyle Hidden -File `"$PSCommandPath`" -Action run"
        if (!$task -or $task.Actions.Execute -ne $shell -or $task.Actions.Arguments -ne $taskArguments) {
            if ($task.State -eq 'Running') { Stop-ScheduledTask -TaskName $taskName }
            $account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
            $launch = New-ScheduledTaskAction -Execute $shell -Argument $taskArguments -WorkingDirectory $root
            $trigger = New-ScheduledTaskTrigger -AtLogOn -User $account
            $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
            $settings = New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable -AllowStartIfOnBatteries `
                -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) `
                -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1)
            $null = Register-ScheduledTask -TaskName $taskName -Action $launch -Trigger $trigger `
                -Principal $principal -Settings $settings -Force
        }

        $task = Get-ScheduledTask -TaskName $taskName
        if ($task.State -eq 'Disabled') { $null = Enable-ScheduledTask -TaskName $taskName }
        if ($task.State -ne 'Running') {
            Stop-RunnerProcess
            Start-ScheduledTask -TaskName $taskName
        }

        # 等待已认证目录响应，避免后端启动后才发现运行服务连不上。
        $check = Join-Path $PSScriptRoot 'check-integration-runner.mjs'
        for ($attempt = 0; $attempt -lt 10; $attempt++) {
            $result = & $node "--env-file=$runnerEnv" $check --local 2>$null
            if ($LASTEXITCODE -eq 0) { Write-Host $result; return }
            Start-Sleep -Seconds 1
        }
        throw "Integration runner failed to start. Check $stderr."
    }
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
    'logs' {
        foreach ($file in @($stdout, $stderr)) {
            if (Test-Path -LiteralPath $file -PathType Leaf) {
                Write-Host "Integration runner log: $(Split-Path $file -Leaf)"
                Get-Content -LiteralPath $file -Tail 40
            }
        }
    }
}
