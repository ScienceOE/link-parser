import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT_DIR, "scripts", "parse.mjs");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "link-parser-cli-"));
const sockets = new Set();
const requests = [];
let failures = 0;

function check(name, condition, detail = "") {
  if (condition) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name} :: ${detail}`);
  }
}

function runCli(args, { env = {}, timeout = 25000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENTRY, ...args], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        LINK_PARSER_BACKEND: "playwright",
        LINK_PARSER_ALLOW_PRIVATE: "1",
        LINK_PARSER_TIMEOUT_MS: "",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => {
      clearTimeout(timer);
      resolve({ code, stdout: stdout.trim(), stderr });
    });
  });
}

function resultOf(run) {
  try {
    return JSON.parse(run.stdout);
  } catch {
    return { error: "INVALID_TEST_OUTPUT", message: run.stdout || run.stderr };
  }
}

function profileProcesses(profile) {
  const normalizedProfile = profile.replace(/\\/g, "/").toLowerCase();
  try {
    if (process.platform === "win32") {
      const output = execFileSync("powershell.exe", [
        "-NoProfile", "-Command",
        "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
      ], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
      const parsed = output.trim() ? JSON.parse(output) : [];
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      return rows.filter(row => (row.CommandLine || "").replace(/\\/g, "/").toLowerCase().includes(normalizedProfile));
    }
    const output = execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" });
    return output.split("\n").filter(line => line.replace(/\\/g, "/").toLowerCase().includes(normalizedProfile));
  } catch {
    return [];
  }
}

function stopProfileProcesses(profile) {
  for (const row of profileProcesses(profile)) {
    const pid = typeof row === "string" ? Number(row.trim().split(/\s+/, 1)[0]) : row.ProcessId;
    if (!pid) continue;
    try {
      if (process.platform === "win32") execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
      else process.kill(pid, "SIGTERM");
    } catch {}
  }
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  requests.push(pathname);
  if (pathname === "/ok") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<title>云端测试</title><article><p>第一段正文。</p><p>第二段正文。</p></article>");
  } else if (pathname === "/resources") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<title>资源测试</title><article>正文</article>
      <img src="/image.png"><video src="/movie.mp4"></video>
      <link rel="preload" href="/font.woff2" as="font" type="font/woff2" crossorigin>
      <script src="/app.js"></script>`);
  } else if (pathname === "/app.js") {
    res.setHeader("Content-Type", "application/javascript");
    res.end("fetch('/api.json').catch(() => {})");
  } else if (pathname === "/api.json") {
    res.setHeader("Content-Type", "application/json");
    res.end('{"ok":true}');
  } else if (["/image.png", "/movie.mp4", "/font.woff2"].includes(pathname)) {
    res.end("unexpected");
  } else if (pathname === "/auth") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<title>登录态测试</title><article>cookie=${req.headers.cookie || ""}; local=<span id="local"></span><script>document.querySelector('#local').textContent=localStorage.getItem('token')</script></article>`);
  } else if (pathname === "/wall") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<html><head></head><body>扫码登录后查看完整内容</body></html>");
  } else if (pathname === "/media") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<title>媒体测试</title><article>正文仍应保留</article><video></video>");
  } else if (pathname === "/large") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<title>输出测试</title><meta name="description" content="${"乙".repeat(20000)}"><article>${"甲".repeat(100000)}</article>`);
  } else if (pathname === "/slow") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.write("<html><head>");
  } else {
    res.statusCode = 404;
    res.end("not found");
  }
});
server.on("connection", socket => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});

try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const invalid = await runCli(["file:///etc/passwd"], { env: { LINK_PARSER_ALLOW_PRIVATE: "0" } });
  check("file 协议退出 2", invalid.code === 2 && resultOf(invalid).error === "UNSAFE_URL", invalid.stdout);
  const loopback = await runCli([`${base}/ok`], { env: { LINK_PARSER_ALLOW_PRIVATE: "0" } });
  check("默认拒绝环回地址", loopback.code === 2 && resultOf(loopback).error === "UNSAFE_URL", loopback.stdout);
  const badNumber = await runCli([`${base}/ok`, "--body-chars", "abc"]);
  check("非法数字参数结构化报错", badNumber.code === 2 && resultOf(badNumber).error === "INVALID_ARGUMENTS", badNumber.stdout);
  const badFormat = await runCli([`${base}/ok`, "--format", "yaml"]);
  check("非法格式参数结构化报错", badFormat.code === 2 && resultOf(badFormat).error === "INVALID_ARGUMENTS", badFormat.stdout);

  const ok = await runCli([`${base}/ok`]);
  const okResult = resultOf(ok);
  check("真实 CLI 解析成功", ok.code === 0 && okResult.title === "云端测试" && okResult.backend === "playwright", ok.stdout || ok.stderr);
  check("成功结果保留正文", okResult.body?.includes("第二段正文"), ok.stdout);

  requests.length = 0;
  const resources = await runCli([`${base}/resources`]);
  check("资源拦截页面解析成功", resources.code === 0, resources.stdout || resources.stderr);
  check("普通解析不下载图片/媒体/字体", !requests.some(p => ["/image.png", "/movie.mp4", "/font.woff2"].includes(p)), requests.join(","));
  check("普通解析保留脚本和 XHR", requests.includes("/app.js") && requests.includes("/api.json"), requests.join(","));

  const statePath = path.join(tempDir, "storage-state.json");
  fs.writeFileSync(statePath, JSON.stringify({
    cookies: [{ name: "session", value: "ok", domain: "127.0.0.1", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }],
    origins: [{ origin: base, localStorage: [{ name: "token", value: "local-ok" }] }],
  }));
  const auth = await runCli([`${base}/auth`, "--storage-state", statePath]);
  const authResult = resultOf(auth);
  check("storageState 加载 Cookie/localStorage", auth.code === 0 && authResult.body?.includes("session=ok") && authResult.body?.includes("local-ok"), auth.stdout || auth.stderr);

  const profile = path.join(tempDir, "wall-profile");
  const wall = await runCli([`${base}/wall`, "--profile", profile]);
  const wallResult = resultOf(wall);
  check("无头登录墙返回正确文案和退出码", wall.code === 2 && wallResult.error === "LOGIN_WALL" && wallResult.message.includes("storage-state"), wall.stdout || wall.stderr);
  await new Promise(resolve => setTimeout(resolve, 500));
  check("登录墙后 Chromium 进程已回收", profileProcesses(profile).length === 0, JSON.stringify(profileProcesses(profile)));
  stopProfileProcesses(profile);

  const artifacts = path.join(tempDir, "artifacts");
  const media = await runCli([`${base}/media`, "--frames", "1", "--output-dir", artifacts]);
  const mediaResult = resultOf(media);
  check("媒体失败退出 2 且保留正文", media.code === 2 && mediaResult.error === "MEDIA_CAPTURE_FAILED" && mediaResult.partial === true && mediaResult.title === "媒体测试" && mediaResult.body?.includes("正文仍应保留"), media.stdout || media.stderr);

  const large = await runCli([`${base}/large`, "--full"]);
  const largeResult = resultOf(large);
  check("stdout 总大小限制", large.code === 0 && Buffer.byteLength(large.stdout) <= 32 * 1024 && largeResult.outputTruncated === true, `${large.code} bytes=${Buffer.byteLength(large.stdout)} ${large.stdout.slice(0, 200)}`);

  const startedAt = Date.now();
  const timeoutProfile = path.join(tempDir, "timeout-profile");
  const timeout = await runCli([`${base}/slow`, "--profile", timeoutProfile], { env: { LINK_PARSER_TIMEOUT_MS: "1000" } });
  check("总超时返回 TIMEOUT", timeout.code === 2 && resultOf(timeout).error === "TIMEOUT" && Date.now() - startedAt < 15000, `${Date.now() - startedAt}ms ${timeout.stdout || timeout.stderr}`);
  await new Promise(resolve => setTimeout(resolve, 500));
  check("总超时后 Chromium 进程已回收", profileProcesses(timeoutProfile).length === 0, JSON.stringify(profileProcesses(timeoutProfile)));
  stopProfileProcesses(timeoutProfile);
} finally {
  for (const socket of sockets) socket.destroy();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}

console.log(failures ? `\n${failures} CLI assertion(s) FAILED` : "\nAll CLI assertions passed");
process.exit(failures ? 1 : 0);
