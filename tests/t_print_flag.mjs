/* 20261129B · 印花人工标记（导入预览池 + 后台补标）自检
 *
 * 需求原文：
 *   「后台不是有一个隐藏印花款的标签吗，我希望在导入表格的时候，可以出来一个导入预览的池子，
 *    管理员可以单选、全选某行、或者全选，标记为印花标签里；同时后台管理员可以维护以前传过的图
 *    标记为印花，相当于人工后期补标。」
 *
 * 自检分四段：
 *   一、自动判定口径必须与前台完全一致（否则池子里显示"自动·印花"而前台不隐藏，用户会以为没生效）
 *   二、人工标记优先级：人工印花 > 打标自动判定；人工纯色即便打了"满印"也不隐藏
 *   三、写入只带变化的条目，且不清掉别人标的（合并写入）
 *   四、两个入口（导入预览池 / 后台补标面板）真的接上了；导入完成后池子会被清空
 *
 * 反向用例：把"人工优先"和"只写变化"各拿掉一处，用例必须失败。
 */
import fs from "fs";
import vm from "vm";

let pass = 0, fail = 0;
const ok = (c, n, extra) => {
  if (c) pass++;
  else { fail++; console.log("  ✗ " + n + (extra ? "  → " + extra : "")); }
};

const PF = fs.readFileSync("js/print-flag.js", "utf8");
const SB = fs.readFileSync("js/supabase.js", "utf8");
const RANK = fs.readFileSync("js/rank.js", "utf8");
const RHY = fs.readFileSync("js/rhythm.js", "utf8");
const ARANK = fs.readFileSync("js/admin-rank.js", "utf8");
const ARHY = fs.readFileSync("js/admin-rhythm.js", "utf8");
const ADMINJS = fs.readFileSync("js/admin.js", "utf8");
const ADMINPF = fs.readFileSync("js/admin-printflag.js", "utf8");
const ADMINHTML = fs.readFileSync("admin.html", "utf8");
const CSS = fs.readFileSync("css/style.css", "utf8");

/* ================= 一、真跑一遍自动判定 ================= */
console.log("一、自动判定（真跑 print-flag.js 内核）");

function loadCore() {
  const store = {};
  const sandbox = {
    console,
    document: {
      querySelector: () => null,
      readyState: "complete",
      addEventListener() {},
      createElement: () => ({ setAttribute() {}, appendChild() {}, addEventListener() {}, classList: { add() {} } }),
      head: null
    },
    localStorage: {
      length: 0, key: () => null, getItem: () => null, setItem: () => {}
    },
    window: {},
    setTimeout, clearTimeout, Promise, Object, Array, String, JSON, Date, RegExp, Math
  };
  sandbox.window = sandbox;
  sandbox.window.SBX = {
    async getPrintFlags() { return store.flags || {}; },
    async setPrintFlags(list) {
      const m = Object.assign({}, store.flags || {});
      (list || []).forEach((e) => {
        if (e.val === 1 || e.val === 0) m[e.url] = e.val; else delete m[e.url];
      });
      store.flags = m;
      return (list || []).length;
    },
    _store: store
  };
  vm.createContext(sandbox);
  vm.runInContext(PF, sandbox, { filename: "print-flag.js" });
  return sandbox;
}

const S = loadCore();
const C = S.window.PrintFlag._core;
ok(typeof C.autoIsPrint === "function", "内核导出了自动判定 autoIsPrint");

/* 与前台同一批口径用例 */
const cases = [
  [{ pattern_tags: ["满印"] }, true, "图案类型=满印 → 印花"],
  [{ pattern_tags: ["局部印"] }, true, "图案类型=局部印 → 印花"],
  [{ pattern_tags: ["纯色/无图案"] }, false, "图案类型=纯色/无图案 → 不是印花"],
  [{ pattern_tags: ["拼色"] }, false, "拼色是色块拼接，不该被判成印花"],
  [{ element_tags: ["字母印花"] }, true, "图案元素=字母印花 → 印花"],
  [{ element_tags: ["卡通图案"] }, true, "图案元素=卡通图案 → 印花"],
  [{ element_tags: ["纯色/无图案"] }, false, "图案元素=纯色/无图案 → 不是印花"],
  [{ element_tags: ["章仔"] }, false, "小标章仔不算印花（老规则里就是豁免的）"],
  [{ craft_tags: ["丝网印"] }, true, "二次工艺=丝网印 → 印花"],
  [{ craft_tags: ["数码印花"] }, true, "二次工艺=数码印花 → 印花"],
  [{ craft_tags: ["水洗"] }, false, "二次工艺=水洗 → 不是印花"],
  [{ craft_tags: ["烫标"] }, false, "烫标属于标识类，不算印花"],
  [{ style_tags: ["美式"] }, false, "只有风格标签时不该判成印花"],
  [{}, false, "空打标 → 不是印花"],
  [null, false, "没有打标记录 → 不是印花"]
];
let bad = [];
cases.forEach(([t, want, name]) => {
  const got = C.autoIsPrint(t);
  if (got !== want) bad.push(name + "（期望 " + want + "，实际 " + got + "）");
});
ok(bad.length === 0, "自动判定 15 条口径与前台一致", bad.join(" / "));

/* 与 rank.js 的内置正则逐条对齐：拿掉任意一条，这里会失配 */
ok(/满印\|局部印\|定位印\|数码印/.test(RANK) && /满印\|局部印\|定位印\|数码印/.test(PF),
  "印花关键词表与前台同源（满印/局部印/定位印/数码印…）");
ok(/植绒印\|丝印\|丝网\|胶印\|升华\|数码印/.test(PF) && /植绒印\|丝印\|丝网\|胶印\|升华\|数码印/.test(RANK),
  "工艺印花关键词表与前台同源");
ok(/章仔\|织唛\|烫标\|印花标/.test(PF) && /章仔\|织唛\|烫标\|印花标/.test(RANK),
  "标识类豁免（章仔/织唛/烫标）两边一致");

/* ================= 二、人工标记优先 ================= */
console.log("二、人工标记优先");

(async () => {
  const t = { pattern_tags: ["满印"] };
  /* 人工标成纯色：即便打标写着满印，也必须判"不隐藏" */
  const d1 = C.judge("https://x/a.jpg", t);
  ok(d1.print === true && d1.source === "auto", "未人工标记时按打标自动判为印花");

  await S.window.PrintFlag.mark([{ url: "https://x/a.jpg?token=1", val: 0 }]);
  const d2 = C.judge("https://x/a.jpg", t);
  ok(d2.print === false && d2.source === "manual" && d2.manual === 0,
    "人工标为纯色后：即使打标是满印，也不判印花（人工优先）", JSON.stringify(d2));

  await S.window.PrintFlag.mark([{ url: "https://x/b.jpg", val: 1 }]);
  const d3 = C.judge("https://x/b.jpg", { pattern_tags: ["纯色/无图案"] });
  ok(d3.print === true && d3.source === "manual",
    "人工标为印花后：即使打标是纯色，也判印花", JSON.stringify(d3));

  /* 清除人工标记 → 回到自动 */
  await S.window.PrintFlag.mark([{ url: "https://x/a.jpg", val: null }]);
  const d4 = C.judge("https://x/a.jpg", t);
  ok(d4.print === true && d4.source === "auto", "清除人工标记后回到自动判定", JSON.stringify(d4));

  /* 地址归一：带 token / 带锚点的同一张图必须认为是同一张 */
  ok(C.keyOf("https://x/c.jpg?token=abc") === "https://x/c.jpg", "地址归一：去掉 token 参数");
  ok(C.keyOf("https://x/c.jpg#frag") === "https://x/c.jpg", "地址归一：去掉锚点");

  /* 前台两处都必须是"人工优先"：拿掉任意一处，断言失败 */
  const rankManual = /var man = manualPrintOf\(u\);\s*\n\s*if \(man === 1\) return true;\s*\n\s*if \(man === 0\) return false;/.test(RANK);
  const rhyManual = /var man = manualPrintOf\(u\);\s*\n\s*if \(man === 1\) return true;\s*\n\s*if \(man === 0\) return false;/.test(RHY);
  ok(rankManual, "趋势上升榜（rank.js）：人工标记优先于打标自动判定");
  ok(rhyManual, "上新节奏（rhythm.js）：人工标记优先于打标自动判定");
  ok(/SBX\.getPrintFlags/.test(RANK) && /SBX\.getPrintFlags/.test(RHY),
    "两个前台都在加载时读一次人工标记（而不是只读展示开关）");
  ok(/PRINT_FLAGS = \(await SBX\.getPrintFlags\(\)\) \|\| \{\};/.test(RANK), "榜单侧读到的标记会落到本地变量");
  ok(/PRINT_FLAGS = \(await SBX\.getPrintFlags\(\)\) \|\| \{\};/.test(RHY), "上新节奏侧同样落地");

  /* ================= 三、写入只带变化的条目 ================= */
  console.log("三、写入策略");
  await S.window.PrintFlag.loadFlags(true);
  /* 当前 flags: { b:1 } */
  const diff = C.diffEntries(["https://x/b.jpg", "https://x/z.jpg"], 1);
  ok(diff.length === 1 && diff[0].url === "https://x/z.jpg",
    "diffEntries：已经是该状态的图不再重复写（少一次全量配置写入）", JSON.stringify(diff));
  const diff2 = C.diffEntries(["https://x/b.jpg", "https://x/z.jpg"], null);
  ok(diff2.length === 1 && diff2[0].url === "https://x/b.jpg" && diff2[0].val === null,
    "清除时只写「确实有人工标记」的那几张（本来就自动判定的不产生写入）", JSON.stringify(diff2));
  /* 反向：如果 diffEntries 不比对当前值，就会把没标记的也写一遍（几千条全量写） */
  const diff3 = C.diffEntries(["https://x/none.jpg"], 1);
  ok(diff3.length === 1, "没有人工标记的图被标成印花时，必须产生一条写入");

  /* 合并写入：不能把别人标过的其它地址冲掉 */
  S.window.SBX._store.flags = { "https://x/keep.jpg": 1 };
  await S.window.PrintFlag.loadFlags(true);
  await S.window.PrintFlag.mark([{ url: "https://x/new.jpg", val: 0 }]);
  const after = S.window.SBX._store.flags;
  ok(after["https://x/keep.jpg"] === 1 && after["https://x/new.jpg"] === 0,
    "写入是合并的：别人标过的地址原样保留", JSON.stringify(after));

  ok(/Object\.assign\(\{\}, \(dims\.print_flags \|\| \{\}\)\)/.test(SB),
    "数据层按「读出 → 合并 → 写回」的方式更新，不是整块覆盖");
  ok(/frontend_dims: dims/.test(SB) && /print_flags/.test(SB),
    "标记存在 site_settings.frontend_dims.print_flags（复用配置列，不用跑 SQL 补丁）");
  ok(/printFlagKey\(u\) \{/.test(SB), "数据层统一做地址归一（去 token / 锚点）");
  ok(/API\._pfCache = null; API\._pfAt = 0;/.test(SB), "缓存作废入口带上了印花标记（换标签页立刻能读到）");

  /* ================= 四、两个入口接上了吗 ================= */
  console.log("四、入口接线");

  /* ① 导入预览池：趋势上升榜 / 上新节奏 两个预览函数里都要挂 */
  /* 20261129B-02：改为「按钮 + 弹窗」，尺寸自适应 */
  ok(/PrintFlag\.bindImportPool\(\{/.test(ARANK),
    "趋势上升榜：解析完表格调起核对池的按钮入口（弹窗，不再内联铺开）");
  ok(/PrintFlag\.bindImportPool\(\{/.test(ARHY),
    "上新节奏：解析完表格同样调起核对池的按钮入口");
  ok(/id="rank-print-pool"/.test(ADMINHTML) && /id="rm-print-pool"/.test(ADMINHTML),
    "两个预览容器都在后台页面上（榜单 / 上新节奏各一个）");
  ok(/id="rank-print-pool"[^>]*style="display:none"/.test(ADMINHTML)
    && /id="rm-print-pool"[^>]*style="display:none"/.test(ADMINHTML),
    "宿主容器默认隐藏（池子只在弹窗里出现，不再占表单的高度）");
  ok(/id="rank-print-open"/.test(ADMINHTML) && /id="rm-print-open"/.test(ADMINHTML),
    "两个入口按钮都在页面上（点了才弹窗）");
  ok(/PrintFlag\.resetImportPool\(/.test(ARANK) && /PrintFlag\.resetImportPool\(/.test(ARHY),
    "导入完成后清空并收起核对池（标记已按地址存下，不用留在页面）");
  ok(!/mountImportPool\(poolEl, rows, /.test(ARANK) && !/mountImportPool\(poolEl, rows, /.test(ARHY),
    "两个预览函数里不再内联挂池子（否则又会长在表单下方）");
  /* 反向：清空必须发生在导入成功之后，不能把标记一起清掉 */
  ok(!/setPrintFlags\(\[\]\)|print_flags = \{\}/.test(PF),
    "没有任何「清空全部标记」的代码路径（导入不该抹掉历史补标）");

  /* ② 后台补标面板 */
  ok(/\{ key: "rank", label: "趋势上升榜（周次）", ptype: "week" \}/.test(ADMINPF),
    "补标面板能读趋势上升榜（周次）");
  ok(/key: "rhythm", label: "上新节奏（月度）", ptype: "month"/.test(ADMINPF),
    "补标面板能读上新节奏（月度）");
  ok(/key: "shein"[\s\S]{0,80}channel: "shein"/.test(ADMINPF),
    "补标面板能读 S 专区（渠道图按渠道过滤）");
  ok(/rankFacetsBySource/.test(ADMINPF), "类目 / 期次下拉取自真实批次（与前台同一份口径）");
  ok(/max: 20000/.test(ADMINPF), "读图给了足够大的上限（否则几千张只读到一部分）");
  ok(/id="printflag-card"/.test(ADMINHTML), "后台有独立的印花补标面板");
  ok(/data-target="printflag-card"/.test(ADMINHTML), "侧栏有「印花补标」入口");
  ok(/"printflag-card": ""/.test(ADMINJS), "任一管理员都能进（不绑专区，只有图上圈选、不改他人数据）");
  ok(/PrintFlagAdmin\.init/.test(ADMINJS), "首次进面板才挂载（不会一进后台就多一次请求）");
  ok(/admin-printflag\.js\?v=20261204D/.test(ADMINHTML), "补标面板脚本已引入后台");
  ok(/print-flag\.js\?v=20261204D/.test(ADMINHTML), "核对池脚本已引入后台（且在 admin 系列之前）");
  ok(ADMINHTML.indexOf("print-flag.js") < ADMINHTML.indexOf("admin-rank.js"),
    "脚本顺序：核对池先于榜单面板（否则解析完挂不上池子）");

  /* ③ 核对池的交互能力：单选 / 全选本页 / 全选本组 / Shift 连选 / 分页 / 三种标记 */
  ok(/\.pf-all/.test(PF) && /全选本页/.test(PF), "有「全选本页」");
  ok(/pf-gpick/.test(PF) && /全选本组/.test(PF), "有「全选本组」（按 期次·类目 分组）");
  ok(/e\.shiftKey/.test(PF), "支持 Shift 连选（跨行批量圈选）");
  ok(/pf-mark-p/.test(PF) && /pf-mark-s/.test(PF) && /pf-mark-c/.test(PF),
    "三种操作：标记为印花 / 标记为纯色 / 清除人工标记");
  ok(/per: Math\.max\(24, o\.per \|\| 120\)/.test(PF), "有分页（几百上千张也不会一次写满 DOM）");
  ok(/function labelOf\(r\)/.test(PF) && /"印花"/.test(PF) && /"纯色"/.test(PF),
    "每张图带「印花 / 纯色」角标（20261129I 起人工与自动合并成两档）");
  ok(/imgThumb\(r\.url, 240\)/.test(PF), "缩略图走 imgThumb（约 25KB，不是 200KB 原图）");
  ok(/alive\[r\.url\] = 1/.test(PF) && /if \(!alive\[u\]\) delete st\.sel\[u\]/.test(PF),
    "换一批图时清掉不在新清单里的选择（防止把 A 批的选择标到 B 批图上）");

  /* 样式 */
  ok(/\.pf-grid/.test(CSS) && /\.pf-card\.is-sel/.test(CSS) && /\.pf-chip\.is-man-p/.test(CSS),
    "样式齐备：图格 / 选中态 / 来源角标");

  /* 版本戳 */
  const pages = ["index.html", "rank.html", "rhythm.html", "shein.html", "pinterest.html", "tiktok.html"];
  let stale = [];
  pages.forEach((f) => {
    const h = fs.readFileSync(f, "utf8");
    if (!/20261204D/.test(h)) stale.push(f);
    if (/\?v=20261129[A-Q]/.test(h)) stale.push(f + "(旧戳)");
  });
  ok(stale.length === 0, "六个前台页面版本戳都已升级（不会读到旧脚本）", stale.join(","));

  console.log("\n" + (fail === 0 ? "✅ " : "❌ ") + "pass " + pass + " / fail " + fail);
  process.exit(fail ? 1 : 0);
})();
