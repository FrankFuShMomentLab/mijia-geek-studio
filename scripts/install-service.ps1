<#
.SYNOPSIS
  将 mijia-geek-studio MCP Server 安装为 Windows 本机无窗口常驻服务（HTTP 模式，仅监听 127.0.0.1）。

.DESCRIPTION
  注册当前用户登录时启动的计划任务，后台无窗口运行（无需管理员权限）：
    node <项目目录>/dist/mcp/mcp/cli.js --http
  进程退出后一分钟内自动重新拉起。登录一次网关后，重启软件/关闭浏览器均无需重复输 6 位码。
  配置写入 %LOCALAPPDATA%\mijia-geek-studio\<TaskName>.env（无 BOM UTF-8）。
#>
[CmdletBinding()]
param(
  [string]$GatewayUrl = '',
  [string]$Token = '',
  [ValidateRange(1, 65535)][int]$Port = 3790,
  [string]$MiotSpecProxy = '',
  [string]$TaskName = 'mijia-geek-studio-mcp',
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$envFile = Join-Path $env:LOCALAPPDATA "mijia-geek-studio\$TaskName.env"

function Stop-Server {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $TaskName }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -and ($_.CommandLine.Contains($envFile) -or $_.CommandLine.Contains('mijia-geek-studio-mcp')) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Uninstall) {
  Stop-Server
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "已删除计划任务 $TaskName"
  }
  Remove-Item -LiteralPath $envFile -ErrorAction SilentlyContinue
  return
}

$repo = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $repo 'dist\mcp\mcp\cli.js'
if (-not (Test-Path -LiteralPath $entry)) {
  throw "未找到 $entry，请先在项目根目录执行 npm run build"
}

$node = (Get-Command node -ErrorAction Stop).Source
$nodeVersion = [version]((& $node -v).TrimStart('v'))
if ($nodeVersion -lt [version]'20.6.0') {
  throw "需要 Node.js 20.6 或更高版本（当前 $nodeVersion）"
}

if (-not $GatewayUrl -and $env:GATEWAY_URL) {
  $GatewayUrl = $env:GATEWAY_URL
}
if (-not $GatewayUrl) {
  Write-Warning "未指定 -GatewayUrl（或 GATEWAY_URL 环境变量）。请在安装后传入 -GatewayUrl 'http://<GATEWAY_IP>' 或写入 $envFile。"
}

$lines = @(
  'MCP_HTTP_HOST=127.0.0.1',
  "MCP_HTTP_PORT=$Port",
  "MIJIA_STUDIO_HOME=$repo"
)
if ($GatewayUrl) { $lines += "GATEWAY_URL=$GatewayUrl" }
if ($MiotSpecProxy) { $lines += "MIOT_SPEC_PROXY=$MiotSpecProxy" }
if ($Token) { $lines += "MCP_AUTH_TOKEN=$Token" }

New-Item -ItemType Directory -Force -Path (Split-Path $envFile) | Out-Null
[IO.File]::WriteAllText($envFile, ($lines -join "`n") + "`n", [Text.UTF8Encoding]::new($false))

$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
$action = New-ScheduledTaskAction -Execute $conhost -WorkingDirectory $repo `
  -Argument "--headless `"$node`" --env-file=`"$envFile`" `"$entry`" --http"
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$triggers = @(
  New-ScheduledTaskTrigger -AtLogOn -User $user
  New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
)
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Stop-Server
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Principal $principal `
  -Settings $settings -Description 'Mijia Geek Studio MCP Server (HTTP, 127.0.0.1)' -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

$url = "http://127.0.0.1:$Port"
$ok = $false
foreach ($i in 1..20) {
  Start-Sleep -Milliseconds 500
  try {
    $res = Invoke-RestMethod "$url/healthz" -TimeoutSec 2
    if ($res.ok) { $ok = $true; break }
  } catch { }
}
if (-not $ok) {
  throw "服务未在 $url/healthz 响应。可手动排查：node --env-file=`"$envFile`" `"$entry`" --http"
}
Write-Host "已启动：$url/mcp（计划任务 $TaskName，无窗口后台常驻）"
