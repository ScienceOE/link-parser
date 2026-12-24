# Video Recording

可选功能：用浏览器原生 `captureStream()` + `MediaRecorder` 对视频录制 N 秒，输出 `.webm` 文件。仅当用户明确要求“录屏 / 录像 / 录 N 秒”时触发。

> ⚠️ **使用边界** — 仅用于个人预览和内容审核等合法用途；禁止用于破解 DRM、规避平台保护措施、批量采集或二次分发他人版权内容。录制文件只写入本地，不会自动上传到任何外部服务。

> 正常运行不需要阅读本文件。`SKILL.md` 直接调用 `scripts/parse.mjs --record S`；这里仅记录维护说明。

## 调用方式

```bash
node "${KIMI_SKILL_DIR}/scripts/parse.mjs" "<视频URL>" --record 5
```

- 实现位置：`scripts/parse.mjs` 中的 `recordVideo()` 与 `prepareMedia()`。
- 输出：`.webm` 保存在 `--output-dir`（默认当前工作目录），命名 `clip_{N}s_yyyyMMddHHmmss_<id>.webm` 并以排他写入避免覆盖，JSON 的 `recording` 字段返回 `{ file, sizeBytes, durationSec, mimeType }`。显式录屏失败时返回 `MEDIA_CAPTURE_FAILED`、`partial: true` 和退出码 2，已取得正文仍保留。

## 维护要点

- **无需外部工具/下载目录猜测**：录制函数在页面内用 `FileReader.readAsDataURL(blob)` 把视频数据转成 data URL 返回给 Node，由 Node 解码 base64 写入本地目标路径。这样既不依赖浏览器“下载目录”（真实浏览器和 Playwright 下载目录不同），也不会把 base64 字符串打印进 stdout。
- **解析 data URL 用 `;base64,` 分隔**：VP9 音轨格式为 `data:video/webm;codecs=vp9,opus;base64,...`，MIME 参数里自带逗号，不能用 `split(",")[1]` 取数据。
- **后台 MSE 与定时器**：录制前先执行与截帧相同的 `prepareMedia()`（WebBridge 下启用 CDP 焦点模拟，避免 `document.hidden` 导致播放器不缓冲；等待 `readyState >= 2`）。录制期间页面保持焦点模拟，避免 `setTimeout` 被后台节流拉长。
- **音轨与编码**：优先 `video/webm;codecs=vp9`，不支持时回退 `video/webm` 或浏览器默认格式；实测输出包含 `vp9` 视频与 `opus` 音轨（`video/webm;codecs=vp9,opus`）。脚本为避免打扰用户会静音 `<video>` 播放。
- **与截帧的区别**：截帧生成 PNG 静态预览，录屏生成动态 `.webm`（含媒体流音轨信息，取决于源媒体编码）。
