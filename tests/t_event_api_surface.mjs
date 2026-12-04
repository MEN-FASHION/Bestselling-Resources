/* 营销节点榜 · 接口可用性（20261129S）
   事故复盘：后台「新增站点」没反应，顶部报 SBX_EV.addRankSite is not a function。
   两个真因，都是「静态测试看不出来、浏览器里必炸」的那一类：
     ① window.SBX_EV = Object.create(window.SBX || {})，而全站从来没有 window.SBX
        （只暴露了 window.SB）→ 原型是空对象，凡是没显式写出来的方法全不存在；
     ② window.__tbClient = client 写在 IIFE 外面，client 已出作用域 → 每次加载都静默失败，
        节点榜数据层一取数就报「数据层未就绪」。
   这份自检守的就是这两条，外加「按表算的工具必须落在 event_* 上」。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

const EV = read("js/event-data.js");
/* 注释里会提到曾经的错误写法（为了讲清事故），断言必须只看代码 */
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const EVC = strip(EV);
const SBJS = read("js/supabase.js");

console.log("一、命名空间继承（原型必须是 window.SB）");
ok(/window\.SBX_EV = Object\.create\(window\.SB \|\| window\.SBX \|\| \{\}\)/.test(EV),
   "SBX_EV 原型挂 window.SB，缺的方法才能继承到");
ok(!/Object\.create\(window\.SBX \|\| \{\}\)/.test(EVC), "不得再退回 Object.create(window.SBX || {})");
ok(/window\.SB = SB/.test(SBJS), "supabase.js 确实暴露了 window.SB");

console.log("二、底层客户端真的暴露到了全局");
const iSet = SBJS.indexOf("window.__tbClient = client");
const iRet = SBJS.lastIndexOf("return API;");
ok(iSet > 0, "存在 window.__tbClient = client");
ok(iSet > 0 && iRet > iSet, "赋值必须发生在 IIFE 内 return API 之前（否则 client 已出作用域）");
ok(!/^try \{ window\.__tbClient = client; \} catch \(e\) \{\}/m.test(SBJS), "IIFE 外面不得再重复赋值");
ok(/window\.__tbClient/.test(EV), "数据层从 window.__tbClient 取客户端");

console.log("三、上一次报错的那些方法都补齐了");
["addRankSite", "removeRankSite", "updateRankSiteById", "renameRankSiteData",
 "probeRankTitleColumn", "rankBatchSourceColumn", "rankSourceColumn",
 "_countRankItems", "_insertRankItemsStrict"].forEach((n) => {
  ok(new RegExp("(async\\s+)?" + n + "\\s*\\(").test(EV), "event-data.js 应有 " + n);
});

console.log("四、外部调用的每个 SBX_EV.xxx 都能落到实现上");
const ownDef = new Set();
for (const m of EV.matchAll(/^\s{4}(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/gm)) ownDef.add(m[1]);
for (const m of EV.matchAll(/window\.SBX_EV\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) ownDef.add(m[1]);
const sbDef = new Set();
for (const m of SBJS.matchAll(/^\s{4}(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/gm)) sbDef.add(m[1]);
const refs = new Set();
for (const f of fs.readdirSync(path.join(ROOT, "js"))) {
  if (!f.endsWith(".js") || f === "event-data.js") continue;
  for (const m of read("js/" + f).matchAll(/SBX_EV\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) refs.add(m[1]);
}
const lost = [...refs].filter((k) => !ownDef.has(k) && !sbDef.has(k));
ok(refs.size > 20, "抓到了外部调用点（" + refs.size + " 个方法）");
ok(lost.length === 0, "以下方法既没在本域定义、SB 里也没有：" + lost.join(","));

console.log("五、按表算的工具必须落在 event_*，不能串到榜单表");
ok(!/from\("rank_items"\)/.test(EV), "不得直接读写 rank_items");
ok(!/from\("rank_batches"\)/.test(EV), "不得直接读写 rank_batches");
ok(/_safeInsert\("event_items"/.test(EV), "严格插入写 event_items");
ok(/from\("event_items"\)\.select\("id", \{ count: "exact", head: true \}\)/.test(EV), "计数走 event_items");
ok(!/this\.rankFacets\(\)/.test(EVC), "不得调用榜单域 RPC rankFacets()（聚合的是榜单表）");
const MUST = (SBJS.match(/_mustKeep\(table, col\)[\s\S]{0,600}?\};/) || [""])[0];
ok(/event_items:\s*\{[^}]*site/.test(MUST), "必需列白名单要含 event_items 的 site（缺列不能静默剔）");
ok(/event_batches:\s*\{[^}]*site/.test(MUST), "必需列白名单要含 event_batches 的 site");

console.log("六、errHint / expandPeriods 不能依赖 supabase.js 的私有函数");
ok(/function errHint\(err, prefix\)/.test(EV), "event-data.js 自带 errHint（supabase 里那份出了 IIFE 拿不到）");
/* 事故：导入时 listRankItems 带 periods → ReferenceError: expandPeriods is not defined
   → 整组被记成失败，导入结果永远「写入 0 条」。 */
ok(/function expandPeriods\(list\)/.test(EV), "event-data.js 自带 expandPeriods（同上，IIFE 内的私有函数）");
ok(/out\.indexOf\(s\) < 0/.test(EV), "节点名原样比对，不做期次写法展开（否则 2026双11 会被拆成月份）");

console.log("七、后台版本徽标（一眼看出跑的是哪版 js）");
const AH = read("admin.html");
const AE = read("js/admin-event.js");
ok(/id="ev-build"/.test(AH), "admin.html 有 ev-build 徽标位");
ok(/const BUILD = "20261204B"/.test(AE), "admin-event.js 定义 BUILD");
ok(/_vb\.textContent = "v" \+ BUILD/.test(AE), "徽标由 js 写入（HTML 留空 → 跑旧 js 时徽标是空的）");
ok(/一条都没写进库/.test(AE), "全部失败时给整句提示，不再拼「写入「」类目」");

console.log("\n节点榜接口自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
