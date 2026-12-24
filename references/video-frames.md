# Video Frame Capture

可选功能：截取视频前 N 秒的帧画面（PNG），仅当用户明确要求“截帧 / 逐帧 / 取帧 / 视频预览”时触发。

> 正常运行不需要阅读本文件。`SKILL.md` 直接调用 `scripts/parse.mjs --frames N`；这里仅记录维护说明。

## 调用方式

```bash
node "${KIMI_SKILL_DIR}/scripts/parse.mjs" "<视频URL>" --frames 5
```

- 实现位置：`scripts/parse.mjs` 中的 `runFrames()` 与 `prepareMedia()`。
- 输出：帧图保存在 `--output-dir`（默认当前工作目录）下独立 UUID 子目录 `frames_<uuid>/frame_XXs.png`，精简 JSON 的 `frames` 字段只返回文件路径列表（最多在卡片展示前 5 帧），**不会**把图片字节塞进模型上下文。显式截帧失败时返回 `MEDIA_CAPTURE_FAILED`、`partial: true` 和退出码 2，已取得正文仍保留。
- 支持后端：WebBridge（`screenshot` 的 `selector: "video"` + 绝对路径 `path`）与本地 Playwright（`locator('video').first().screenshot`）。

## 维护要点

- **后台标签页缓冲暂停**：B站等播放器在 `document.hidden === true` 时暂停 MSE 喂流，导致 `<video>` 一直 `readyState: 0`、无声 `play()` 也无效。WebBridge 后端在截帧前调用 CDP `Page.bringToFront`（WebBridge 实现为焦点模拟，不抢占用户系统焦点，但令 `document.hidden` 变为 `false`）。
- **不要 `await video.play()`**：某些情况下 `play()` 返回的 Promise 迟迟不 settle。用非阻塞调用（`v.play().catch(...)`）并在 **Node 侧** 轮询 `readyState >= 2 && duration > 0`（避免 Chrome 后台标签页把页面内循环 `setTimeout` 限流为 1 秒/次）。
- **seek 与弹幕**：截图前用 CSS 隐藏 `.bpx-player-dm` 弹幕层（否则元素截图会包含弹幕 DOM 覆盖层）；每次设 `currentTime = t` 后等待 `seeked` 事件（事件回调不受后台定时器限流）再截图。
- **CORS 限制**：跨域视频画到 `<canvas>` 会被污染导致 `toDataURL` 抛错，因此使用元素截图而非 canvas 导帧。
