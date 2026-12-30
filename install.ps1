# Google Flow 插件 + 顶栏小按钮 + 对话自动出图 一键安装器（Windows）
# 用法：双击 install.bat，或在本目录运行  powershell -ExecutionPolicy Bypass -File .\install.ps1
# 安装内容：
#   %USERPROFILE%\.gemini\config\plugins\google-flow-control\   （MCP 插件）
#   %USERPROFILE%\.gemini\antigravity\skills\google-flow-auto\  （技能：对话里说“生成/出图”自动走 Flow）
#   %USERPROFILE%\.gemini\antigravity\flow-capsule\             （顶栏小按钮胶囊 + 守护进程）
#   %USERPROFILE%\.gemini\antigravity\plugin_data\google-flow-control\（数据，首次装时写入默认配置）
$ErrorActionPreference = 'Stop'

$PackageRoot = $PSScriptRoot
$UserHome = $env:USERPROFILE
$GeminiRoot = Join-Path $UserHome '.gemini'
$PluginDir = Join-Path $GeminiRoot 'config\plugins\google-flow-control'
$SkillDir = Join-Path $GeminiRoot 'antigravity\skills\google-flow-auto'
$CapsuleDir = Join-Path $GeminiRoot 'antigravity\flow-capsule'
$DataDir = Join-Path $GeminiRoot 'antigravity\plugin_data\google-flow-control'

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function Get-NodeVersion([string]$Exe) {
  if (-not (Test-Path -LiteralPath $Exe)) { return $null }
  try {
    $v = & $Exe -v 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return ([string]$v).Trim()
  } catch { return $null }
}

function Test-NodeGood([string]$Ver) {
  if (-not $Ver) { return $false }
  $parts = $Ver.TrimStart('v').Split('.')
  if ($parts.Length -lt 2) { return $false }
  $maj = 0
  $min = 0
  [void][int]::TryParse($parts[0], [ref]$maj)
  [void][int]::TryParse($parts[1], [ref]$min)
  if ($maj -gt 22) { return $true }
  if ($maj -eq 22 -and $min -ge 4) { return $true }
  return $false
}

function Find-Node {
  $cands = @()
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { $cands += $cmd.Source }
  $cands += (Join-Path $env:LOCALAPPDATA 'hermes\node\node.exe')
  $cands += (Join-Path $GeminiRoot 'antigravity\flow-runtime\node\node.exe')
  $cands += (Join-Path $env:ProgramFiles 'nodejs\node.exe')
  foreach ($c in $cands) {
    # 跳过临时的沙箱/代理运行时路径，只选本机长期存在的 node
    if (-not $c) { continue }
    if ($c -match 'sandbox_runtime|[\\/]Doubao[\\/]') { continue }
    $v = Get-NodeVersion $c
    if (Test-NodeGood $v) { return @{ Exe = $c; Ver = $v } }
  }
  return $null
}

function Install-PortableNode {
  $ver = '22.13.1'
  $arch = 'x64'
  if (-not [Environment]::Is64BitOperatingSystem) { $arch = 'x86' }
  $runtimeRoot = Join-Path $GeminiRoot 'antigravity\flow-runtime'
  $target = Join-Path $runtimeRoot 'node'
  $folder = "node-v$ver-win-$arch"
  $url = "https://nodejs.org/dist/v$ver/$folder.zip"
  $zip = Join-Path $env:TEMP "$folder.zip"
  Write-Host "正在下载便携版 Node $ver（$arch，约 30MB，只需一次）..."
  New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
  Expand-Archive -LiteralPath $zip -DestinationPath $runtimeRoot -Force
  $extracted = Join-Path $runtimeRoot $folder
  if (-not (Test-Path -LiteralPath (Join-Path $extracted 'node.exe'))) { throw "Node 压缩包解压后找不到 node.exe：$extracted" }
  if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
  Move-Item -LiteralPath $extracted -Destination $target
  Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
  $exe = Join-Path $target 'node.exe'
  $v = Get-NodeVersion $exe
  if (-not (Test-NodeGood $v)) { throw "便携版 Node 安装后无法运行：$exe" }
  return @{ Exe = $exe; Ver = $v }
}

Write-Host ''
Write-Host '===== Google Flow 插件一键安装 ====='
if (-not (Test-Path -LiteralPath (Join-Path $PackageRoot 'plugin\server.mjs'))) {
  throw "安装包不完整：找不到 $PackageRoot\plugin\server.mjs"
}

# 1. 找 Node（需要 >= 22.4：内置 WebSocket / fetch）
$nodeInfo = Find-Node
if (-not $nodeInfo) {
  try {
    $nodeInfo = Install-PortableNode
  } catch {
    throw "没有找到 Node 22+，自动下载也失败了：$($_.Exception.Message)`n请先手动安装 Node.js 22 LTS（https://nodejs.org），再重新运行本安装器。"
  }
}
$nodeExe = $nodeInfo.Exe
Write-Host "使用 Node：$nodeExe （$($nodeInfo.Ver)）"

# 2. 停掉旧的胶囊守护进程（如果装过）
$oldCapInstall = Join-Path $CapsuleDir 'install.mjs'
if (Test-Path -LiteralPath $oldCapInstall) {
  try { & $nodeExe $oldCapInstall stop | Out-Null } catch {}
}

# 3. 复制插件文件（保留已有配置/历史/项目地址）
foreach ($d in @($PluginDir, $SkillDir, $CapsuleDir, $DataDir)) {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
}
$pluginFiles = @('server.mjs', 'flow-driver.mjs', 'spec.mjs', 'panel.html', 'generated.html', 'plugin.json', 'version.mjs', 'i18n.mjs')
foreach ($f in $pluginFiles) {
  $src = Join-Path $PackageRoot "plugin\$f"
  if (-not (Test-Path -LiteralPath $src)) { throw "安装包缺少文件：$src" }
  Copy-Item -LiteralPath $src -Destination (Join-Path $PluginDir $f) -Force
}
# 插件 Logo
$assetsSrc = Join-Path $PackageRoot 'plugin\assets'
$assetsDst = Join-Path $PluginDir 'assets'
if (Test-Path -LiteralPath $assetsSrc) {
  New-Item -ItemType Directory -Force -Path $assetsDst | Out-Null
  Copy-Item -LiteralPath (Join-Path $assetsSrc 'logo.png') -Destination (Join-Path $assetsDst 'logo.png') -Force
}
Write-Host "插件已安装到：$PluginDir"

# 4. 生成 mcp_config.json（写绝对 node 路径，避免新电脑 PATH 里没有 node）
$nodeJson = $nodeExe.Replace('\', '/')
$mcpObj = @{
  mcpServers = @{
    control = @{
      command = $nodeJson
      args = @('${PLUGIN_ROOT}/server.mjs', '${PLUGIN_DATA}')
    }
  }
}
$mcpText = $mcpObj | ConvertTo-Json -Depth 6
Write-Utf8NoBom (Join-Path $PluginDir 'mcp_config.json') $mcpText

# 5. 技能：对话里说“生成/出图/画一张”就自动走 Flow
$skillSrc = Join-Path $PackageRoot 'skill\SKILL.md'
if (-not (Test-Path -LiteralPath $skillSrc)) { throw "安装包缺少技能文件：$skillSrc" }
Copy-Item -LiteralPath $skillSrc -Destination (Join-Path $SkillDir 'SKILL.md') -Force
Write-Host "技能已安装到：$SkillDir"

# 5.5 全局规则（~/.gemini/config/GEMINI.md）：任何“生成/出图”都默认走 Flow，不调用内置画图
$geminiMd = Join-Path $GeminiRoot 'config\GEMINI.md'
$ruleSrc = Join-Path $PackageRoot 'rules\google-flow-rule.md'
if (-not (Test-Path -LiteralPath $ruleSrc)) { throw "安装包缺少规则文件：$ruleSrc" }
$ruleText = [System.IO.File]::ReadAllText($ruleSrc, [System.Text.Encoding]::UTF8)
$existingMd = ''
if (Test-Path -LiteralPath $geminiMd) { $existingMd = [System.IO.File]::ReadAllText($geminiMd, [System.Text.Encoding]::UTF8) }
if ($existingMd -notmatch 'google-flow-auto:start') {
  $prefix = $existingMd
  if ($prefix.Length -gt 0) {
    while ($prefix.EndsWith("`r") -or $prefix.EndsWith("`n")) { $prefix = $prefix.Substring(0, $prefix.Length - 1) }
    $prefix = $prefix + "`r`n`r`n"
  }
  $block = $ruleText.Replace("`r`n", "`n").Replace("`n", "`r`n")
  Write-Utf8NoBom $geminiMd ($prefix + $block + "`r`n")
  Write-Host "已写入全局规则：$geminiMd（对话里说“生成/出图”默认走 Google Flow，不调用内置画图）"
} else {
  Write-Host '检测到已有 Google Flow 全局规则，保持不动'
}

# 6. 顶栏小按钮胶囊源码
$capsuleFiles = @('daemon.mjs', 'updater.mjs', 'spec.mjs', 'capsule.js', 'capsule.css', 'install.mjs', 'version.mjs', 'i18n.mjs')
foreach ($f in $capsuleFiles) {
  $src = Join-Path $PackageRoot "capsule\$f"
  if (-not (Test-Path -LiteralPath $src)) { throw "安装包缺少文件：$src" }
  Copy-Item -LiteralPath $src -Destination (Join-Path $CapsuleDir $f) -Force
}
Write-Host "胶囊已安装到：$CapsuleDir"

# 7. 首次安装写入默认配置；已有配置不覆盖
$cfgPath = Join-Path $DataDir 'config.json'
if (-not (Test-Path -LiteralPath $cfgPath)) {
  Copy-Item -LiteralPath (Join-Path $PackageRoot 'plugin\default-config.json') -Destination $cfgPath -Force
  Write-Host '已写入默认图片/视频参数配置（图片默认：Nano Banana 3 · 8:1 宽横幅 · 2K · 思考高 · x2）'
} else {
  Write-Host '检测到已有配置，保留原设置不变'
}
$historyPath = Join-Path $DataDir 'history.json'
if (-not (Test-Path -LiteralPath $historyPath)) {
  Write-Utf8NoBom $historyPath '[]'
}

# 8. 重启反重力，让新插件/技能立刻生效
$agExe = $null
$proc = Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($proc -and $proc.Path) { $agExe = $proc.Path }
if (-not $agExe) {
  $cands = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\antigravity\Antigravity.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Antigravity\Antigravity.exe')
  )
  foreach ($c in $cands) {
    if (Test-Path -LiteralPath $c) { $agExe = $c; break }
  }
}
if ($agExe -and (Test-Path -LiteralPath $agExe)) {
  # 反重力需要带 --remote-debugging-port=0 启动，插件和顶栏胶囊才能通过本机调试端口工作；
  # 同时把它写进开始菜单/桌面快捷方式，避免以后从快捷方式打开时丢掉这个参数。
  try {
    $shell = New-Object -ComObject WScript.Shell
    $lnkDirs = @(
      (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
      (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'),
      (Join-Path $UserHome 'Desktop'),
      (Join-Path $env:PUBLIC 'Desktop')
    )
    foreach ($dir in $lnkDirs) {
      if (-not (Test-Path -LiteralPath $dir)) { continue }
      Get-ChildItem -LiteralPath $dir -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
        try {
          $sc = $shell.CreateShortcut($_.FullName)
          if ($sc.TargetPath -and ($sc.TargetPath -match 'Antigravity\.exe$')) {
            if ($sc.Arguments -notmatch 'remote-debugging-port') {
              $sc.Arguments = (($sc.Arguments + ' --remote-debugging-port=0').Trim())
              $sc.Save()
            }
          }
        } catch {}
      }
    }
  } catch {}
  if ($proc) {
    Write-Host '正在重启反重力，让新插件和技能生效...'
    Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
  } else {
    Write-Host '正在启动反重力...'
  }
  Start-Process -FilePath $agExe -ArgumentList '--remote-debugging-port=0'
  # 等调试端口文件出现，再启动胶囊守护进程
  $portFile = Join-Path $env:APPDATA 'Antigravity\DevToolsActivePort'
  for ($i = 0; $i -lt 35; $i++) {
    if ((Test-Path -LiteralPath $portFile) -and ((Get-Item -LiteralPath $portFile).Length -gt 0)) { break }
    Start-Sleep -Milliseconds 800
  }
  Start-Sleep -Seconds 3
} else {
  Write-Host '提示：没找到反重力（Antigravity.exe），请先安装并打开反重力后再运行一次本安装器。'
}

# 9. 启动顶栏小按钮守护进程（并设置开机自启）
$capInstall = Join-Path $CapsuleDir 'install.mjs'
try {
  & $nodeExe $capInstall install
} catch {
  Write-Host "胶囊守护进程启动失败（不影响对话出图）：$($_.Exception.Message)"
}

Write-Host ''
Write-Host '===== 安装完成 ====='
Write-Host '1) 首次使用：如果反重力里还没登录 Google Flow，请先在内置浏览器里打开 flow.google.com 登录一次（登录态会记住）。'
Write-Host '2) 之后在反重力对话里直接说“生成XXX”“出图XXX”“画一张XXX”，就会自动按插件保存的参数走 Google Flow 出图。'
Write-Host '3) 对话框会直接显示图片（可右键复制/另存），并提示“本次走的是 Google Flow”及消耗点数、剩余点数、耗时。'
Write-Host '4) 反重力顶栏的小方形按钮点一下展开面板，再点收起；面板右上角 ↻ 可在后台刷新 Flow 模型/设置/点数。'
Write-Host '5) 想改默认参数：在顶栏小按钮面板里改下拉即可，下一次出图自动按新设置。'