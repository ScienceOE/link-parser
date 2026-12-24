import dns from "node:dns/promises";
import net from "node:net";

export class ParseError extends Error {
  constructor(code, message, exitCode = 2) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}

function ipv4Number(ip) {
  return ip.split(".").reduce((value, part) => (value << 8) | Number(part), 0) >>> 0;
}

function isPrivateIpv4(ip) {
  const value = ipv4Number(ip);
  const ranges = [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
    ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16],
    ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
    ["224.0.0.0", 4], ["240.0.0.0", 4],
  ];
  return ranges.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4Number(base) & mask);
  });
}

function ipv6Number(ip) {
  const address = ip.split("%")[0];
  const sides = address.split("::");
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(":") : [];
  const right = sides[1] ? sides[1].split(":") : [];
  const tailParts = right.length ? right : left;
  let ipv4Tail;
  if (tailParts.at(-1) && net.isIP(tailParts.at(-1)) === 4) {
    const n = ipv4Number(tailParts.pop());
    ipv4Tail = [(n >>> 16).toString(16), (n & 0xffff).toString(16)];
  }
  const missing = 8 - left.length - right.length - (ipv4Tail ? 2 : 0);
  if ((sides.length === 1 && missing !== 0) || missing < 0) return null;
  const expanded = sides.length === 2
    ? [...left, ...Array(missing).fill("0"), ...right]
    : [...left];
  if (ipv4Tail) expanded.push(...ipv4Tail);
  if (expanded.length !== 8 || expanded.some(part => !/^[\da-f]{1,4}$/i.test(part))) return null;
  return expanded.reduce((value, part) => (value << 16n) | BigInt(`0x${part || "0"}`), 0n);
}

export function isPrivateIp(ip) {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version !== 6) return false;
  const value = ipv6Number(ip);
  if (value === null) return true;
  if (value === 0n || value === 1n) return true;
  if (value <= 0xffffffffn || (value >> 32n) === 0xffffn) {
    const n = Number(value & 0xffffffffn);
    const ipv4 = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
    return isPrivateIpv4(ipv4);
  }
  const mask = (bits) => ((1n << 128n) - 1n) ^ ((1n << (128n - BigInt(bits))) - 1n);
  return (value & mask(7)) === ipv6Number("fc00::")
    || (value & mask(10)) === ipv6Number("fe80::")
    || (value & mask(8)) === ipv6Number("ff00::")
    || (value & mask(32)) === ipv6Number("2001:db8::");
}

export function parseHttpUrl(urlString) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    throw new ParseError("INVALID_URL", "URL 格式无效。");
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new ParseError("UNSAFE_URL", "仅允许 http:// 和 https:// URL。");
  }
  if (url.username || url.password) {
    throw new ParseError("UNSAFE_URL", "URL 不得包含用户名或密码。");
  }
  return url;
}

export async function validatePublicUrl(urlString, { allowPrivate = process.env.LINK_PARSER_ALLOW_PRIVATE === "1" } = {}) {
  const url = parseHttpUrl(urlString);
  if (allowPrivate) return url;
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new ParseError("UNSAFE_URL", "默认禁止访问环回地址。");
  }
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new ParseError("UNSAFE_URL", "默认禁止访问内网、环回及保留地址。");
    return url;
  }
  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch (e) {
    throw new ParseError("NAVIGATION_FAILED", `域名解析失败：${hostname}（${e.code || "DNS error"}）`);
  }
  if (addresses.some(({ address }) => isPrivateIp(address))) {
    throw new ParseError("UNSAFE_URL", `目标域名解析到内网、环回或保留地址：${hostname}`);
  }
  return url;
}
