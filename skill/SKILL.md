---
name: google-flow-auto
description: >-
  Generate pictures with the user's Google Flow plugin (Flow 点数) directly from
  Antigravity chat. Use WHENEVER the user asks in natural language to generate,
  draw, create, make or paint an image — e.g. "生成一只橘猫", "画一张海报",
  "生成XXX", "来张头像", "帮我出张图" — even if they do NOT mention Flow, Google
  Flow, Flow 点数 or Nano Banana. The `generate_flow_image` MCP tool applies the
  user's saved Flow plugin settings automatically, shows the finished images
  inline in the chat, and reports credits consumed. Also use for explicit Flow
  image requests. Video generation still uses the older browser flow below.
---

# Google Flow 对话内直接出图（图片）

用户在对话里说“生成XXX / 画一张XXX / 来张图”等，就是让 Google Flow 按插件里保存好的图片设置出图，图片直接显示在对话窗口（可右键复制 / 下载原图），不是给文件路径。

## 1. 直接调用 `generate_flow_image`（优先、也是唯一需要做的图片流程）

MCP 工具：`google-flow-control` → `generate_flow_image`，参数只有 `prompt`。

- 不需要先问用户确认，不需要先调 `get_flow_config`、不需要浏览器子代理、不需要手动点 Flow 页面。工具内部会自己：
  1. 读取插件保存的图片配置（模型 / 宽高比 / 分辨率 / 思考等级 / 数量）；
  2. 在反重力后台开隐藏标签页进 Flow，套用设置，填入提示词，真实点击生成；
  3. 轮询到生成完成，下载原图；
  4. 把原图写入本机结果索引，对话里自动渲染 Google Flow 出图卡片（直接显示原图、参数、本次消耗、剩余点数、提交时间、等待耗时、提示词，可点开大图/右键可复制 / 下载原图），并返回文字结果供回复；
  5. 自动写入最近生成记录，顶栏 Flow 胶囊面板同步更新。
- 如果用户本轮明确说了某个参数（例如“用 16:9”“生成 4 张”“Nano Banana 2 Lite”“1K”），先调 `set_flow_config` 改对应字段再调 `generate_flow_image`；用户没说就完全按已保存的配置，不要乱改。
- 把用户的简短描述扩写成一条完整、可独立使用的视觉提示词（英文效果最好，中文也行）：主体与动作、风格/媒介、构图/镜头、光线与氛围；用户要求画面里有文字时，把文字放在英文引号里并写清字体感觉。保留用户要求的对象，别擅自换主题。用户如果已经给了很完整的提示词，就原样用。
- 一次只调用一次 `generate_flow_image`，别并行、别重复提交（每次都会消耗点数）。生成通常要 40–120 秒，耐心等工具返回，不要中途重试。

## 2. 回复用户

- 回复开头先说清楚 **本次生成走的是 Google Flow**（按插件里保存的设置自动出图，不是内置图像模型），让用户一眼知道走了 Flow。
- 图片已经以 Google Flow 出图卡片直接显示在对话里，直接让用户看/右键可复制图片 / 下载原图即可。**不要只给本地文件路径**，不要贴 `file://` 链接，不要把路径当主要交付，也不要说“在上面的工具结果里”。
- 回复里报清（用工具返回的文字和 `structuredContent`，没有的数字就直说没读到，不要编）：
  - 实际使用的模型、宽高比、分辨率、思考等级、数量；
  - 本次消耗点数（`creditsConsumed` / `costNow`）、剩余点数（`creditsAfter`）、重置时间（如有）；
  - 提交时间（本地时间）与等待耗时（秒）。
- 工具报失败：把错误原因和当前设置用大白话告诉用户（比如未登录、点数不足、页面改版、超时），不要反复重试烧点数。

## 3. 视频生成（暂未接入新工具，沿用原浏览器流程）

视频请求（Omni 1.2 Flash / Veo 3.1 - Lite、时长、清晰度等）仍按下面的旧流程走浏览器子代理，先调 `get_flow_config` 读保存的视频参数：

| 字段 | 含义 | 取值 |
| --- | --- | --- |
| `videoModel` | 视频模型 | `Omni 1.2 Flash` / `Veo 3.1 - Lite` |
| `videoSubMode` | 视频子模式 | `帧` / `素材` |
| `videoAspectRatio` | 视频宽高比 | `16:9` / `9:16` |
| `videoResolution` | 视频清晰度 | `360p` / `720p`（Veo 3.1 - Lite 固定 `720p`） |
| `videoDuration` | 视频时长（秒） | Omni 1.2 Flash：`3`–`15`；Veo 3.1 - Lite 固定 `8` |
| `videoCount` | 视频输出数量 | `x1`–`x4` |

- 视频扣点参考 `get_flow_config` 返回的 `cost.video`（Omni：360p `{3:3,4:4,8:8,15:20}`，720p `{3:9,4:12,8:24,9:27,10:30,11:36,15:60}`，其余秒数是估算，`approx: true` 要跟用户说“约”；Veo 固定 10 点/条 × 数量）。当前图片模型均 0 点。
- 第一次视频请求：`invoke_subagent`，`TypeName: "browser"`、`Role: "Google Flow Automator"`、`Model: "flash"`。Prompt 带上：打开 Flow、确认登录、按上表逐项设置、填提示词生成、等完成、下载产物、读取页面点数（生成前剩余点数、完成后剩余点数、“生成将消耗 N 个点数”、重置时间）。记住 `conversationId`，同一对话后续复用 `send_message`。
- 卡在未登录、验证码或界面改版：立刻停手，用大白话告诉用户要处理什么。
- 完成后调 `record_flow_run` 记录，并给全：提示词、**成品路径**、模型及参数、提交时间、等待耗时、本次消耗与剩余点数（页面没显示就直说）。

## 4. 用户可看到的插件形态

- 顶栏小方形按钮（Flow 图标）+ 点击展开/再点收起的 296px 折叠面板（图片设置 / 视频设置 / 最近生成 / 最近记录），↻ 在后台开隐藏页抓最新点数/模型/比例，不占用前台。
- 插件保存的图片配置就是 `generate_flow_image` 使用的配置；用户改面板里的下拉，下一次“生成XXX”就按新设置走。