#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { getExtractorSource } from "../test-harness/extractors.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEBBRIDGE_URL = process.env.WEBBRIDGE_URL || "http://127.0.0.1:10086";
const SHORT_HOSTS = new Set(["b23.tv", "v.douyin.com", "url.cn", "t.cn"]);
const PLATFORM_EMOJI = {
  bilibili: "📺", douyin: "🎵", wechat: "📰", toutiao: "📰", zhihu: "💬", generic: "🌐",
};

function hostIs(host, domain) {
  return host === domain || host.endsWith("." + domain);
}

export function isShortUrl(urlString) {
  try {
    return SHORT_HOSTS.has(new URL(urlString).hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function planForUrl(urlString) {
  const u = new URL(urlString);
  const host = u.hostname.toLowerCase();
  const pathName = u.pathname;

  if (hostIs(host, "bilibili.com") || host === "b23.tv") {
    if (pathName.startsWith("/read/")) {
      return { platform: "bilibili", variant: "article", navigateUrl: u.origin + u.pathname, waitMs: 1500 };
    }
    const bvid = (u.href.match(/BV[0-9A-Za-z]{10}/) || [])[0];
    if (bvid) {
      return {
        platform: "bilibili",
        variant: "video",
        arg: bvid,
        navigateUrl: `https://www.bilibili.com/video/${bvid}/`,
        waitMs: 1000,
      };
    }
  }

  if (hostIs(host, "douyin.com") || hostIs(host, "iesdouyin.com")) {
    const cleanVideo = pathName.match(/^\/video\/\d+/);
    return {
      platform: "douyin",
      navigateUrl: cleanVideo ? u.origin + cleanVideo[0] + "/" : u.href,
      waitMs: 4000,
    };
  }

  if (host === "mp.weixin.qq.com" || host === "weixin.qq.com" || hostIs(host, "weixin.qq.com")) {
    return { platform: "wechat", navigateUrl: u.href, waitMs: 2000 };
  }

  if (hostIs(host, "ixigua.com")) {
    return { platform: "toutiao", variant: "xigua", navigateUrl: u.href, waitMs: 3000 };
  }
  if (hostIs(host, "toutiao.com")) {
    return { platform: "toutiao", variant: "article", navigateUrl: u.href, waitMs: 3000 };
  }

  if (hostIs(host, "zhihu.com")) {
    const variant = host === "zhuanlan.zhihu.com" || pathName.startsWith("/p/")
      ? "article"
      : pathName.startsWith("/pin/") ? "pin" : "answer";
    return { platform: "zhihu", variant, navigateUrl: u.href, waitMs: 3000 };
  }

  return { platform: "generic", navigateUrl: u.href, waitMs: 2000 };
}

function cleanFields(obj) {
  if (!obj || typeof obj !== "object") return undefined;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== "") out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

export function compactResult(r, { bodyChars = 2000, full = false } = {}) {
  if (full) return r;
  const out = {};
  const keys = [
    "platform", "url", "type", "title", "publishTime", "duration", "cover",
    "description", "isOriginal", "fansInfo", "fallbackFrom", "error", "message",
  ];
  for (const k of keys) {
    if (r[k] !== undefined && r[k] !== null && r[k] !== "") out[k] = r[k];
  }
  const author = cleanFields(r.author);
  if (author) out.author = author;
  const stats = cleanFields(r.stats);
  if (stats) out.stats = stats;
  if (typeof r.body === "string" && r.body) {
    const cleanBody = r.body.replace(/\n{3,}/g, "\n\n").trim();
    out.body = bodyChars > 0 && cleanBody.length > bodyChars
      ? cleanBody.slice(0, bodyChars) + `…(已截断，原正文共 ${cleanBody.length} 字，完整内容可用 --out 保存或加大 --body-chars)`
      : cleanBody;
  }
  return out;
}

function renderCard(r, extras = {}) {
  const lines = [`## ${PLATFORM_EMOJI[r.platform] || "🌐"} 链接解析`];
  if (r.title) lines.push(`**标题**：[${r.title}](${r.url || ""})`);
  if (r.author?.name) lines.push(`**作者**：${r.author.name}`);
  if (r.publishTime) lines.push(`**发布**：${r.publishTime}`);
  if (r.duration) lines.push(`**时长**：${r.duration}`);
  if (r.stats && Object.keys(r.stats).length) {
    lines.push(`**数据**：${Object.entries(r.stats).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
  }
  if (r.error) lines.push(`**状态**：${r.error}${r.message ? ` — ${r.message}` : ""}`);
  if (r.cover) lines.push(`\n![](${r.cover})`);
  if (r.body) lines.push(`\n### 正文/简介\n${r.body}`);
  if (extras.frames?.length) {
    lines.push(`\n### 🎬 视频预览帧\n` + extras.frames.slice(0, 5).map((f) => `[第 ${f.time} 秒](${f.file})`).join(" "));
  }
  if (extras.recording) {
    lines.push(`\n### 🎥 视频录屏（${extras.recording.durationSec} 秒）\n已保存到 \`${extras.recording.file}\`（${(extras.recording.sizeBytes / 1024 / 1024).toFixed(2)} MB）`);
  }
  return lines.join("\n");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, options = {}, timeoutMs = 15000) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`非 JSON 响应（HTTP ${res.status}）：${text.slice(0, 160)}`);
  }
}

async function resolveShortUrl(urlString) {
  if (!isShortUrl(urlString)) return urlString;
  try {
    const res = await fetch(urlString, {
      redirect: "follow",
      signal: AbortSignal.timeout(10000),
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36" },
    });
    await res.body?.cancel().catch(() => {});
    if (res.url && !isShortUrl(res.url)) return res.url;
  } catch {
    // 服务端跳转解析失败时交由浏览器导航处理
  }
  return urlString;
}

class WebBridgeBackend {
  constructor() {
    this.name = "webbridge";
    this.session = `link-parser-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    this.tabId = null;
    this.keepTab = false;
  }

  static async available() {
    try {
      const r = await fetchJson(`${WEBBRIDGE_URL}/status`, {}, 2000);
      return !!(r && (r.running !== false) && (r.extension_connected !== false));
    } catch {
      return false;
    }
  }

  async cmd(action, args = {}, timeoutMs = 60000) {
    const body = await fetchJson(`${WEBBRIDGE_URL}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, args, session: this.session }),
    }, timeoutMs);
    if (!body || body.ok === false) {
      throw new Error(`WebBridge ${action} 失败：${JSON.stringify(body).slice(0, 240)}`);
    }
    return body.data || body;
  }

  async navigate(url) {
    if (!this.tabId) {
      const data = await this.cmd("navigate", { url, newTab: true, group_title: "link-parser 解析" }, 90000);
      this.tabId = data.tabId || null;
      return { url: data.url || url, tabId: this.tabId };
    }
    try {
      const data = await this.cmd("navigate", { url, newTab: false, tabId: this.tabId }, 90000);
      return { url: data.url || url, tabId: this.tabId };
    } catch {
      await this.cmd("evaluate", {
        code: `(() => { location.href = ${JSON.stringify(url)}; return true; })()`,
        tabId: this.tabId,
      });
      return { url, tabId: this.tabId };
    }
  }

  async evalCode(code, timeoutMs = 45000) {
    const data = await this.cmd("evaluate", { code, tabId: this.tabId }, timeoutMs);
    return data?.value;
  }

  async pageProbe() {
    try {
      return await this.evalCode(`(() => ({
        href: location.href,
        title: document.title || "",
        head: (document.body?.innerText || "").slice(0, 1500),
        hasVideo: !!document.querySelector("video"),
      }))()`);
    } catch {
      return { href: "", title: "", head: "" };
    }
  }

  async evaluateWithRetry(fnSrc, arg, attempts = 3) {
    const argSrc = arg === undefined ? "" : JSON.stringify(arg);
    const code = `(async () => { const __fn = (${fnSrc}); return await __fn(${argSrc}); })()`;
    let lastErr;
    for (let i = 0; i < attempts; i++) {
      try {
        return await this.evalCode(code);
      } catch (e) {
        lastErr = e;
        await sleep(800);
      }
    }
    throw lastErr;
  }

  async captureFrames(count, outDir) {
    return runFrames(this, count, outDir);
  }

  async takeScreenshot(file) {
    await this.cmd("screenshot", { selector: "video", format: "png", path: file, tabId: this.tabId });
  }

  async close() {
    if (!this.tabId) return;
    try {
      if (this.keepTab) {
        await this.cmd("mark_tab", { tabId: this.tabId, keep: "handoff" }).catch(() => {});
      }
      const closed = await this.cmd("close_session", {}).catch(() => null);
      if (!this.keepTab && !closed && this.tabId) {
        await this.cmd("close_tab", { tabId: this.tabId }).catch(() => {});
      }
    } catch {
      // 清理失败不影响已取得的解析结果
    }
  }
}

class PlaywrightBackend {
  constructor({ headed = false, profile = "" } = {}) {
    this.name = "playwright";
    this.headed = headed;
    this.profile = profile;
    this.keepTab = false;
  }

  async init() {
    const require = createRequire(path.join(ROOT_DIR, "test-harness", "package.json"));
    let pw;
    try {
      pw = require("playwright");
    } catch {
      throw new Error("本地 Playwright 未安装：请先运行 cd test-harness && npm install && npx playwright install chromium，或启动 Kimi WebBridge");
    }
    const channel = process.env.BROWSER === "chrome" ? "chrome" : undefined;
    if (this.profile) {
      this.ctx = await pw.chromium.launchPersistentContext(this.profile, {
        channel,
        headless: !this.headed,
        locale: "zh-CN",
        viewport: { width: 1440, height: 900 },
      });
      this.page = this.ctx.pages()[0] || (await this.ctx.newPage());
    } else {
      this.browser = await pw.chromium.launch({ channel, headless: !this.headed });
      this.ctx = await this.browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      this.page = await this.ctx.newPage();
    }
  }

  async navigate(url) {
    let httpStatus = null;
    let navigationError;
    try {
      const resp = await this.page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
      httpStatus = resp ? resp.status() : null;
    } catch (e) {
      navigationError = String(e?.message || e).slice(0, 200);
    }
    return { url: this.page.url(), httpStatus, navigationError };
  }

  async evalCode(code) {
    return this.page.evaluate(code);
  }

  async pageProbe() {
    try {
      return await this.page.evaluate(() => ({
        href: location.href,
        title: document.title || "",
        head: (document.body?.innerText || "").slice(0, 1500),
        hasVideo: !!document.querySelector("video"),
      }));
    } catch {
      return { href: this.page.url(), title: "", head: "" };
    }
  }

  async evaluateWithRetry(fnSrc, arg, attempts = 3) {
    const argSrc = arg === undefined ? "" : JSON.stringify(arg);
    const expr = `(async () => { const __fn = (${fnSrc}); return await __fn(${argSrc}); })()`;
    let lastErr;
    for (let i = 0; i < attempts; i++) {
      try {
        return await this.page.evaluate(expr);
      } catch (e) {
        lastErr = e;
        await sleep(800);
      }
    }
    throw lastErr;
  }

  async captureFrames(count, outDir) {
    return runFrames(this, count, outDir);
  }

  async takeScreenshot(file) {
    await this.page.locator("video").first().screenshot({ path: file, type: "png" });
  }

  async close() {
    if (this.keepTab) return;
    await this.ctx?.close().catch(() => {});
    await this.browser?.close().catch(() => {});
  }
}

async function prepareMedia(backend) {
  if (backend.name === "webbridge") {
    await backend.cmd("cdp", { method: "Page.bringToFront", params: {}, tabId: backend.tabId }).catch(() => {});
  }
  await backend.evalCode(`(() => {
    document.querySelectorAll('.bpx-player-dm').forEach(el => { el.style.display = 'none'; });
    const v = document.querySelector('video');
    if (!v) return false;
    v.muted = true;
    v.preload = 'auto';
    try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    return true;
  })()`);
  let state = null;
  for (let i = 0; i < 20; i++) {
    state = await backend.evalCode(`(() => { const v = document.querySelector('video'); return v ? { duration: v.duration, readyState: v.readyState } : null; })()`);
    if (state && state.duration > 0 && state.readyState >= 2) break;
    await sleep(300);
  }
  return state;
}

async function runFrames(backend, count, outDir) {
  const n = Math.max(1, Math.min(30, count));
  const state = await prepareMedia(backend);
  await backend.evalCode(`(() => { const v = document.querySelector('video'); if (v) v.pause(); return true; })()`).catch(() => {});
  if (!state || !(state.duration > 0) || state.readyState < 2) {
    return { error: "视频未缓冲就绪，未能截帧", state: state || undefined };
  }
  fs.mkdirSync(outDir, { recursive: true });
  const actual = Math.min(n, Math.floor(state.duration) || n);
  const frames = [];
  for (let t = 1; t <= actual; t++) {
    await backend.evalCode(`(async () => {
      const v = document.querySelector('video');
      if (!v) return false;
      await new Promise(resolve => {
        v.addEventListener('seeked', () => resolve(true), { once: true });
        v.currentTime = ${JSON.stringify(t)};
      });
      return true;
    })()`, 8000);
    await sleep(150);
    const file = path.join(outDir, `frame_${String(t).padStart(2, "0")}s.png`);
    await backend.takeScreenshot(file);
    frames.push({ time: t, file });
  }
  return { dir: outDir, count: frames.length, frames };
}

async function recordVideo(backend, seconds) {
  const dur = Math.max(1, Math.min(120, Math.floor(seconds)));
  const state = await prepareMedia(backend);
  if (!state || !(state.duration > 0) || state.readyState < 2) {
    return { error: "视频未缓冲就绪，未能录屏", state: state || undefined };
  }
  const code = `(async () => {
    const video = document.querySelector('video');
    if (!video) return { error: '找不到 video 元素' };
    const stream = video.captureStream();
    let mimeType = 'video/webm;codecs=vp9';
    if (typeof MediaRecorder.isTypeSupported === 'function' && !MediaRecorder.isTypeSupported(mimeType)) {
      mimeType = MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : '';
    }
    const mr = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks = [];
    return await new Promise((resolve) => {
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      mr.onstop = () => {
        const blob = new Blob(chunks, { type: mr.mimeType || 'video/webm' });
        const reader = new FileReader();
        reader.onloadend = () => resolve({ dataUrl: String(reader.result || ''), size: blob.size, mimeType: blob.type });
        reader.readAsDataURL(blob);
      };
      mr.start();
      video.currentTime = 0;
      video.play().catch(() => {});
      setTimeout(() => { video.pause(); mr.stop(); }, ${dur * 1000});
    });
  })()`;
  const r = backend instanceof WebBridgeBackend
    ? await backend.evalCode(code, (dur + 45) * 1000)
    : await backend.page.evaluate(code);
  if (!r || r.error || !r.dataUrl) return r || { error: "录制无返回" };
  const marker = r.dataUrl.indexOf(";base64,");
  const base64 = marker >= 0 ? r.dataUrl.slice(marker + 8) : "";
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const file = path.resolve(process.cwd(), `clip_${dur}s_${stamp}.webm`);
  fs.writeFileSync(file, Buffer.from(base64, "base64"));
  return { file, sizeBytes: r.size, durationSec: dur, mimeType: r.mimeType };
}

function looksLoginWall(probe, result) {
  if (result && result.title && !result.error) return false;
  const href = probe?.href || "";
  const head = probe?.head || "";
  const urlHit = /passport|\/login(\/|\?|$)|captcha/i.test(href);
  const textHit = /扫码登录|安全验证|拖动滑块|登录后查看完整|验证后继续/.test(head);
  return urlHit || textHit;
}

async function extractOnce(backend, plan) {
  const src = getExtractorSource(plan.platform, plan.variant);
  return backend.evaluateWithRetry(src, plan.arg);
}

async function runParse(opts) {
  const initialUrl = await resolveShortUrl(opts.url);
  let plan = planForUrl(initialUrl);
  const backendKind = opts.backend;

  let backend;
  if (backendKind === "webbridge") {
    if (!(await WebBridgeBackend.available())) {
      throw new Error("WebBridge 不可用（127.0.0.1:10086 未连接扩展）");
    }
    backend = new WebBridgeBackend();
  } else if (backendKind === "playwright") {
    backend = new PlaywrightBackend({ headed: opts.headed, profile: opts.profile });
    await backend.init();
  } else {
    if (await WebBridgeBackend.available()) {
      backend = new WebBridgeBackend();
    } else {
      backend = new PlaywrightBackend({ headed: opts.headed, profile: opts.profile });
      await backend.init();
    }
  }

  let extras = {};
  let result;
  try {
    const nav = await backend.navigate(plan.navigateUrl);
    await sleep(plan.waitMs);
    let probe = await backend.pageProbe();
    const pageUrl = probe?.href || nav.url || plan.navigateUrl;
    const navFailed = !!nav.navigationError || pageUrl.startsWith("chrome-error://");

    if (navFailed) {
      result = {
        platform: plan.platform,
        url: pageUrl,
        error: "NAVIGATION_FAILED",
        message: nav.navigationError || "浏览器导航失败（chrome-error），请检查网络连通性或改用 WebBridge 后端",
        extractedAt: new Date().toISOString(),
      };
    } else {
      const pagePlan = planForUrl(pageUrl);
      if (pagePlan.platform !== plan.platform || pagePlan.variant !== plan.variant) {
        plan = pagePlan;
      }

      let extractorThrew = false;
      try {
        result = await extractOnce(backend, plan);
      } catch (e) {
        extractorThrew = true;
        result = { platform: plan.platform, url: pageUrl, error: "EXTRACTOR_THREW", message: String(e?.message || e).slice(0, 300) };
      }

      if (plan.platform === "bilibili" && plan.variant !== "article" && result?.error === "NO_STATE") {
        await sleep(1000);
        try { result = (await extractOnce(backend, plan)) || result; } catch { /* 保留上次结果 */ }
      }

      if (result?.error === "AUTO_PLAY_SWITCHED" && plan.arg) {
        await backend.navigate(`https://www.bilibili.com/video/${plan.arg}/`);
        await sleep(1000);
        try { result = (await extractOnce(backend, plan)) || result; } catch { /* 保留上次结果 */ }
      }

      probe = await backend.pageProbe();
      result = result || { platform: plan.platform, url: probe?.href || plan.navigateUrl, error: "EMPTY_RESULT" };
      if (!result.url) result.url = probe?.href || plan.navigateUrl;

      if (looksLoginWall(probe, result)) {
        result = {
          platform: plan.platform,
          url: result.url || probe.href,
          error: "LOGIN_WALL",
          message: "页面需要登录或安全验证。已在浏览器中保留该标签页，请完成登录/验证后重试。",
          extractedAt: new Date().toISOString(),
        };
        backend.keepTab = true;
      } else if (result.error === "WALL") {
        backend.keepTab = true;
      }

      // 只在提取器意外抛错时走通用兜底；守卫主动返回的错误码（如已删除/风控/未找到）
      // 代表页面语义状态，通用兜底会把 404 模板 meta 和导航栏当成正常结果误报成功。
      if (extractorThrew && result.error) {
        try {
          const genericSrc = getExtractorSource("generic");
          const g = await backend.evaluateWithRetry(genericSrc, undefined, 1);
          if (g && !g.error && g.title && (g.body || g.cover || g.description)) {
            result = { ...g, fallbackFrom: result.error };
          }
        } catch {
          // 兜底失败时保留原始 error 结果
        }
      }
    }

    if (!result.error && (opts.frames > 0 || opts.record > 0)) {
      if (opts.frames > 0) {
        const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
        const frameOut = await backend.captureFrames(opts.frames, path.resolve(process.cwd(), `frames_${stamp}`));
        if (frameOut?.error) extras.framesNote = frameOut.error;
        else extras.frames = frameOut.frames;
      }
      if (opts.record > 0) {
        const rec = await recordVideo(backend, opts.record);
        if (rec?.error) extras.recordNote = rec.error;
        else extras.recording = rec;
      }
    }
  } finally {
    await backend.close();
  }

  const compact = compactResult(result, { bodyChars: opts.bodyChars, full: opts.full });
  for (const [k, v] of Object.entries(extras)) compact[k] = v;
  compact.backend = backend.name;

  if (opts.out) {
    const outPath = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify({ ...result, extras }, null, 2), "utf8");
    compact.savedTo = outPath;
  }

  return { compact, result, extras };
}

function parseArgs(argv) {
  const opts = {
    backend: process.env.LINK_PARSER_BACKEND || "auto",
    bodyChars: 2000,
    format: "json",
    headed: false,
    full: false,
    frames: 0,
    record: 0,
    profile: "",
    out: "",
  };
  const takeValue = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`${flag} 缺少参数`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") { opts.help = true; continue; }
    if (a === "--backend") { opts.backend = takeValue(i++, a); continue; }
    if (a === "--out") { opts.out = takeValue(i++, a); continue; }
    if (a === "--body-chars") { opts.bodyChars = Number(takeValue(i++, a)); continue; }
    if (a === "--format") { opts.format = takeValue(i++, a); continue; }
    if (a === "--frames") { opts.frames = Number(takeValue(i++, a)); continue; }
    if (a === "--record") { opts.record = Number(takeValue(i++, a)); continue; }
    if (a === "--profile") { opts.profile = takeValue(i++, a); continue; }
    if (a === "--headed") { opts.headed = true; continue; }
    if (a === "--full") { opts.full = true; continue; }
    if (!a.startsWith("-") && !opts.url) { opts.url = a; continue; }
    throw new Error(`未知参数：${a}`);
  }
  if (!["auto", "webbridge", "playwright"].includes(opts.backend)) {
    throw new Error(`--backend 仅支持 auto|webbridge|playwright`);
  }
  return opts;
}

const USAGE = `用法：node scripts/parse.mjs <url> [选项]
  --backend auto|webbridge|playwright  默认 auto（优先已登录 WebBridge，兜底本地 Playwright）
  --body-chars N                       输出正文字数上限，默认 2000（0 为不截断）
  --format json|card                   输出格式，默认 json
  --out <file>                         将完整原始 JSON（含 bodyHtml/media）另存到本地文件
  --full                               stdout 输出未精简的完整 JSON
  --frames N                           显式截取视频前 N 秒帧图
  --record S                           显式录制视频 N 秒（保存 webm 到当前目录）
  --headed / --profile <dir>           本地 Playwright 有头模式 / 持久化浏览器目录
退出码：0 = 成功；2 = 登录墙/风控/提取失败（stdout 仍返回 JSON 原因）；1 = 运行环境故障`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.url) {
    console.log(USAGE);
    process.exit(opts.help ? 0 : 1);
  }
  try {
    const { compact, result, extras } = await runParse(opts);
    console.log(opts.format === "card" ? renderCard(compact, extras) : JSON.stringify(compact));
    process.exit(result.error ? 2 : 0);
  } catch (e) {
    console.log(JSON.stringify({ error: "RUNNER_ERROR", message: String(e?.message || e) }));
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
