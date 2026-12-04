/* 导出单页网页 · 「内嵌单文件 / 网页+图片分包(zip)」两种形态（20261129X）
   重点验三件事：
     1. 两种形态共用同一条取图/排版链路，只有 src 写法不同（不会出现第二套排版）；
     2. 分包时图片名是 images/img_001.jpg 这种相对路径，且同一地址只落一份；
     3. 自己实现的 zip（store 模式）真的能打出合法压缩包 —— 这里实际生成并校验字节。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };
const J = read("js/view-export.js");

console.log("一、界面：两种形态可选，选择会被记住");
ok(/vx-opt-pack/.test(J), "导出坞有模式下拉（#vx-opt-pack）");
ok(/\[\["single", "内嵌单文件"\], \["zip", "网页\+图片分包\(zip\)"\]\]/.test(J), "两个选项文案正确");
ok(/var PACK_KEY = "vx_pack_mode"/.test(J), "选择记在 localStorage（vx_pack_mode）");
ok(/state\.packMode = readPackOpt\(\)/.test(J), "进页面时回填上次的选择");

console.log("二、两种形态同一套链路（只在 src 上分叉）");
ok(/if \(!pack\) return dataUrl;/.test(J), "srcFor：内嵌模式直接用 dataURL");
ok(/var name = "images\/img_" \+ \("000" \+ n\)\.slice\(-3\) \+ "\.jpg"/.test(J),
   "分包模式图片名是 images/img_001.jpg 这样的相对路径");
ok(/if \(pack\.names\[url\]\) return pack\.names\[url\];/.test(J), "同一张图只落一份（按地址去重）");
ok(/var src = srcFor\(u, d\);/.test(J), "DOM 克隆路径走 srcFor");
ok(/c\.data = srcFor\(c\.url, map\[c\.url\]\)/.test(J), "按卡片重画路径同样走 srcFor");
ok(/if \(pack\) return finishZip\(html, ctx, stat\);/.test(J), "finishHtml 按模式分流到 zip");
ok(!/function buildZipHtml/.test(J), "没有为分包另写一套排版（复用同一个 buildHtmlDom）");

console.log("三、zip 打包：真生成一次并校验");
/* 把打包相关函数从浏览器 IIFE 里摘出来，在 node 里跑一遍 */
const a = J.indexOf("  var pack = null;");
const b = J.indexOf("function loadImage(src)");
ok(a > 0 && b > a, "能定位到分包实现（pack / srcFor / zipStore）");
const code = J.slice(a, b);
const ctxObj = { TextEncoder, Blob, Uint8Array, Uint32Array, DataView, Date, String, Math, console };
ctxObj.pack = null;
vm.createContext(ctxObj);
vm.runInContext(code + "\nthis.__api = { zipStore, crc32, utf8, srcFor, packStart, packStop, dataUrlBytes };", ctxObj);
const API = ctxObj.__api;

/* srcFor 的行为 */
ctxObj.pack = API.packStart();
const p1 = API.srcFor("http://x/a.jpg", "data:image/jpeg;base64,AAAA");
const p2 = API.srcFor("http://x/a.jpg", "data:image/jpeg;base64,AAAA");
const p3 = API.srcFor("http://x/b.jpg", "data:image/jpeg;base64,BBBB");
ok(p1 === "images/img_001.jpg" && p3 === "images/img_002.jpg", "依次编号（" + p1 + " / " + p3 + "）");
ok(p1 === p2, "同一地址重复取只分配一个文件名");
ok(ctxObj.pack.files.length === 2, "落盘文件数与去重后的图片数一致");
API.packStop();

/* 真打包：1 个 html + 2 张图 */
const files = [
  { name: "网页分包/index.html", data: API.utf8("<html>中文测试</html>") },
  { name: "网页分包/images/img_001.jpg", data: new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]) },
  { name: "网页分包/images/img_002.jpg", data: new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 9, 9]) }
];
const blob = API.zipStore(files);
ok(blob && blob.size > 0, "zipStore 返回了非空 Blob（" + (blob && blob.size) + " 字节）");
const buf = Buffer.from(await blob.arrayBuffer());
ok(buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04, "以 PK\\x03\\x04 开头（合法本地文件头）");
ok(buf.includes(Buffer.from("网页分包/index.html", "utf8")), "含 index.html 条目");
ok(buf.includes(Buffer.from("网页分包/images/img_001.jpg", "utf8")), "含 images/img_001.jpg 条目");
const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4B, 0x05, 0x06]));
ok(eocd === buf.length - 22, "结尾是 EOCD 记录");
ok(buf.readUInt16LE(eocd + 10) === 3, "EOCD 里条目数 = 3");

/* CRC 与 store 长度一致性：随便校验一条的文件名与数据长度字段 */
const lh = 0;
ok(buf.readUInt16LE(lh + 8) === 0, "压缩方法 = store(0)（JPEG 已压缩，不再二次压）");
ok(buf.readUInt32LE(lh + 18) === files[0].data.length, "本地头里的原始长度正确");
ok(buf.readUInt32LE(lh + 14) === API.crc32(files[0].data), "本地头里的 CRC32 正确");

console.log("四、分包版的可读性提醒");
ok(/图片都在同一文件夹的 <b>images\/<\/b> 里/.test(J), "导出的网页顶部写明图片在 images/");
ok(/单独发 html 会看不到图/.test(J), "明说「只发 html 看不到图」");
ok(/vx-note-ok/.test(J), "该提示有独立样式（绿色，与告警区分）");

console.log("\n导出分包自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
