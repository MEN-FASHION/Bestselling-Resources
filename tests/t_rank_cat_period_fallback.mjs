/* 20261129P：类目下「没有图」的两条根因，防止回退
   ① 默认周次是「全站最新两周」——某个类目最新只传到 W46 时，页面停在空组合上；
   ② 库里期次写法带尾巴（第48周（11.24-11.30））时，按 W48 查一条也查不到。

   这里做静态断言：兜底逻辑、写法展开、说明文案、数据接口都必须还在。
   真跑取数需要数据库，不在离线自检范围内。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log("FAIL: " + msg); } };

const rank = read("js/rank.js");
const sb = read("js/supabase.js");

/* ---------- 一、数据层：按类目取「实际有哪些期次」 ---------- */
ok(/async rankPeriodsByCategory\(/.test(sb), "数据层要有 rankPeriodsByCategory（按类目读台账期次）");
const fn = sb.slice(sb.indexOf("async rankPeriodsByCategory("), sb.indexOf("async listRankCategories("));
ok(/from\("rank_batches"\)/.test(fn), "按类目取期次读的是上传台账（轻量），不是条目表");
ok(/period_label/.test(fn) && /period_type/.test(fn), "台账里按期次名 + 期次类型取");
ok(/want === "rank" \? \(v !== "" && v !== "rank"\)/.test(fn), "数据域口径与列表查询一致（source 为空也算趋势上升榜）");

/* ---------- 二、查询侧：期次的各种写法一起匹配 ---------- */
ok(/function periodQueryLabels\(/.test(rank), "要有期次写法展开函数 periodQueryLabels");
ok(/RAW_PERIODS = \(FACETS\.periods \|\| \[\]\)\.slice\(\)/.test(rank), "归一前要留一份期次原始写法");
ok(/periods: periodQueryLabels\(needPeriodsFor\(periods\)\)/.test(rank), "榜单取数必须带上期次的各种写法");
ok(/periods: periodQueryLabels\(needPeriodsFor\(periods\)\), category: c/.test(rank), "类目预取同样要带上各种写法");
ok(/periodQueryLabels\(MODE === "v" \? withBasePeriods\(periods\) : periods\)/.test(rank), "天眼取数同样要带上各种写法");
const pql = rank.slice(rank.indexOf("function periodQueryLabels("), rank.indexOf("function periodQueryLabels(") + 900);
ok(/pLabel\(rr\) === p/.test(pql), "原始写法按「归一后同一期」挑出来一起查");

/* ---------- 三、空态兜底：按类目自己的期次再查一次 ---------- */
ok(/async function catOwnPeriods\(/.test(rank), "要有 catOwnPeriods（类目自己的期次）");
ok(/SBX\.rankPeriodsByCategory\("rank", "week", cats\)/.test(rank), "兜底读的是周度期次");
const load = rank.slice(rank.indexOf("async function load()"), rank.indexOf("window.__tbReload"));
ok(/if \(!\(CACHE && CACHE\.items\.length\) && !LOAD_ERR\)/.test(load), "只有「真切到 0 条」才兜底（加载失败不冒充没数据）");
ok(/if \(PERIODS_AUTO && _pick\.join\("\|"\) !== _cur\.join\("\|"\)\)/.test(load), "只改「系统默认带入」的周次，用户手选的一律尊重");
ok(/SEL_PERIODS = _pick/.test(load) && /await fetchItems\(\)/.test(load), "兜底后要重新取数");
ok(/SEL_PERIODS = _cur/.test(load), "兜底也没图时要还原原来的选择（不把筛选改乱）");
ok(/PERIOD_FALLBACK = \{ asked: _cur, used: _pick\.slice\(\) \}/.test(load), "换过期次要记下「原来选的 / 现在用的」");
ok(/CAT_PERIOD_HINT = "该类目库里实际有："/.test(load), "空态要写明该类目实际有哪些期次");
ok(/CAT_PERIOD_HINT = "该类目在库里还没有任何周度数据/.test(load), "一条也没有时要单独说明（类目名不同 / 传到别的专区）");

/* ---------- 四、说明文案：改了什么要说在脸上 ---------- */
ok(/PERIOD_FALLBACK\.asked/.test(rank) && /PERIOD_FALLBACK\.used/.test(rank), "工具条要写出自动换过的期次");
ok(/已自动显示该类目有数据的/.test(rank), "工具条文案要说明原因");
ok(/CAT_PERIOD_HINT \? \('<br>' \+ esc\(CAT_PERIOD_HINT\)\) : ''\)/.test(rank), "空态要把该类目实际期次带上");

/* ---------- 五、版本戳 ---------- */
ok(/var BUILD = "2026\d{4}[A-Z]"/.test(rank), "榜单脚本版本号要能看出这一版（实际：" + (rank.match(/var BUILD = "([^"]+)"/) || [])[1] + "）");
const html = read("rank.html");
const V = (html.match(/js\/rank\.js\?v=(20\d{6}[A-Z])/) || [])[1] || "";
const BV = (rank.match(/var BUILD = "(20\d{6}[A-Z])"/) || [])[1] || "";
ok(!!V && V === BV, "rank.html 的缓存版本号与脚本版本常量一致（" + V + " / " + BV + "）");
ok(html.indexOf("js/supabase.js?v=" + V) >= 0, "数据层脚本用同一版本号");
ok(html.indexOf("js/rank-period-norm.js?v=" + V) >= 0, "期次归一脚本用同一版本号");

console.log("\n类目空图兜底自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
