# User-invoked secure console prompt. The password travels only through stdin to Node.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path $PSScriptRoot -Parent
$configPath = Join-Path $repositoryRoot 'deploy/platform-accounts/config.json'
if (Test-Path -LiteralPath $configPath) { throw 'Account configuration already exists; refusing to overwrite it.' }
$nodePath = (Get-Command node -ErrorAction Stop).Source
$securePassword = Read-Host 'Initial platform admin password (12-128 characters)' -AsSecureString
$passwordPointer = [IntPtr]::Zero
$process = $null
try {
    $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
    $passwordBytes = [Text.Encoding]::UTF8.GetBytes($plainPassword)
    $processInfo = New-Object Diagnostics.ProcessStartInfo
    $processInfo.FileName = $nodePath
    $processInfo.Arguments = '"' + (Join-Path $PSScriptRoot 'init-platform-accounts.mjs') + '"'
    $processInfo.WorkingDirectory = $repositoryRoot
    $processInfo.UseShellExecute = $false
    $processInfo.CreateNoWindow = $true
    $processInfo.RedirectStandardInput = $true
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $processInfo
    if (-not $process.Start()) { throw 'Could not start account initialization.' }
    $process.StandardInput.BaseStream.Write($passwordBytes, 0, $passwordBytes.Length)
    $process.StandardInput.Close()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw 'Account initialization failed; review the error above.' }
} finally {
    if ($passwordPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer) }
    if ($passwordBytes) { [Array]::Clear($passwordBytes, 0, $passwordBytes.Length) }
    $plainPassword = $null
    $securePassword.Dispose()
    if ($process) { $process.Dispose() }
}
