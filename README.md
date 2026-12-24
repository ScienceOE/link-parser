# link-parser

兼容 `SKILL.md` 规范的链接解析 Skill（面向 DeepSeek Harness、Kimi Code 等助手）：解析主流中文平台链接，提取结构化内容。

默认由 `scripts/parse.mjs` 统一执行浏览器导航、就绪等待、提取和精简输出：云服务器/无显示设备使用无头 **Playwright**，桌面可优先 **Kimi WebBridge** 复用真实浏览器登录态。模型只需运行一条命令并读取精简 JSON，无需在对话中读取各平台提取器代码或拼接大段 JS。

## 支持平台

| 平台 | 子类型（脚本按 URL 自动路由） | 提取内容 |
|---|---|---|
| **B站** | 视频（自动清洗跟踪 query 防自动连播串号）/ 专栏 `/read/` | 标题、UP主、发布时间、播放/点赞/投币/收藏/弹幕、封面、标签、分P、简介 |
| **抖音** | 视频 `/video/`、分享页 | 标题、作者、粉丝数、发布时间、点赞/评论/收藏/分享、AI 章节摘要、视频章节列表 |
| **公众号** | `mp.weixin.qq.com/s/...` | 标题、公众号名、原创作者、发布时间、封面、正文、图片列表 |
| **头条/西瓜** | 头条文章 / 西瓜视频（含移动版） | 标题、作者、发布时间、封面、正文 |
| **知乎** | 问答答案 / 专栏文章 / 想法 | 问题标题、答主、发布时间、赞同/评论/收藏/喜欢、正文 |
| **通用网页** | 其他域名兜底 | OG meta（标题、描述、封面）+ 正文兜底 |

可选扩展（仅用户显式要求或传参时触发）：视频逐秒截帧（`--frames N`）、视频录屏（`--record S`，输出 `.webm`）。

## 文件结构

```
link-parser/
├── SKILL.md                  # 精简主流程：触发条件 + 一条 Bash 命令 + 退出码处理
├── scripts/
│   ├── parse.mjs             # 执行入口：双后端 + 路由 + 超时 + 截帧/录屏 + 精简输出
│   └── url-policy.mjs        # HTTP/HTTPS、DNS、内网/环回地址与跳转安全策略
├── test-harness/             # 自动化回归测试（Playwright）
└── references/               # 各平台提取器唯一代码源（test-harness 与 parse.mjs 共用）
    ├── bilibili.md           # B站视频/专栏提取器
    ├── douyin.md             # 抖音视频提取器
    ├── wechat.md             # 公众号文章提取器
    ├── toutiao.md            # 头条文章 + 西瓜视频提取器
    ├── zhihu.md              # 知乎问答/专栏/想法提取器
    ├── generic.md            # OG meta 兜底
    ├── video-frames.md       # 截帧功能维护说明
    ├── video-record.md       # 录屏功能维护说明
    └── test-links.md         # 回归测试链接清单（平台改版后验证用）
```

## 安装

将仓库克隆（或复制）到助手的 skills 目录下，目录名建议为 `link-parser`：

- Kimi Code 用户级：`~/.kimi-code/skills/link-parser/` 或 `~/.agents/skills/link-parser/`
- Kimi Code 项目级：`.kimi-code/skills/link-parser/` 或 `.agents/skills/link-parser/`
- 其他兼容 `SKILL.md` 规范的助手：按其 skills 目录约定放置

运行环境要求：Node `>=20`（建议 22 或 24 LTS）。

### 云服务器 / 无显示设备

```bash
cd test-harness
npm ci
npx playwright install --with-deps chromium   # Linux；其他系统用 npx playwright install chromium
export LINK_PARSER_BACKEND=playwright
node ../scripts/parse.mjs "<URL>"
```

Linux 截帧若出现中文方块，安装 Noto CJK 中文字体。普通文本解析会自动拦截图片、字体和视频流下载；显式截帧或录屏时会自动放行。

需要登录态时，在本地有界面的 Playwright 浏览器登录目标网站，再导出状态：

```bash
cd test-harness
node --input-type=module -e '
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: false });
const context = await browser.newContext();
await (await context.newPage()).goto("https://www.douyin.com/");
await new Promise(resolve => { console.log("登录完成后按回车保存"); process.stdin.once("data", resolve); });
await context.storageState({ path: "storage-state.json" });
await browser.close();
'
```

将 `storage-state.json` 上传到服务器私有目录并设为仅本人可读写（Linux/macOS 可 `chmod 600 storage-state.json`），然后运行：

```bash
node scripts/parse.mjs "<URL>" --backend playwright --storage-state /secure/path/storage-state.json
```

登录态包含敏感 Cookie/localStorage，不要上传到公开位置、提交 Git 或交给无关 Agent。`--storage-state` 与 `--profile` 互斥。

### 桌面浏览器

默认 `auto` 优先本机 **Kimi WebBridge**（`127.0.0.1:10086`，扩展已连接），复用真实浏览器登录态；不在线时回退本地 Playwright。显式传入 `--storage-state`、`--profile` 或 `--headed` 时直接选 Playwright。

本地 Playwright 安装：

```bash
cd test-harness
npm ci
npx playwright install chromium
```

## 使用

在助手中直接发送链接并要求解析/总结，或手动调用（Kimi Code 斜杠命令带冒号）：

```
/skill:link-parser https://www.bilibili.com/video/BVxxxx/
```

直接运行命令行脚本也可以：

```bash
node scripts/parse.mjs "<URL>"                    # 精简 JSON（默认正文截断 2000 字）
node scripts/parse.mjs "<URL>" --format card      # Markdown 卡片
node scripts/parse.mjs "<URL>" --out full.json    # 完整原始 JSON 另存到本地文件
node scripts/parse.mjs "<URL>" --frames 5         # 显式截取前 5 秒帧图
node scripts/parse.mjs "<URL>" --record 5         # 显式录制 5 秒 .webm
node scripts/parse.mjs "<URL>" --output-dir artifacts
node scripts/parse.mjs "<URL>" --storage-state /secure/path/storage-state.json
```

stdout 默认精简到 2000 字正文，所有 JSON 输出还有 32KB 总上限；完整结果写入 `--out`。`--frames` 支持 1–30，`--record` 支持 1–120 秒，非法数字和格式会在启动浏览器前报错。每次媒体任务使用唯一文件名或目录，避免并发覆盖。

任务默认总时限为 90 秒，并按截帧/录屏时长增加；可通过 `LINK_PARSER_TIMEOUT_MS` 调整。`NAVIGATION_FAILED`、`TIMEOUT`、`MEDIA_CAPTURE_FAILED` 等页面/任务错误退出 `2` 且仍输出 JSON；显式媒体失败会保留正文并标记 `partial: true`。

更多参数见 `node scripts/parse.mjs --help`。

## 回归测试

`test-harness/` 提供基于 Playwright 的提取器回归测试：

```bash
cd test-harness
npm install                       # playwright@^1.66.1
npx playwright install chromium   # 首次下载浏览器
npm test                          # 离线门禁：单测 + DOM fixtures + 本地 HTTP CLI 端到端（不访问外网）
node run-tests.mjs                # 在线实测各平台真实页面，写入 results/*.json
node run-tests.mjs douyin         # 单平台在线实测
node real-browser.mjs             # 用本机系统 Chrome（playwright-core，临时 profile）补测 B站/知乎
```

- `classify.test.mjs`：纯 Node 分类器单测，锁定 `PASS` / `BLOCKED` / `EXTRACTOR_FAIL` 语义（含“反向用例拿到非预期错误码绝不放行”）。
- `plan.test.mjs`：纯 Node 路由与精简输出单测（B站 URL 清洗、知乎/头条子变体、剔除 `bodyHtml`/`media` 等）。
- `fixtures.mjs`：用本地构造 DOM 验证提取器与守卫契约。跨平台换行符由 `extractors.mjs` 归一化，Windows `core.autocrlf=true` 下可直接运行。
- `cli.test.mjs`：通过本地 HTTP 服务真实启动 CLI，验证 JSON/退出码、参数拒绝、资源拦截、storageState、超时和浏览器进程回收。
- 在线实测属于“解析单条公开页面”，请勿用于批量采集。无登录态的本地 Chromium 遇到平台反爬时会计为 `BLOCKED`。

### CI 自动回归

`.github/workflows/regression.yml`：每周一 07:23 UTC 定时 + PR + 手动触发，环境为 Node 24，先跑纯 Node 单测（`classify.test.mjs`、`plan.test.mjs`）、离线 fixture（`fixtures.mjs`）和 CLI 端到端（`cli.test.mjs`），再跑 `ci-run.mjs` 全量链接回归，结果写入 job summary 并上传原始 JSON artifact。抖音正向链接可通过仓库 Actions variable `DOUYIN_URL` 更新，避免视频自然下架后持续产生环境噪声。

结果分三档：**PASS**（正向无 error 且核心字段齐全；反向命中预期 error 码）/ **BLOCKED**（导航失败/超时、HTTP 401/403/412/429/451/503、反爬正文/风控文案，或**正向用例**已报错且页面缺少内容容器；属环境限制，计警告不 fail）/ **EXTRACTOR_FAIL**（抛异常、正向空 title/缺字段、反向拿到非预期 error 码等；只有这档让 job 变红）。分类逻辑统一在 `test-harness/classify.mjs`。

注意：CI 运行在无登录态的数据中心 IP 环境，B站/抖音/知乎的正向用例出现 `BLOCKED` 属常见现象；要验证这些平台当前提取器是否有效，建议在已登录浏览器会话下用 WebBridge 后端实测。

## 工作原理

`scripts/parse.mjs` 通过 `test-harness/extractors.mjs` 从 `references/*.md` 的 ` ```js ` 代码块中读取平台提取器函数（**单一来源，不重复维护选择器**），然后注入对应后端的浏览器页面执行：

- **WebBridge 后端**：调用本机 HTTP 接口 `POST /command`（`navigate` / `evaluate` / `screenshot` / `cdp` / `close_session`），每次解析使用独立 session，完成后清理临时标签页；遇到登录墙/风控时通过 `mark_tab`（`keep: "handoff"`）保留标签页交给用户处理。截帧/录屏前通过 CDP `Page.bringToFront` 开启焦点模拟，避免后台标签页暂停 MSE 缓冲。
- **Playwright 后端**：调用 `playwright` 的 `chromium.launch`（或指定 `--profile` 的 `launchPersistentContext`）在本地浏览器执行，支持 `storageState`；普通解析按平台锚点等待并拦截图片、字体和视频流。所有路径都关闭 context/browser，`evaluate` 有 20 秒超时，整个任务另有总时限。仅允许 HTTP/HTTPS，并检查 DNS、短链和文档跳转中的内网/环回/保留地址；可信内网自测可显式设 `LINK_PARSER_ALLOW_PRIVATE=1`。

## 已知限制

- 纯客户端 SPA 若长时间不水合且无 SSR 数据，通用兜底可能只能拿到标题和少量 meta。
- B站/抖音的视频流多为 `blob:` MSE 地址或带签名过期的临时 URL，无法直接下载；流 URL 默认不出现在精简输出中。
- 截帧与录屏依赖 `<video>` 解码就绪；不同平台播放器在后台标签页会暂停 MSE 缓冲，脚本在截帧/录屏时会启用焦点模拟并等待缓冲。
- 本地网络无法访问的目标站点（如特定网络环境下的 `en.wikipedia.org`）会返回 `error: "NAVIGATION_FAILED"`（退出码 2），不代表提取器故障。

## 免责声明

本项目仅供个人学习与研究使用。使用者应仅解析自己有权访问的公开页面或本人登录会话中的内容，不得将提取的内容用于二次分发、批量采集、绕过付费墙或任何侵犯版权及平台用户协议的行为。各平台页面结构版权归平台所有，提取行为产生的法律责任由使用者自行承担。项目作者不对滥用导致的任何后果负责。

## License

[MIT](LICENSE) © weijing143
