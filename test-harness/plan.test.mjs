import { planForUrl, isShortUrl, compactResult, fitStdoutResult } from "../scripts/parse.mjs";
import { isPrivateIp, parseHttpUrl, validatePublicUrl } from "../scripts/url-policy.mjs";

let failures = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) console.log(`PASS ${name}`);
  else { failures++; console.log(`FAIL ${name} :: got=${g} want=${w}`); }
}

eq("短链识别 b23.tv", isShortUrl("https://b23.tv/abc"), true);
eq("普通链接非短链", isShortUrl("https://www.bilibili.com/video/BV1xx411c7mD"), false);

eq("B站带跟踪参数 URL 清洗并提取 bvid",
  planForUrl("https://www.bilibili.com/video/BV1Kdgb69Eym/?share_source=copy_web&vd_source=x"),
  { platform: "bilibili", variant: "video", arg: "BV1Kdgb69Eym", navigateUrl: "https://www.bilibili.com/video/BV1Kdgb69Eym/", waitMs: 1000 });

eq("B站专栏走 article 变体",
  planForUrl("https://www.bilibili.com/read/cv12345/").variant,
  "article");

eq("抖音 /video/ 链接去 query",
  planForUrl("https://www.douyin.com/video/7519882634554543379?previous_page=app_code_link").navigateUrl,
  "https://www.douyin.com/video/7519882634554543379/");

eq("西瓜走 xigua 变体", planForUrl("https://www.ixigua.com/7127948627590349344").variant, "xigua");
eq("头条走 article 变体", planForUrl("https://www.toutiao.com/article/7127948627590349344/").variant, "article");
eq("知乎问答走 answer", planForUrl("https://www.zhihu.com/question/1/answer/2").variant, "answer");
eq("知乎专栏走 article", planForUrl("https://zhuanlan.zhihu.com/p/123456").variant, "article");
eq("知乎想法走 pin", planForUrl("https://www.zhihu.com/pin/123456").variant, "pin");
eq("未知域名走 generic", planForUrl("https://example.com/post/1").platform, "generic");

const longBody = "甲".repeat(5000);
const compacted = compactResult({
  title: "标题",
  author: { name: "作者" },
  body: longBody,
  bodyHtml: "<div>html</div>",
  media: [{ url: "https://signed.example/very-long" }],
  images: ["a.jpg"],
}, { bodyChars: 2000 });
eq("精简输出剔除 bodyHtml/media/images", !!compacted.bodyHtml || !!compacted.media || !!compacted.images, false);
eq("精简输出截断正文", compacted.body.includes("原正文共 5000 字"), true);
eq("精简输出保留作者", compacted.author?.name, "作者");

for (const [name, url] of [["file 协议", "file:///etc/passwd"], ["data 协议", "data:text/html,test"], ["URL 凭据", "https://user:pass@example.com/"]]) {
  let code = "";
  try { parseHttpUrl(url); } catch (e) { code = e.code; }
  eq(`URL 策略拒绝${name}`, code, "UNSAFE_URL");
}
eq("识别 IPv4 内网", isPrivateIp("192.168.1.1"), true);
eq("识别 IPv4 链路本地", isPrivateIp("169.254.169.254"), true);
eq("识别 IPv6 环回", isPrivateIp("::1"), true);
eq("识别 IPv6 映射内网", isPrivateIp("::ffff:127.0.0.1"), true);
eq("公网 IPv4 不误判", isPrivateIp("8.8.8.8"), false);
eq("公网 IPv6 不误判", isPrivateIp("2001:4860:4860::8888"), false);
let privateCode = "";
try { await validatePublicUrl("http://127.0.0.1/admin"); } catch (e) { privateCode = e.code; }
eq("异步 URL 校验拒绝环回", privateCode, "UNSAFE_URL");
const limited = fitStdoutResult({ title: "标题", description: "乙".repeat(20000), body: "甲".repeat(20000) });
eq("stdout JSON 不超过总字节上限", Buffer.byteLength(JSON.stringify(limited)) <= 32 * 1024, true);
eq("stdout 截断有显式标记", limited.outputTruncated, true);
eq("description 默认单独截断", compactResult({ description: "乙".repeat(2000) }).description.length < 1100, true);

console.log(failures ? `\n${failures} plan assertion(s) FAILED` : "\nAll plan assertions passed");
process.exit(failures ? 1 : 0);
