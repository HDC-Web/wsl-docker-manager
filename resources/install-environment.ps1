param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('detect', 'install-wsl', 'install-docker')]
  [string]$Mode,
  [string]$OutFile = "$env:TEMP\wdm-env.ini",
  [string]$Distro = "Ubuntu-24.04"
)

$ErrorActionPreference = 'Continue'
$LogFile = Join-Path $env:TEMP 'wdm-install.log'

# NSIS 安装程序是 32 位进程，会从 SysWOW64 启动 32 位 PowerShell。
# 32 位进程里 System32\wsl.exe 会被重定向到不存在的 SysWOW64\wsl.exe，
# 必须通过 Sysnative 别名调用 64 位 wsl.exe。
if ([Environment]::Is64BitProcess) {
  $WslExe = Join-Path $env:WINDIR 'System32\wsl.exe'
  $PsExe = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
} else {
  $WslExe = Join-Path $env:WINDIR 'Sysnative\wsl.exe'
  $PsExe = Join-Path $env:WINDIR 'Sysnative\WindowsPowerShell\v1.0\powershell.exe'
  if (-not (Test-Path -LiteralPath $WslExe)) { $WslExe = Join-Path $env:WINDIR 'System32\wsl.exe' }
  if (-not (Test-Path -LiteralPath $PsExe)) { $PsExe = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe' }
}

function Write-Log {
  param([string]$Message)
  try {
    Add-Content -Path $LogFile -Value ("{0} {1}" -f (Get-Date -Format 's'), $Message) -Encoding UTF8
  } catch {
  }
}

function Write-Ini {
  param([string]$Path, [hashtable]$Values)
  $dir = Split-Path -Parent $Path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add('[Env]')
  foreach ($key in $Values.Keys) {
    $value = [string]$Values[$key]
    $value = $value -replace "(`r|`n)", ' '
    $lines.Add("$key=$value")
  }
  Set-Content -LiteralPath $Path -Value $lines -Encoding ASCII
}

function Run-Native {
  param(
    [string]$File,
    [string[]]$Arguments,
    [string]$InputText
  )
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $File
  # wsl.exe 对带引号的参数会当成“在发行版内执行的命令”，因此简单参数不加引号，
  # 只有含空格/特殊字符的参数才引用。
  $psi.Arguments = ($Arguments | ForEach-Object {
      if ($_ -match '\s') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ }
    }) -join ' '
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  if ($PSBoundParameters.ContainsKey('InputText')) {
    $psi.RedirectStandardInput = $true
  }
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  $null = $proc.Start()
  if ($PSBoundParameters.ContainsKey('InputText')) {
    $proc.StandardInput.Write($InputText)
    $proc.StandardInput.Close()
  }
  # wsl.exe 在管道输出时是 UTF-16LE，按 UTF-8 读会夹带 NUL；统一去掉 NUL/BOM。
  $out = ($proc.StandardOutput.ReadToEnd() -replace "`0", '')
  $err = ($proc.StandardError.ReadToEnd() -replace "`0", '')
  if ($out.Length -gt 0 -and $out[0] -eq [char]0xFEFF) { $out = $out.Substring(1) }
  if ($err.Length -gt 0 -and $err[0] -eq [char]0xFEFF) { $err = $err.Substring(1) }
  $proc.WaitForExit()
  return [pscustomobject]@{ Code = $proc.ExitCode; Out = $out; Err = $err }
}

function Get-Distro {
  param([string]$Preferred)
  $list = Run-Native -File $WslExe -Arguments @('--list', '--quiet')
  Write-Log "wsl -l -q code=$($list.Code) out=$($list.Out) err=$($list.Err)"
  if ($list.Code -ne 0) { return '' }
  # wsl -l -q 在中文系统会输出本地化提示语，只接受真正的发行版名称（纯 ASCII 名称）。
  $names = @($list.Out -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object {
      $_ -match '^[A-Za-z0-9._+-]+$' -and $_ -notmatch 'Windows|Linux|Subsystem|not|installed'
    })
  if ($names.Count -eq 0) { return '' }
  $preferredMatch = $names | Where-Object { $_ -ieq $Preferred } | Select-Object -First 1
  if ($preferredMatch) { return $preferredMatch }
  $verbose = Run-Native -File $WslExe -Arguments @('--list', '--verbose')
  if ($verbose.Code -eq 0) {
    $defaultLine = $verbose.Out -split "`r?`n" | Where-Object { $_ -match '^\s*\*' } | Select-Object -First 1
    if ($defaultLine) {
      $defaultName = ([regex]::Match($defaultLine, '^\s*\*\s*(\S+)')).Groups[1].Value
      if ($defaultName -and ($names -contains $defaultName)) { return $defaultName }
    }
  }
  return $names[0]
}

function Test-Wsl2 {
  $version = Run-Native -File $WslExe -Arguments @('--version')
  if ($version.Code -eq 0) { return $true }
  $verbose = Run-Native -File $WslExe -Arguments @('--list', '--verbose')
  if ($verbose.Code -eq 0) {
    foreach ($line in ($verbose.Out -split "`r?`n")) {
      if ($line -match '^\s*\*?\s*(\S+)\s+\S+\s+([23])') { return $true }
    }
  }
  return $false
}

function Test-Docker {
  param([string]$Name)
  if (-not $Name) { return [pscustomobject]@{ Ok = $false; Version = '' } }
  $script = 'command -v docker >/dev/null 2>&1 && docker info --format ''{{.ServerVersion}}'' 2>/dev/null | tail -n 1'
  $result = Run-Native -File $WslExe -Arguments @('--distribution', $Name, '--user', 'root', '--exec', 'sh', '-c', $script)
  Write-Log "docker check code=$($result.Code) out=$($result.Out.Trim())"
  $version = ($result.Out -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ } | Select-Object -Last 1)
  if (-not $version) { $version = '' }
  return [pscustomobject]@{ Ok = ($result.Code -eq 0 -and $version -ne ''); Version = $version }
}

function Install-Wsl {
  param([string]$Name)
  $existing = Get-Distro -Preferred $Name
  if ($existing) {
    Write-Log "WSL distro already present: $existing"
  } else {
    $result = Run-Native -File $WslExe -Arguments @('--install', '--distribution', $Name, '--web-download')
    Write-Log "wsl --install --web-download code=$($result.Code) out=$($result.Out) err=$($result.Err)"
    if ($result.Code -ne 0) {
      $result = Run-Native -File $WslExe -Arguments @('--install', '--distribution', $Name)
      Write-Log "wsl --install fallback code=$($result.Code) out=$($result.Out) err=$($result.Err)"
    }
    if ($result.Out -match 'restart|reboot') { return [pscustomobject]@{ Reboot = 1; Error = 0 } }
    Start-Sleep -Seconds 3
    $existing = Get-Distro -Preferred $Name
    if (-not $existing) { return [pscustomobject]@{ Reboot = 1; Error = 0 } }
  }
  $null = Run-Native -File $WslExe -Arguments @('--set-default-version', '2')
  $null = Run-Native -File $WslExe -Arguments @('--set-default-user', $existing, 'root')
  return [pscustomobject]@{ Reboot = 0; Error = 0 }
}

function Install-DockerCe {
  param([string]$Name)
  $existing = Get-Distro -Preferred $Name
  if (-not $existing) {
    return [pscustomobject]@{ Ok = $false; Error = 1; Detail = 'no distro' }
  }

  $shellScript = @'
#!/bin/sh
set -e
export DEBIAN_FRONTEND=noninteractive
echo "wdm: installing Docker CE in WSL"

if ! command -v docker >/dev/null 2>&1; then
  apt-get update -y || true
  apt-get install -y ca-certificates curl gnupg || true
  install -m 0755 -d /etc/apt/keyrings || true
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg 2>/dev/null | gpg --dearmor -o /etc/apt/keyrings/docker.gpg || true
    chmod a+r /etc/apt/keyrings/docker.gpg 2>/dev/null || true
    if [ -f /etc/apt/keyrings/docker.gpg ]; then
      . /etc/os-release 2>/dev/null || true
      CODENAME=${VERSION_CODENAME:-noble}
      echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $CODENAME stable" > /etc/apt/sources.list.d/docker.list
      apt-get update -y || true
      apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin || true
    fi
  fi
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "wdm: Docker CE repo failed, falling back to Ubuntu docker.io"
  apt-get update -y || true
  apt-get install -y docker.io docker-compose-v2 || true
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "wdm: docker binary still missing"
  exit 1
fi

if [ ! -f /etc/wsl.conf ] || ! grep -q '^systemd=true' /etc/wsl.conf; then
  mkdir -p /etc
  if [ -f /etc/wsl.conf ]; then
    printf '\n[boot]\nsystemd=true\n' >> /etc/wsl.conf
  else
    printf '[boot]\nsystemd=true\n' > /etc/wsl.conf
  fi
fi

systemctl enable docker >/dev/null 2>&1 || true
service docker start >/dev/null 2>&1 || true
echo "wdm: docker installed"
'@

  $write = Run-Native -File $WslExe -Arguments @('--distribution', $existing, '--user', 'root', '--exec', 'sh', '-c', 'cat > /tmp/wdm-docker-install.sh') -InputText $shellScript
  Write-Log "write docker script code=$($write.Code) err=$($write.Err)"
  $install = Run-Native -File $WslExe -Arguments @('--distribution', $existing, '--user', 'root', '--exec', 'sh', '/tmp/wdm-docker-install.sh')
  Write-Log "docker install code=$($install.Code) out=$($install.Out) err=$($install.Err)"
  if ($install.Code -ne 0) {
    return [pscustomobject]@{ Ok = $false; Error = 1; Detail = 'install failed' }
  }

  $null = Run-Native -File $WslExe -Arguments @('--terminate', $existing)
  $waitScript = 'i=0; while [ $i -lt 90 ]; do docker info >/dev/null 2>&1 && exit 0; i=$((i+1)); sleep 1; done; exit 1'
  $wait = Run-Native -File $WslExe -Arguments @('--distribution', $existing, '--user', 'root', '--exec', 'sh', '-c', $waitScript)
  Write-Log "docker wait code=$($wait.Code)"
  if ($wait.Code -ne 0) {
    return [pscustomobject]@{ Ok = $false; Error = 1; Detail = 'daemon not ready' }
  }
  return [pscustomobject]@{ Ok = $true; Error = 0; Detail = '' }
}

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if ($Mode -ne 'detect' -and -not (Test-Admin)) {
  $scriptPath = $MyInvocation.MyCommand.Path
  $argList = '-NoProfile -ExecutionPolicy Bypass -File "' + $scriptPath + '" -Mode ' + $Mode + ' -OutFile "' + $OutFile + '" -Distro "' + $Distro + '"'
  try {
    Write-Log "elevating for mode=$Mode"
    $elevated = Start-Process -FilePath $PsExe -ArgumentList $argList -Verb RunAs -Wait -PassThru
    exit $elevated.ExitCode
  } catch {
    Write-Log "elevation failed: $($_.Exception.Message)"
    Write-Ini -Path $OutFile -Values @{
      WSL2 = '0'; DISTRO = ''; DOCKER = '0'; DOCKER_VERSION = ''; REBOOT_REQUIRED = '0'; ERROR = '1'
    }
    exit 1
  }
}

Write-Log "mode=$Mode distro=$Distro out=$OutFile"

switch ($Mode) {
  'detect' {
    $distro = Get-Distro -Preferred $Distro
    Write-Log "detected distro=[$distro]"
    $wsl2 = Test-Wsl2
    $docker = Test-Docker -Name $distro
    Write-Ini -Path $OutFile -Values @{
      WSL2           = $(if ($wsl2) { '1' } else { '0' })
      DISTRO         = $distro
      DOCKER         = $(if ($docker.Ok) { '1' } else { '0' })
      DOCKER_VERSION = $docker.Version
      REBOOT_REQUIRED = '0'
      ERROR          = '0'
    }
  }
  'install-wsl' {
    $result = Install-Wsl -Name $Distro
    Write-Ini -Path $OutFile -Values @{
      WSL2            = '0'
      DISTRO          = ''
      DOCKER          = '0'
      DOCKER_VERSION  = ''
      REBOOT_REQUIRED = [string]$result.Reboot
      ERROR           = [string]$result.Error
    }
  }
  'install-docker' {
    $result = Install-DockerCe -Name $Distro
    Write-Ini -Path $OutFile -Values @{
      WSL2            = '1'
      DISTRO          = $Distro
      DOCKER          = $(if ($result.Ok) { '1' } else { '0' })
      DOCKER_VERSION  = ''
      REBOOT_REQUIRED = '0'
      ERROR           = [string]$result.Error
    }
  }
}
