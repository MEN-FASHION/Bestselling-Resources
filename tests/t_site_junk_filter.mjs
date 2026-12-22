/* 20261205B · 站点菜单里多出一个「NULL」
   ---------------------------------------------------------------
   症状：前台「国家站点」菜单只剩「全部站点 / 美国 / NULL」，选中 NULL 后整页提示
        「所选站点（null）在这些期次里没有数据，已按全部站点显示」。
   根因：上传表格的「销量站点」列里有 null / undefined（数据库导出、公式结果），
        被当成真实站点写进库、又原样进了筛选项。
   这里锁住：① 这类占位词一律当「没有站点」 ② 前台菜单 / URL 参数 / 导入侧都不再放它进来
*/
import fs from "node:fs";
import vm from "node:vm";

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log("  ✓ " + n); }
  else { fail++; console.log("  ✗ " + n, extra === undefined ? "" : "→ " + JSON.stringify(extra)); }
};
const R = (p) => fs.readFileSync(p, "utf8");

const ctx = { console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(R("js/site-norm.js"), ctx);
const SN = ctx.SiteNorm;

console.log("一、占位词一律当「没有站点」");
ok("SiteNorm 暴露 isJunk", typeof SN.isJunk === "function");
["null", "NULL", " null ", "undefined", "NaN", "none", "nil", "N/A", "", "   "].forEach((v) => {
  ok("isJunk(" + JSON.stringify(v) + ") = true", SN.isJunk(v) === true);
});
["美国", "US", "英国站", "欧盟", "巴西"].forEach((v) => {
  ok("isJunk(" + JSON.stringify(v) + ") = false", SN.isJunk(v) === false);
});
ok("resolve(null 字面量) → 空串", SN.resolve("null", ["美国", "英国"]) === "");
ok("resolve(undefined 字面量) → 空串", SN.resolve("undefined", ["美国"]) === "");
ok("key(null 字面量) → 空串", SN.key("NULL") === "");
ok("正常站点归一不受影响", SN.resolve("US", ["美国", "英国"]) === "美国");

console.log("二、前台站点清单不会出现 NULL");
const RANK = R("js/rank.js"), RHY = R("js/rhythm.js"), EVT = R("js/event.js");
const SB = R("js/supabase.js"), EVD = R("js/event-data.js");
ok("rank.js 用归一键去重（脏站点 key 为空 → 被跳过）",
  /function _pushSite\(n\) \{[\s\S]*?var k = siteKey\(v\);[\s\S]*?if \(!k \|\| _seen\[k\]\) return;/.test(RANK));
ok("rank.js 已选站点过滤掉脏站点", /SEL_SITES = \(SEL_SITES \|\| \[\]\)\.filter\(function \(s\) \{ return siteVisible\(s\) && !!siteKey\(s\); \}\)/.test(RANK));
ok("rank.js URL 参数 sites 过滤掉脏站点", /_qs\.get\("sites"\)[\s\S]{0,160}return v\.trim\(\) && !!siteKey\(v\);/.test(RANK));
ok("rhythm.js 后台站点清单过滤掉脏站点", /_defined = \(_raw \|\| \[\]\)\.map\(function \(s\) \{ return s && s\.name; \}\)\.filter\(function \(v\) \{ return v && String\(v\)\.trim\(\) && !!siteKey\(v\); \}\)/.test(RHY));
ok("rhythm.js 已选站点过滤掉脏站点", /SEL_SITES = \(SEL_SITES \|\| \[\]\)\.filter\(function \(s\) \{ return siteVisible\(s\) && !!siteKey\(s\); \}\)/.test(RHY));
ok("event.js 已选站点过滤掉脏站点", /SEL_SITES = \(SEL_SITES \|\| \[\]\)\.filter\(function \(s\) \{ return siteVisible\(s\) && !!siteKey\(s\); \}\)/.test(EVT));

console.log("三、数据层聚合 / 反推 / 新增 也过滤");
const JUNK_RE = "\\/\^(null\\|undefined\\|nan\\|none\\|nil\\|na)\$\\/i";
ok("rankFacets 过滤脏站点", new RegExp("sites: \\(o\\.sites \\|\\| \\[\\]\\)\\.filter").test(SB) && /badSite/.test(SB));
ok("rankFacetsByType 过滤脏站点", /out\.sites = \(out\.sites \|\| \[\]\)\.filter\(\(v\) => !badS\(v\)\)/.test(SB));
ok("rankFacetsBySource 过滤脏站点", /out\.sites = Object\.keys\(sites\)\.filter\(\(v\) => !badS\(v\)\)/.test(SB));
ok("rankItemFacets 过滤脏站点", /sites: Object\.keys\(sites\)\.filter\(\(v\) => !badS\(v\)\)/.test(SB));
ok("rankItemSites 过滤脏站点", /return Object\.keys\(out\)\.filter\(\(v\) => !badS\(v\)\)/.test(SB));
ok("占位词表一致（null/undefined/nan/none/nil/na）", SB.split("null|undefined|nan|none|nil|na").length - 1 >= 4);
ok("新增站点拦截 null / undefined", /站点名不能是 null \/ undefined 这类占位词/.test(SB));
ok("event-data.js 筛选项过滤脏站点", /_siteCleanList\(Object\.keys\(sites\)\)/.test(EVD));

console.log("四、上传严格按后台选定的站点走（勾选要记住，不能被重建清掉）");
{
  const cfg = [["js/admin-rank.js", "rankSite", "sb.rank.pickSites", "#rank-site-defaults"],
               ["js/admin-rhythm.js", "rmSite", "sb.rhythm.pickSites", "#rm-site-defaults"],
               ["js/admin-event.js", "evSite", "sb.event.pickSites", "#ev-site-defaults"]];
  cfg.forEach(([f, fn, key, sel]) => {
    const s = R(f);
    ok(f + " 勾选记在本地", s.indexOf('"' + key + '"') >= 0 && new RegExp("function " + fn + "Memo\\(").test(s));
    ok(f + " 重建时按记住的恢复勾选", new RegExp(fn + "Memo\\(\\)").test(s) && /if \(picked\.indexOf\(String\(s\.name\)\) >= 0\) cb\.checked = true;/.test(s));
    ok(f + " 勾选变化即写回记忆", s.indexOf(fn + "Memo(cur);") >= 0 && s.indexOf('box.querySelectorAll(\'input[type="checkbox"]:checked\')') >= 0);
  });
  /* 上传解析不再自行改写站点列（严格照原样走） */
  ["js/admin-rank.js", "js/admin-rhythm.js", "js/admin-event.js", "js/admin-titlelab.js"].forEach((f) => {
    ok(f + " 解析不改写站点列的原始值", !/siteCell\(/.test(R(f)) && /String\(head\.map\.site >= 0 \? \(c\[head\.map\.site\] \|\| ""\) : ""\)\.trim\(\)/.test(R(f)));
  });
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
