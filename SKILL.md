---
name: link-parser
description: 解析 B站、抖音、微信公众号、头条/西瓜、知乎及网页链接，提取标题、作者、正文、互动数据和封面。当用户发来链接并要求解析链接、提取正文、读取文章内容或总结链接内容时使用；仅用户明确要求时才截帧或录屏。
whenToUse: 用户要求“解析这个链接 / 提取正文 / 总结这篇公众号、B站、抖音、知乎、头条链接”，或明确要求对链接中的视频截帧、录屏。非解析意图的随口“看看”不要触发。
type: prompt
---

# Link Parser

通过脚本完成导航、等待、平台子类型路由、提取、重试和正文截断。默认优先走 **Kimi WebBridge**（复用用户真实浏览器登录态），WebBridge 不在线时自动回退本地 **Playwright**。运行时**不要**阅读 `references/*.md`（它们只供人工维护选择器用）。

## 执行命令

用 Bash 运行一条命令（URL 放在双引号内）：

```bash
node "${KIMI_SKILL_DIR}/scripts/parse.mjs" "<URL>"
```

按需附加参数（未要求时一律不加）：

| 场景 | 参数 |
|---|---|
| 用户只要总结/看看讲了什么 | 默认即可（`body` 截断到 2000 字，足够写摘要）；需要更全正文用 `--body-chars 4000` |
| 用户明确要求截帧/视频预览/逐帧 | 加 `--frames N`（如 `--frames 5`；结果只含本地图片路径） |
| 用户明确要求录屏/录像/录 N 秒 | 加 `--record N`（保存 `.webm` 到当前工作目录，返回文件路径与大小） |
| 需要完整正文、`images`、`bodyHtml` 或 `media` 流地址 | 加 `--out <本地文件路径>` 后按需在本地读取；不要把完整 JSON 直接贴进对话 |
| 用户要直接可用的 Markdown 卡片 | 加 `--format card` |

默认 `--backend auto`：优先 WebBridge（`127.0.0.1:10086`，需扩展在线），否则本地 Playwright。WebBridge 正常解析完成后会自动关闭本次打开的标签页；本地 Playwright 可用 `--profile <目录>` 或环境变量 `BROWSER=chrome` 复用 Chrome。

## 退出码与处理

- **退出码 `0`**：stdout 是精简 JSON（已剔除 `bodyHtml`、`media`、`images`，并保留 `platform/url/title/author/publishTime/stats/cover/body` 等）。据此回复用户：
  - 标题（带 `url` 链接）、作者、发布时间/时长、主要互动数据（按需省略空项）。
  - 用户要求**总结/看看**：用 2–4 句话概括 `body`，不贴整段原文。用户要正文时再贴正文（已截断则注明）。
  - 若含 `frames`：最多附前 5 帧链接；若含 `recording`：给出 `.webm` 文件路径和大小。
  - 默认不向用户展示原始视频流 URL。
- **退出码 `2`**：stdout 仍是含 `error`、`message` 的 JSON，不要当作脚本崩溃：
  - `LOGIN_WALL` / `WALL`：需要登录或触发风控。脚本已尽量在浏览器中保留该标签页，告诉用户“请在浏览器该标签页完成登录/验证后让我重试”。不要尝试绕过。
  - `NAVIGATION_FAILED`：页面网络不可达或导航失败（如当前网络访问不了 Wikipedia），如实告知。
  - 其他错误码（如 `NO_STATE`、`VIDEO_NOT_FOUND`、`DELETED`、`NO_ANSWER`）：说明链接失效、内容删除、未渲染出数据或页面结构变化，附上 `message`。若存在 `fallbackFrom`，表示平台提取器抛异常后已由通用网页兜底成功。
- **退出码 `1`**：stdout 为 `error: "RUNNER_ERROR"`，是运行环境故障。提示用户二选一：连接 Kimi WebBridge 扩展；或运行 `cd "${KIMI_SKILL_DIR}/test-harness" && npm install && npx playwright install chromium` 安装本地兜底依赖。

## 边界

仅解析用户有权访问的公开页面或本人登录会话内容，用于个人阅读与审计；不批量采集、不绕过付费墙、不二次分发受版权保护的内容。
