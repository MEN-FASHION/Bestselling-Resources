/* 20261223C · 多周导出：选了多周（如 49 / 50 / 51 周）时
 *   「并列（同页面）」保持原样，多列并排导出；
 *   「每周单独」每一周各导一份：网页单文件 → 3 个 html；分包 → 一个 zip 里每周一个文件夹；
 *   海报 → 每周单独的海报。
 * 只在「纵向 · 时间对比」（列 = 周次 / 节点）出现，国家对比 / 类目对比不出现。
 */
import fs from "fs";
import vm from "vm";

const SRC = fs.readFileSync("js/view-export.js", "utf8");
const PAGE_RAK = fs.readFileSync("rank.html", "utf8");
const PAGE_EVT = fs.readFileSync("event.html", "utf8");
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };

/* ---------------- 极简 DOM（支持后代 / 子选择器） ---------------- */
const VOID = { IMG: 1, INPUT: 1, BR: 1, HR: 1, META: 1, LINK: 1 };
function matchCompound(el, sel) {
  let s = String(sel || "").trim();
  if (!s || !el) return false;
  let tag = null, id = null;
  const attrs = [], cls = [];
  s = s.replace(/\[([^\]]+)\]/g, (m, g) => { attrs.push(g.trim()); return ""; });
  s = s.replace(/#([\w-]+)/g, (m, g) => { id = g; return ""; });
  s = s.replace(/\.([\w-]+)/g, (m, g) => { cls.push(g); return ""; });
  const t = s.trim();
  if (t) tag = t.toUpperCase();
  if (tag && el.tagName !== tag) return false;
  if (id && el._attrs.id !== id) return false;
  for (const c of cls) if (!el._cls.has(c)) return false;
  for (const a of attrs) if (!(a in el._attrs)) return false;
  return true;
}
function matches(el, selector) {
  const tokens = String(selector).trim().replace(/\s*>\s*/g, " > ").split(/\s+/);
  const parts = [];
  let direct = false;
  for (const t of tokens) {
    if (t === ">") { direct = true; continue; }
    parts.push({ sel: t, direct }); direct = false;
  }
  if (!parts.length) return false;
  let idx = parts.length - 1;
  if (!matchCompound(el, parts[idx].sel)) return false;
  let cur = el;
  idx--;
  while (idx >= 0) {
    if (parts[idx + 1].direct) {
      cur = cur.parentElement;
      if (!cur || !matchCompound(cur, parts[idx].sel)) return false;
    } else {
      let p = cur.parentElement;
      while (p && !matchCompound(p, parts[idx].sel)) p = p.parentElement;
      if (!p) return false;
      cur = p;
    }
    idx--;
  }
  return true;
}
function descendants(root) {
  const out = [];
  const walk = (n) => { n.children.forEach((c) => { out.push(c); walk(c); }); };
  walk(root);
  return out;
}
function qsa(root, selector) {
  const sels = String(selector).split(",").map((s) => s.trim()).filter(Boolean);
  return descendants(root).filter((el) => sels.some((s) => matches(el, s)));
}

function mkEl(tag, attrs, cls) {
  const e = {
    tagName: String(tag || "div").toUpperCase(),
    _attrs: Object.assign({}, attrs || {}),
    _cls: new Set(String(cls || "").split(/\s+/).filter(Boolean)),
    children: [], parentElement: null, parentNode: null,
    style: { _p: {}, display: "", setProperty(k, v) { this._p[k] = String(v); }, getPropertyValue(k) { return this._p[k] || ""; } },
    textContent: "", _h: "", value: "",
  };
  Object.defineProperty(e, "id", {
    get: () => e._attrs.id || "",
    set: (v) => { e._attrs.id = String(v); },
  });
  Object.defineProperty(e, "className", {
    get: () => Array.from(e._cls).join(" "),
    set: (v) => { e._cls = new Set(String(v).split(/\s+/).filter(Boolean)); },
  });
  Object.defineProperty(e, "innerHTML", { get: () => e._h, set: (v) => { e._h = String(v); } });
  e.classList = {
    add: (c) => e._cls.add(c), remove: (c) => e._cls.delete(c), contains: (c) => e._cls.has(c),
    toggle: (c, on) => { if (on) e._cls.add(c); else e._cls.delete(c); },
  };
  e.setAttribute = (k, v) => { e._attrs[k] = String(v); };
  e.getAttribute = (k) => (k in e._attrs ? e._attrs[k] : null);
  e.removeAttribute = (k) => { delete e._attrs[k]; };
  e.hasAttribute = (k) => k in e._attrs;
  e.appendChild = (c) => { e.children.push(c); c.parentElement = e; c.parentNode = e; return c; };
  e.remove = () => {
    if (e.parentElement) {
      e.parentElement.children = e.parentElement.children.filter((x) => x !== e);
      e.parentElement = null; e.parentNode = null;
    }
  };
  e.getBoundingClientRect = () => ({ width: 1180, height: 600 });
  e.addEventListener = () => {};
  e.queryText = () => e.textContent;
  e.cloneNode = (deep) => {
    const c = mkEl(e.tagName, Object.assign({}, e._attrs), Array.from(e._cls).join(" "));
    c.textContent = e.textContent;
    c._h = e._h;
    c.style.display = e.style.display;
    if (deep) e.children.forEach((ch) => c.appendChild(ch.cloneNode(true)));
    return c;
  };
  Object.defineProperty(e, "outerHTML", {
    get() {
      const tag = e.tagName.toLowerCase();
      const cls = Array.from(e._cls).join(" ");
      const bag = Object.assign({}, e._attrs);
      if (cls) bag.class = cls;
      const attrs = Object.keys(bag).map((k) => " " + k + '="' + String(bag[k]).replace(/"/g, "&quot;") + '"').join("");
      if (VOID[e.tagName]) return "<" + tag + attrs + ">";
      const inner = e._h || (e.textContent || "") + e.children.map((c) => c.outerHTML).join("");
      return "<" + tag + attrs + ">" + inner + "</" + tag + ">";
    },
  });
  e.querySelector = (s) => qsa(e, s)[0] || null;
  e.querySelectorAll = (s) => qsa(e, s);
  e.closest = () => null;
  return e;
}

/* ---------------- 造一个「趋势上升榜 · 49/50/51 周」页面 ---------------- */
const WEEKS = ["W49", "W50", "W51"];
function mkPage(opts) {
  opts = opts || {};
  const weeks = opts.weeks || WEEKS;
  const body = mkEl("body", {}, "front");
  const doc = {
    readyState: "complete", body, title: "趋势上升榜 · TREND BANK",
    createElement: (t) => mkEl(t),
    querySelector: (s) => qsa(body, s)[0] || null,
    querySelectorAll: (s) => qsa(body, s),
    getElementById: (id) => qsa(body, "#" + id)[0] || null,
  };
  const toast = mkEl("div", { id: "toast" }, "toast"); body.appendChild(toast);
  const root = mkEl("div", { id: "rk-body" }, "rk-body"); body.appendChild(root);

  /* 多列横比的内容（逐列画像 / 对比报告 / 注意事项）：单独导出某一周时应该去掉 */
  const rep = mkEl("section", {}, "rk-rep-sec rk-rep-cols");
  const vit = mkEl("div", {}, "rk-vitals"); rep.appendChild(vit); root.appendChild(rep);
  const dn = mkEl("div", {}, "rk-dropnote"); dn.textContent = "已自动隐藏 1 个无数据的周列"; root.appendChild(dn);

  const pools = mkEl("div", { id: "rk-pools" }, "rk-pools");
  root.appendChild(pools);
  weeks.forEach((w) => {
    const emptyOne = opts.emptyWeeks && opts.emptyWeeks.indexOf(w) >= 0;
    const sec = mkEl("section", { "data-pk": w }, "rk-pool");
    const head = mkEl("div", {}, "rk-pool-head");
    const nm = mkEl("div", {}, "rk-pool-name");
    const sp = mkEl("span"); sp.textContent = w;
    const n = mkEl("span", {}, "rk-n"); n.textContent = "2 张";
    nm.appendChild(sp); nm.appendChild(n); head.appendChild(nm); sec.appendChild(head);
    if (emptyOne) { n.textContent = "0 张"; pools.appendChild(sec); return; }
    const grid = mkEl("div", {}, "rk-pool-grid sz-m");
    grid.style.setProperty("--rk-r", "4");
    grid.setAttribute("style", "--rk-r:4");
    for (let i = 1; i <= 2; i++) {
      const url = "https://img.example.com/" + w.toLowerCase() + "-" + i + ".jpg";
      const fig = mkEl("figure", { "data-url": url, "data-period": w, "data-site": "美国", "data-cat": "卫衣" }, "rk-card");
      const im = mkEl("img"); im.setAttribute("src", url); im.setAttribute("alt", w);
      fig.appendChild(im); grid.appendChild(fig);
    }
    sec.appendChild(grid);
    pools.appendChild(sec);
  });
  return { doc, body, root, toast };
}

function mkCtx2d() {
  return {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 1, textAlign: "left",
    measureText: (t) => ({ width: String(t || "").length * 8 }),
    fillRect: () => {}, fillText: () => {}, drawImage: () => {}, strokeRect: () => {},
    beginPath: () => {}, moveTo: () => {}, lineTo: () => {}, closePath: () => {},
    quadraticCurveTo: () => {}, fill: () => {}, stroke: () => {}, save: () => {},
    restore: () => {}, scale: () => {}, clip: () => {}, rect: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }),
  };
}

/* 可解析的 Blob（把 parts 拼成 Buffer，zip 也能真校验） */
class FakeBlob {
  constructor(parts, o) {
    this.parts = parts || [];
    this.type = (o || {}).type || "";
    const bufs = [];
    for (const p of this.parts) {
      if (p instanceof FakeBlob) bufs.push(p._buf);
      else if (p && p.buffer && typeof p.byteLength === "number" && !(p instanceof FakeBlob)) bufs.push(Buffer.from(p.buffer, p.byteOffset || 0, p.byteLength));
      else bufs.push(Buffer.from(String(p), "utf8"));
    }
    this._buf = Buffer.concat(bufs);
    this.size = this._buf.length;
  }
}

function boot(opts) {
  opts = opts || {};
  const page = mkPage(opts);
  const downloads = [], blobs = [];
  const store = Object.assign({}, opts.storage || {});
  const sandbox = {
    console, setTimeout, clearTimeout, Promise, Date, JSON, Math, String, Number, Object, Array,
    RegExp, Error, isNaN, encodeURIComponent, decodeURIComponent, parseInt, parseFloat,
    TextEncoder, URLSearchParams, atob,
    document: page.doc,
    location: { search: opts.search != null ? opts.search : "?mode=v", pathname: "/rank.html" },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
    },
    fetch: (url) => {
      if (String(url).indexOf("style.css") >= 0) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve("/*CSS*/") });
      }
      return Promise.resolve({ ok: true, blob: () => Promise.resolve(new FakeBlob([new Uint8Array([1, 2, 3])])) });
    },
    URL: {
      createObjectURL: (b) => { blobs.push(b); return "blob:" + blobs.length; },
      revokeObjectURL: () => {},
    },
    Blob: FakeBlob,
    Image: function () {
      const im = { width: 800, height: 1066, naturalWidth: 800, naturalHeight: 1066, onload: null, onerror: null };
      let src = "";
      Object.defineProperty(im, "src", {
        get: () => src,
        set: (v) => { src = v; setTimeout(() => { if (im.onload) im.onload(); }, 0); },
      });
      return im;
    },
    SB: { myExportZones: () => Promise.resolve(["*"]) },
  };
  sandbox.window = sandbox;

  const realCreate = page.doc.createElement;
  page.doc.createElement = (t) => {
    const el = realCreate(t);
    if (String(t).toLowerCase() === "a") {
      el.click = function () { downloads.push({ name: el.download, href: el.href }); };
    }
    if (String(t).toLowerCase() === "canvas") {
      el.getContext = () => mkCtx2d();
      el.toDataURL = () => "data:image/jpeg;base64,FAKEIMG";
      el.toBlob = (cb) => cb(new FakeBlob([new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9])]));
    }
    return el;
  };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC, ctx);
  return { VX: sandbox.VX, page, downloads, blobs, sandbox, store };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 真实字节级 ZIP 解析（校验 store / 中央目录 / EOCD） ---------------- */
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function readZip(buf) {
  let i = -1;
  for (let j = buf.length - 22; j >= 0; j--) if (buf.readUInt32LE(j) === 0x06054b50) { i = j; break; }
  if (i < 0) throw new Error("no eocd");
  const n = buf.readUInt16LE(i + 10), cdSize = buf.readUInt32LE(i + 12), cdOff = buf.readUInt32LE(i + 16);
  if (buf.readUInt16LE(i + 8) !== n) throw new Error("eocd counts differ");
  let p = cdOff; const entries = [];
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad central header at " + p);
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    if (buf.readUInt32LE(off) !== 0x04034b50) throw new Error("bad local header for " + name);
    const lowname = buf.subarray(off + 30, off + 30 + buf.readUInt16LE(off + 26)).toString("utf8");
    if (lowname !== name) throw new Error("local/central name mismatch: " + name);
    const dataOff = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.subarray(dataOff, dataOff + csize);
    entries.push({ name, flags, method, crc, csize, usize, data });
    p += 46 + nlen + elen + clen;
  }
  return { eocdOffset: i, cdOff, cdSize, count: n, entries, cdOk: cdOff + cdSize === i };
}

/* ================= 用例 ================= */
console.log("一、导出坞：多周导出下拉（并列 / 每周单独）");
{
  ok(/vx-opt-split/.test(SRC), "导出坞有「多周导出」下拉（#vx-opt-split）");
  ok(/\[\["all", "并列（同页面）"\], \["per", "每周单独"\]\]/.test(SRC), "两个选项：并列（同页面）/ 每周单独");
  ok(/var SPLIT_KEY = "vx_split_mode"/.test(SRC), "选择记在 localStorage（vx_split_mode）");
  ok(/state\.splitPer = readSplitOpt\(\)/.test(SRC), "进页面时回填上次的选择");
  ok(/function periodColumnNames/.test(SRC) && /urlMode\(\) !== "v"/.test(SRC),
    "只认「纵向 · 时间对比」（mode=v）—— 国家/类目对比不会把国家列当周次拆");
  ok(/state\.zone === "rank" \|\| state\.zone === "rhythm" \|\| state\.zone === "event"/.test(SRC),
    "只对趋势上升榜 / 上新节奏 / 营销节点榜开放");
  ok(/rank\.html[\s\S]*view-export\.js\?v=20261223C/.test(PAGE_RAK) && /view-export\.js\?v=20261223C/.test(PAGE_EVT),
    "榜单页与节点页的资源版本戳都是 20261223C");
}

console.log("二、选了 3 周：出现选项；只有 1 周或不是时间对比时隐藏");
{
  const env = boot();
  await env.VX.boot("rank");
  await sleep(10);
  ok(Array.isArray(env.VX._periodColumns()) && env.VX._periodColumns().join(",") === "W49,W50,W51",
    "能读出 3 个周列（W49,W50,W51）");
  const wrap = env.page.doc.querySelector("#vx-opt-split-wrap");
  ok(!!wrap, "导出坞里有下拉容器");
  ok(wrap && wrap.style.display !== "none", "选了 3 周 → 选项显示出来");
  ok(env.VX._state().splitPer === false, "默认是「并列」（与以前行为一致）");

  const envH = boot({ search: "?mode=h" });
  await envH.VX.boot("rank");
  await sleep(10);
  ok(envH.VX._periodColumns().length === 0, "国家对比（mode=h）不识别周列");
  const wrapH = envH.page.doc.querySelector("#vx-opt-split-wrap");
  ok(wrapH && wrapH.style.display === "none", "国家对比 → 选项隐藏");

  const env1 = boot({ weeks: ["W49"] });
  await env1.VX.boot("rank");
  await sleep(10);
  ok(env1.VX._periodColumns().length === 1, "只选了 1 周：只有 1 列");
  ok(env1.page.doc.querySelector("#vx-opt-split-wrap").style.display === "none", "只选 1 周 → 选项隐藏");

  const envZ = boot({ weeks: ["W49", "W50", "W51", "W52"], emptyWeeks: ["W52"] });
  await envZ.VX.boot("rank");
  await sleep(10);
  ok(envZ.VX._periodColumns().join(",") === "W49,W50,W51", "0 张的空周（W52）不算有效周列");
  ok(envZ.VX._splitNames().length === 0 || envZ.VX._splitNames().join(",") !== "W49,W50,W51,W52", "空周不进拆分名单");
  envZ.VX._state().splitPer = true;
  await envZ.VX.runHtml();
  await sleep(20);
  const zNames = envZ.downloads.map((d) => d.name);
  ok(zNames.length === 3 && zNames.every((n) => n.indexOf("W52") < 0), "「每周单独」不会为 0 张的周多出一份文件（" + zNames.join(" | ") + "）");
  ok(zNames.every((n) => n.indexOf("W49") >= 0 || n.indexOf("W50") >= 0 || n.indexOf("W51") >= 0), "只导出有内容的 3 周");

  const envC = boot();
  await envC.VX.boot("compare");
  await sleep(10);
  ok(envC.VX._periodColumns().length === 0, "非周次类专区（渠道对比）不出现该选项");
}

console.log("三、拆分克隆：只留这一周 + 去掉多列横比块 + 每行张数按列数放大");
{
  const env = boot();
  await env.VX.boot("rank");
  await sleep(10);
  const snap = env.VX._snapshot();
  const clone = env.VX._splitClone(snap.clone, "W50", 3);
  const html = clone.outerHTML;
  ok(/W50/.test(html), "保留 W50 这一列");
  ok(!/W49/.test(html) && !/W51/.test(html), "W49 / W51 两列已删掉");
  ok(!/rk-vitals/.test(html) && !/rk-rep-sec/.test(html), "逐列画像 / 对比报告（多列横比）不带进单周");
  ok(!/rk-dropnote/.test(html), "「已自动隐藏 N 列」这类多列说明不带进单周");
  ok(/--rk-r:12/.test(html), "单列铺满后每行张数 = 4 × 3 = 12（图片大小与页面一致）");
  ok(/w50-1\.jpg/.test(html) && !/w49-1\.jpg/.test(html), "只包含 W50 的图");
}

console.log("四、单页网页 · 每周单独（内嵌单文件）→ 3 个 html");
{
  const env = boot();
  await env.VX.boot("rank");
  await sleep(10);
  env.VX._state().splitPer = true;
  await env.VX.runHtml();
  await sleep(20);
  ok(env.downloads.length === 3, "导出了 3 个文件（实际 " + env.downloads.length + "）");
  const names = env.downloads.map((d) => d.name);
  ok(names.every((n) => /\.html$/.test(n)), "都是 .html");
  ok(names[0].indexOf("W49") >= 0 && names[1].indexOf("W50") >= 0 && names[2].indexOf("W51") >= 0,
    "文件名带各自周次（" + names.join(" | ") + "）");
  const texts = env.downloads.map((d) => {
    const idx = parseInt(String(d.href).replace("blob:", ""), 10) - 1;
    return env.blobs[idx] && env.blobs[idx]._buf ? env.blobs[idx]._buf.toString("utf8") : "";
  });
  ok(texts.every((t) => t.length > 100 && /<!DOCTYPE html>/.test(t)), "每个文件都是完整网页");
  ok(/w49-1\.jpg/.test(texts[0]) && !/w50-|w51-/.test(texts[0]), "第 1 个文件只有 W49 的图");
  ok(/w50-1\.jpg/.test(texts[1]) && !/w49-|w51-/.test(texts[1]), "第 2 个文件只有 W50 的图");
  ok(/w51-1\.jpg/.test(texts[2]) && !/w49-|w50-/.test(texts[2]), "第 3 个文件只有 W51 的图");
  ok(texts.every((t) => /按周单独导出/.test(t)), "每个文件的副标题写明「按周单独导出」");
  ok(texts.every((t) => !/rk-vitals|rk-rep-sec|rk-dropnote/.test(t)), "单周文件里不带多列对比块");
  ok(texts[0].indexOf("W49") >= 0 && texts[0].indexOf("W50") < 0, "W49 文件标题只写 W49");
}

console.log("五、单页网页 · 每周单独（分包 zip）→ 一个 zip 里每周一个文件夹");
{
  const env = boot({ storage: { vx_pack_mode: "zip" } });
  await env.VX.boot("rank");
  await sleep(10);
  env.VX._state().splitPer = true;
  await env.VX.runHtml();
  await sleep(20);
  ok(env.downloads.length === 1, "只下载一个文件（实际 " + env.downloads.length + "）");
  ok(/\.zip$/.test(env.downloads[0].name), "是 .zip 压缩包：" + env.downloads[0].name);
  const b = env.blobs[parseInt(String(env.downloads[0].href).replace("blob:", ""), 10) - 1];
  const buf = b && b._buf ? b._buf : Buffer.alloc(0);
  ok(buf.length > 22 && buf[0] === 0x50 && buf[1] === 0x4B, "是合法 zip（PK 头）");
  let z = null;
  try { z = readZip(buf); } catch (e) { console.log("    zip 解析失败：" + e.message); }
  ok(!!z, "EOCD / 中央目录 / 本地头都能正常解析");
  ok(z && z.cdOk, "中央目录偏移 + 大小正好接到 EOCD");
  ok(z && z.count === z.entries.length, "EOCD 记的条目数与实际一致");
  ok(z && z.entries.every((e) => e.method === 0), "全部条目都是 store（不压缩）");
  ok(z && z.entries.every((e) => (e.flags & 0x0800) !== 0), "文件名都带 UTF-8 标记（跨平台不乱码）");
  ok(z && z.entries.every((e) => e.csize === e.usize), "大小与内容长度一致（store）");
  ok(z && z.entries.every((e) => crc32(e.data) === e.crc), "每个条目 CRC32 都对得上");
  const names = z ? z.entries.map((e) => e.name) : [];
  const htmls = names.filter((n) => /\/index\.html$/.test(n));
  ok(htmls.length === 3, "zip 里有 3 个 index.html（每周一个，实际 " + htmls.length + "）");
  const folders = htmls.map((n) => n.replace(/\/index\.html$/, ""));
  ok(new Set(folders).size === 3, "三个文件夹互不相同：" + folders.join(" | "));
  ok(folders[0].indexOf("W49") >= 0 && folders[1].indexOf("W50") >= 0 && folders[2].indexOf("W51") >= 0,
    "文件夹名带各自周次");
  const roots = folders.map((f) => f.split("/")[0]);
  ok(new Set(roots).size === 1, "整个压缩包有一个统一外层目录：" + roots[0]);
  ok(folders.every((f) => f.split("/").length === 2), "结构是「外层目录 / 周次目录 / index.html」，每周一个子文件夹");
  console.log("    zip 外层目录 → " + folders.join(" | "));
  ok(names.every((n) => folders.some((f) => n === f + "/index.html" || n.indexOf(f + "/images/") === 0)),
    "所有条目都落在各自周的文件夹下（index.html + images/）");
  const imgsOf = (f) => names.filter((n) => n.indexOf(f + "/images/") === 0);
  ok(folders.every((f) => imgsOf(f).length === 2), "每周文件夹里各 2 张图（" +
    folders.map((f) => imgsOf(f).length).join("/") + "）");
  /* 展开后：每周的网页只引用自己文件夹里的图，且引用路径是同目录相对路径 */
  for (let k = 0; k < 3; k++) {
    const e = z.entries.find((x) => x.name === folders[k] + "/index.html");
    const html = e.data.toString("utf8");
    ok(html.indexOf(folders[k] + "/") < 0, "第 " + (k + 1) + " 份网页里的图片路径已删掉外层文件夹（同目录引用）");
    ok(/<link[^>]+(\.\/)?style\.css/.test(html) || /<style/.test(html), "第 " + (k + 1) + " 份网页自带的样式可用");
    ok(/images\/[\w.-]+\.jpg/.test(html), "第 " + (k + 1) + " 份网页引了同目录 images/ 下的图");
    const refs = html.match(/images\/[\w.-]+\.jpg/g) || [];
    ok(refs.length > 0 && refs.every((r) => names.indexOf(folders[k] + "/" + r) >= 0),
      "第 " + (k + 1) + " 份网页引用的每张图都在它自己的文件夹里");
    ok(html.indexOf("W" + (49 + k)) >= 0, "第 " + (k + 1) + " 份网页内容里写着 W" + (49 + k));
  }
}

console.log("六、海报 · 每周单独 → 每周一张海报（文件名带周次）");
{
  const env = boot();
  await env.VX.boot("rank");
  await sleep(10);
  env.VX._state().splitPer = true;
  await env.VX.runPoster();
  await sleep(30);
  ok(env.downloads.length === 3, "每周一张，共 3 张（实际 " + env.downloads.length + "）");
  const names = env.downloads.map((d) => d.name);
  ok(names.every((n) => /\.jpg$/.test(n)), "都是 .jpg 海报");
  ok(names[0].indexOf("W49") >= 0 && names[1].indexOf("W50") >= 0 && names[2].indexOf("W51") >= 0,
    "海报文件名带各自周次（" + names.join(" | ") + "）");
}

console.log("七、并列模式不改变原有行为");
{
  const env = boot();
  await env.VX.boot("rank");
  await sleep(10);
  ok(env.VX._state().splitPer === false, "默认并列");
  await env.VX.runHtml();
  await sleep(20);
  ok(env.downloads.length === 1, "并列导出仍是一份网页（实际 " + env.downloads.length + "）");
  ok(/-W49—W51|W49/.test(env.downloads[0].name) && !/按周单独/.test(env.downloads[0].name),
    "并列文件名仍是周次区间，不是按周单独：" + env.downloads[0].name);
  const b = env.blobs[parseInt(String(env.downloads[0].href).replace("blob:", ""), 10) - 1];
  const t = b && b._buf ? b._buf.toString("utf8") : "";
  ok(/W49/.test(t) && /W50/.test(t) && /W51/.test(t), "并列文件里三周都在");
}

await sleep(20);
console.log("\n多周导出（并列 / 每周单独）自检：" + (fail ? "✗ 失败 " + fail + " 项 / " : "") + "通过 " + pass + " 项" + (fail ? "" : "，0 失败"));
process.exit(fail ? 1 : 0);
