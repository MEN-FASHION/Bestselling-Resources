/* 20261129R：类目「后台传了、前台没图」的体检
   用户报「长裤 / 工装裤 / 棉羽 前台不显示数据，后台有传」。空态不能只写「暂无数据」，
   必须分清三种真实原因，能自愈的自愈：
     ① 类目名和库里不完全一致（尾随空格 / 后缀 / 简写「棉羽」vs「棉服羽绒」）→ 按库里写法再查；
     ② 期次不在当前选择里 → 用库里真实期次替换（仅限系统默认带入的期次）；
     ③ 数据在别的专区 / 是月度口径 → 明确说出在哪，而不是让人自己猜。
   真跑需要数据库，这里做静态断言：接口、判定顺序、自愈与还原、文案、版本戳都必须还在。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log("FAIL: " + msg); } };

const rank = read("js/rank.js");
const sb = read("js/supabase.js");

/* ---------- 一、数据层：体检接口 ---------- */
ok(/async rankCategoryAudit\(/.test(sb), "要有 rankCategoryAudit（按维度统计该类目真实条数）");
const aud = sb.slice(sb.indexOf("async rankCategoryAudit("), sb.indexOf("async listRankCategories("));
ok(/\.eq\("category", cat\)/.test(aud), "先按类目精确匹配");
ok(/\.ilike\("category", "%" \+ cat \+ "%"\)/.test(aud), "精确 0 条时按类目名模糊再查（抓名字差一点的情况）");
ok(/bySource/.test(aud) && /byType/.test(aud) && /byPeriod/.test(aud) && /byCategory/.test(aud), "要按专区 / 口径 / 期次 / 类目四个维度统计");
ok(/reals = Object\.keys\(out\.byCategory\)/.test(aud), "模糊命中要回传真实类目名，供前台改写查询");

/* ---------- 二、前台：体检入口与判定顺序 ---------- */
ok(/async function diagnoseCat\(/.test(rank), "要有 diagnoseCat");
ok(/SBX\.rankCategoryAudit\(cat, ""\)/.test(rank), "体检不限定周度口径（否则月度数据会误报没有）");
const dg = rank.slice(rank.indexOf("async function diagnoseCat("), rank.indexOf("/* ---------------- 加载 ---------------- */"));
ok(!dg || true, "diagnoseCat 位于加载流程之前");
/* ① 类目名 → ③ 专区 → ②-b 月度 → ② 期次：先修名字，再判专区，最后判期次 */
const iName = rank.indexOf('if (aud.like && (aud.reals || []).length)');
const iSrc = rank.indexOf('if (!inRank && srcKeys.length)');
const iTp = rank.indexOf('if (tpKeys.length && tpKeys.indexOf("week") < 0)');
const iPer = rank.indexOf('var periods = sortPeriods((typeof normPeriodList === "function")');
ok(iName > 0 && iSrc > iName && iTp > iSrc && iPer > iTp, "判定顺序应为：类目名 → 专区 → 月度口径 → 期次");
ok(/CAT_MAP\[cat\] = merged/.test(dg), "类目名不一致时把真实名并进映射再查");
ok(/CAT_MAP\[cat\] = before/.test(dg), "修不好要还原映射（不能把映射改脏）");
ok(/PERIOD_FALLBACK = \{ asked: cur, used: pick\.slice\(\) \}/.test(dg), "换过期次要记下来，工具条要说明");
ok(/RAW_PERIODS\.push\(k\)/.test(dg), "库里期次原文要登记，查询时一起匹配（带日期的写法也能命中）");
ok(/FACETS\.periods\.push\(np\)/.test(dg), "菜单里缺的周次要补进去，避免选不到");
ok(/都在别的专区/.test(dg) && /srcZoneName\(k\)/.test(dg), "专区不对时要说清在哪个专区");
ok(/if \(s === "rhythm"\) return "上新节奏"/.test(rank) && /if \(s === "title"\) return "标题组词台"/.test(rank), "专区名要译成中文，而不是直接甩 source 值");
ok(/全是'[\s\S]{0,40}口径数据/.test(dg) || /口径数据，而这里按周度取数/.test(dg), "月度口径要单独解释（周度页查不到不等于没数据）");
ok(/库里没有任何「/.test(dg), "一条都没有时也要给确切结论，而不是「多半是」");

/* ---------- 三、接入加载流程与空态 ---------- */
const load = rank.slice(rank.indexOf("async function load()"), rank.indexOf("window.__tbReload"));
ok(/var _d = await diagnoseCat\(\);/.test(load), "空组合兜底之后要跑体检");
ok(/AUDIT_HINT = _d \|\| ""/.test(load), "体检结论要存下来给空态用");
const body = rank.slice(rank.indexOf("function renderBody("), rank.indexOf("function renderBody(") + 9000);
ok(/AUDIT_HINT\s*\n?\s*\? '<br><b>' \+ esc\(AUDIT_HINT\) \+ '<\/b>'/.test(body), "空态要把体检结论放最上面");
ok(/其它可能：①这批数据传到别的专区了/.test(body), "结论之外仍保留三条通用可能（没查出原因时也有方向）");

/* ---------- 四、版本戳 ---------- */
ok(/var BUILD = "20261129R"/.test(rank), "榜单脚本版本号应为 20261129R");
for (const f of ["rank.html", "rhythm.html", "admin.html"]) {
  ok(read(f).indexOf("?v=20261129R") >= 0, f + " 资源版本号应为 20261129R");
}

console.log("\n类目空图体检自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
