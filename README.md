# Google Flow Control

**简体中文** · [English](README_EN.md)

<img src="assets/logo.png" width="96" alt="Google Flow Control logo" align="right" />

在 **Antigravity（反重力）** 里用一句普通的话走 **Google Flow** 出图：图片直接显示在对话窗口里，可右键复制 / 下载原图；顶栏小按钮呼出与 AGY 同款的深灰悬浮胶囊面板，集中管理图片 / 视频参数、额度预估、剩余点数、最近生成与历史记录。

> Windows 一键安装 · 自动后台出图 · 不抢前台 · 本地数据不上传

![胶囊面板](assets/capsule-panel.png)

---

## 更新日志

### v1.0.1 — 2026-12-30（最新）

- 修复连续出图时的浮层残留：`readCredits()` 读取点数后会点击 `.cdk-overlay-backdrop` 并发送 `Escape` 关闭账号浮层，等待时间由 250ms 调为 350ms。
- 修复设置面板竞态：`panelOpen()` 只认可见且包含“图片 / 视频”的 `mat-button-toggle`，不再被隐藏或残留节点误判。
- 新增 `dismissOverlay()` 统一关闭所有可见遮罩并发送 `Escape`。
- `ensurePanel()` 由单次尝试改为最多重试 3 次，失败时先清遮罩再重新点设置按钮，解决偶发“找不到图片/视频切换”。
- `closePanel()` 关闭时同样调用 `dismissOverlay()`；安装包已用最新 `flow-driver.mjs` 重新打包。

> 下载最新安装包：[v1.0.1 Release](https://github.com/HarrYL4518/google-flow-control/releases/tag/v1.0.1) · 完整记录：[CHANGELOG.md](CHANGELOG.md)

---

## 功能特性

- **对话直接出图**
  在对话里直接说“生成一只橘猫”“画一张海报”“出张图”，无需额外说“用 Flow”或调用命令；插件自动读取保存的图片参数，在后台隐藏标签页套用设置、填入提示词并点击生成，回复会说明**本次走的是 Google Flow**，并回报消耗点数、剩余点数与耗时。

- **图片内嵌对话 + 右键复制 / 下载原图**
  出图完成后以图片卡片直接内嵌在对话中（不是文件路径），卡片显示模型、比例、分辨率、思考等级、数量、本次消耗、剩余点数、提交时间、等待耗时与提示词；图片点右键可**复制图片到系统剪贴板**、**下载原图到系统下载目录**或**查看大图**；重开对话后卡片图片仍可恢复。

- **顶栏小按钮 + AGY 同款悬浮胶囊**
  标题栏工具组里的星形小按钮（带绿色状态点）点一下呼出、再点一下收起；面板是吸附右侧的悬浮层，不分割侧栏、不挤压主对话区；按住头部可临时拖动；视觉对齐 AGY 原生界面（扁平深灰底、细灰边框、中性文字、深灰圆形激活态）。

- **参数折叠 + 额度预估**
  「图片 / 视频」各占一行折叠标题，行尾直接显示本次**额度预估**（如 `0 点` / `40 点`）；展开后按字段提供下拉列表，覆盖当前 Flow 模型与选项，改完即时保存，下一次出图生效。

- **↻ 一键刷新**
  面板头部刷新按钮会在后台自动打开隐藏 Flow 页面，拉取最新可用模型、参数选项与剩余点数并更新面板，全程不抢鼠标、不切前台。

- **轻量记录**
  「最近」只占一行小字；「记录」默认折叠，每条两行极小字展示类型、模型、时间、耗时、消耗、剩余点数与提示词摘要。

- **新电脑装好即用**
  一键安装器自动查找 / 下载便携 Node 22、写 MCP 配置、安装技能与全局规则、配置顶栏胶囊开机自启；安装后无需额外命令，普通“生成 / 出图”自动走 Flow。

- **本地与隐私**
  配置、历史、原图全部保存在本机 `%USERPROFILE%\.gemini\antigravity\plugin_data\google-flow-control\`；对话卡片图片由本机只读服务提供（`127.0.0.1` 随机端口 + 随机 token），不上传第三方。

---

## 快速安装（Windows）

1. 准备：已安装并打开过一次 **Antigravity 2.43.x（Windows）**，网络可访问 `https://flow.google.com`，Google 账号带 Flow 点数。
2. 下载安装包：[`dist/google-flow-control-installer.zip`](dist/google-flow-control-installer.zip)，**解压整个文件夹**到任意位置。
3. 双击根目录的 **`install.bat`**，等待安装器提示完成并自动重启反重力。
4. 首次使用：在反重力内置浏览器打开 `https://flow.google.com` 登录一次 Google 账号（登录态会保留）。
5. 回到反重力对话，直接说：**“生成一只橘猫，水彩风”**。

手动 PowerShell 安装：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

> 不要只单独拷贝 `install.bat`；不要用管道方式直接跑 `install.ps1`。

详见 [`安装方法与功能介绍.md`](安装方法与功能介绍.md)。

---

## 顶栏胶囊怎么用

| 区域 | 作用 |
| --- | --- |
| 标题栏星形小按钮 | 点击呼出 / 收起胶囊面板，绿点表示状态 |
| 头部 | 绿点 + `Flow` + 当前摘要 + 剩余点数 + `↻` 刷新；按住头部可临时拖动位置 |
| 图片行 | 显示图片参数摘要与额度预估；点击展开 7 项下拉设置（模型 / 宽高比 / 分辨率 / 思考等级 / 数量等） |
| 视频行 | 显示视频参数摘要与额度预估；点击展开视频模型 / 模式 / 比例 / 分辨率 / 时长 / 数量 |
| 最近 | 单行显示最近一次生成的类型、模型、耗时、消耗与剩余点数 |
| 记录 | 折叠展示最近生成历史 |

---

## 默认参数

| 项目 | 默认值 |
| --- | --- |
| 图片模型 | Nano Banana 3 |
| 图片宽高比 | 8:1 宽横幅 |
| 图片分辨率 | 2K |
| 思考等级 | 高 |
| 图片数量 | x2 |
| 视频模型 | Omni 1.2 Flash |
| 视频模式 | 帧 |
| 视频比例 | 9:16 |
| 视频分辨率 | 360p |
| 视频时长 | 15 秒 |
| 视频数量 | x2 |

> 均可在胶囊面板里随时修改，改完即存。当前对话内“一句话直接出图”针对图片；视频参数与额度预估可在面板中配置查看，视频一键生成仍走旧的浏览器流程。

---

## 仓库结构

```text
google-flow-control/
├─ install.bat                  # 双击一键安装入口
├─ install.ps1                  # 安装脚本
├─ plugin/                      # MCP 插件（出图、卡片、本机服务、Logo）
├─ capsule/                     # 顶栏小按钮 + 悬浮胶囊（JS/CSS/守护进程）
├─ skill/SKILL.md               # 对话自动走 Flow 的技能说明
├─ rules/google-flow-rule.md    # 全局规则
├─ assets/                      # Logo 与界面截图
├─ dist/                        # 打包好的 Windows 一键安装包 zip
├─ README.md                    # 中文介绍
├─ README_EN.md                 # English introduction
├─ CHANGELOG.md                 # 更新日志 / Changelog
└─ 安装方法与功能介绍.md          # 完整安装与使用文档
```

---

## 常见问题

- **提示没登录 Flow**：在反重力内置浏览器打开 `https://flow.google.com` 登录一次再重试。
- **提示找不到反重力调试端口**：确认反重力正在运行；正常通过安装器或带 `--remote-debugging-port=0` 的快捷方式启动。
- **提示上一张还在生成**：一次只跑一个任务，等当前这张回来再发下一条。
- **改了参数不生效**：面板下拉改完即时保存，对话出图每次读取最新配置。
- **顶栏看不到小按钮**：确认安装后反重力已重启；必要时在 `%USERPROFILE%\.gemini\antigravity\flow-capsule` 用 Node 运行 `install.mjs start`。
- **费用说明**：面板中的额度是按当前模型 / 点数表估算的预估，实际扣点以 Google Flow 账号页面为准。

---

## 卸载

1. 在 `%USERPROFILE%\.gemini\antigravity\flow-capsule` 用 Node 运行 `install.mjs uninstall` 停止守护进程与开机自启；
2. 删除以下目录即可完全移除：
   - `%USERPROFILE%\.gemini\config\plugins\google-flow-control`
   - `%USERPROFILE%\.gemini\antigravity\skills\google-flow-auto`
   - `%USERPROFILE%\.gemini\antigravity\flow-capsule`
   - `%USERPROFILE%\.gemini\antigravity\plugin_data\google-flow-control`

---

## 声明

本项目是个人自用的第三方 Antigravity 插件，与 Google 官方无隶属关系。“Google Flow”及相关标识归 Google LLC 所有；使用插件时需自行拥有合法的 Google 账号与 Flow 点数，并遵守 Google Flow 的服务条款。出图操作会真实消耗账号内点数。
