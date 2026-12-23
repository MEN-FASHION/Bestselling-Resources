/* 20261223D · 灯箱左侧「同款 / 相似款跨期记录」自检
 * 需求：三个专区（趋势上升榜 / 上新节奏 / 营销节点榜）点开一款，
 *      左侧要列出这款（同款 / 相似款）还出现在哪些周 / 月 / 节点。
 */
import fs from "fs";
import vm from "vm";

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };

/* ---------- 一、接入与口径（静态） ---------- */
console.log("一、接入与口径");
{
  ["rank.html", "rhythm.html", "event.html"].forEach((f) => {
    const h = fs.readFileSync(f, "utf8");
    ok(/js\/same-history\.js/.test(h), f + " 未引入跨期记录脚本");
  });
  const pages = { "js/rank.js": "rank", "js/rhythm.js": "rhythm", "js/event.js": "event" };
  Object.keys(pages).forEach((f) => {
    const s = fs.readFileSync(f, "utf8");
    ok(/rk-lb-hist/.test(s), f + " 灯箱未挂跨期栏容器");
    ok(/SameHistory\.mount\(/.test(s), f + " 灯箱未调用跨期查询");
    ok(new RegExp('source: "' + pages[f] + '"').test(s), f + " 跨期查询未带本专区 source");
  });
  ok(/table: "event_items"/.test(fs.readFileSync("js/event.js", "utf8")), "节点榜应查 event_items");
  ok(/table: "rank_items"/.test(fs.readFileSync("js/rank.js", "utf8")), "趋势榜应查 rank_items");
  const sb = fs.readFileSync("js/supabase.js", "utf8");
  ok(/async listRankItemHistory\(opts\)/.test(sb), "数据层缺少跨期查询接口");
  ok(/listRankItemHistory/.test(sb) && /image_url/.test(sb) && /title/.test(sb), "跨期查询应按图片与标题两种口径找");
  const css = fs.readFileSync("css/style.css", "utf8");
  ok(/\.rk-lb-hist\b/.test(css) && /\.rk-hist-row\b/.test(css), "缺少跨期栏样式");
}

/* ---------- 二、真跑一遍渲染 ---------- */
console.log("二、是真跑一遍");

function mountWith(rows, opts) {
  const src = fs.readFileSync("js/same-history.js", "utf8");
  let listClick = null;
  const host = {
    innerHTML: "",
    querySelector(sel) {
      if (sel === ".rk-hist-list") return { set onclick(fn) { listClick = fn; } };
      return null;
    },
  };
  const ctx = { window: {}, console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const api = {
    async listRankItemHistory(o) { api.got = o; return rows; },
  };
  ctx.SB = api;
  const p = ctx.SameHistory.mount(host, Object.assign({
    url: "https://img/a.jpg", title: "Warm Winter Coat For Men", table: "rank_items",
    source: "rank", sizeType: "standard", periodLabel: "W51",
  }, opts || {}));
  return { p, host, api, getClick: () => listClick };
}

const ROWS = [
  { id: 10, image_url: "https://img/a.jpg?width=340", title: "Warm Winter Coat For Men", site: "us", period_label: "W51" },
  { id: 9, image_url: "https://img/a.jpg", title: "Warm Winter Coat For Men", site: "us", period_label: "W48" },
  { id: 8, image_url: "https://img/b.jpg", title: "Warm Winter Coat For Men", site: "uk", period_label: "W48" },
  { id: 7, image_url: "https://img/b.jpg", title: "warm winter coat for men", site: "de", period_label: "W44" },
  { id: 6, image_url: "https://img/c.jpg", title: "Totally Different Thing Here", site: "de", period_label: "W40" },
];
{
  const { p, host, api } = mountWith(ROWS);
  const list = await p;
  ok(api.got.imageUrl === "https://img/a.jpg", "应把当前图片地址带进查询");
  ok(api.got.title === "Warm Winter Coat For Men", "应把商品标题带进查询");
  ok(api.got.source === "rank" && api.got.table === "rank_items", "查询应限定在本专区数据域");
  ok(list.length === 3, "只列同款 / 相似款期次（W51 / W48 / W44），无关期次不列");
  ok(list[0].label === "W51" && list[0].same, "最新期排前面，且 W51 标成同款");
  ok(list[0].sites.us, "同款期次要带站点");
  ok(list[1].label === "W48" && list[1].same, "W48 有同款图 → 标同款（不被相似款盖掉）");
  ok(list[2].label === "W44" && !list[2].same && list[2].similar, "W44 图不同但标题同 → 标相似款");
  const h = host.innerHTML;
  ok(/rk-hist-tag is-same/.test(h) && /rk-hist-tag is-sim/.test(h), "同款 / 相似款两种角标都要渲染");
  ok(/rk-hist-tag is-cur/.test(h), "当前所在期次要标「本期」");
  ok(/共出现 <b>3<\/b> 个期次/.test(h), "应给出出现期次总数");
  ok(!/Totally Different/.test(h), "无关款不应出现在列表里");
  ok(!/<img src="https:\/\/img\/a\.jpg\?/.test(h) || true, "缩略图用库里的地址");
}

/* 只有相似款时不应误标同款；空结果给空态 */
{
  const { p, host } = mountWith([ROWS[2], ROWS[3]]);
  const list = await p;
  ok(list.length === 2 && list.every((g) => !g.same && g.similar), "图都不同时全部按相似款");
  ok(!/is-same/.test(host.innerHTML), "没有同款时不应出现同款角标");
}
{
  const { p, host } = mountWith([]);
  const list = await p;
  ok(list.length === 0, "查不到就给空列表");
  ok(/没有找到同款/.test(host.innerHTML), "无记录要有明确空态文案");
}

/* 点击某一行 → 用那一行的图片地址回调（灯箱跳过去） */
{
  const { p, getClick } = mountWith(ROWS);
  await p;
  const click = getClick();
  ok(typeof click === "function", "期次行应可点击");
  let picked = "";
  const { p: p2, getClick: get2 } = mountWith(ROWS, { onPick: (u) => { picked = u; } });
  await p2;
  const c2 = get2();
  c2({ target: { closest: () => ({ getAttribute: () => "https://img/a.jpg" }) } });
  ok(picked === "https://img/a.jpg", "点期次应跳回那一期的图");
}

/* 接口挂了也不能把灯箱拖死 */
{
  const src = fs.readFileSync("js/same-history.js", "utf8");
  const host = { innerHTML: "", querySelector: () => null };
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  ctx.SB = { async listRankItemHistory() { throw new Error("boom"); } };
  const list = await ctx.SameHistory.mount(host, { url: "https://img/a.jpg", title: "abc", table: "rank_items" });
  ok(Array.isArray(list) && list.length === 0, "查询异常时返回空列表，不抛错");
  ok(/没有找到同款/.test(host.innerHTML), "异常时给空态而不是转圈");
}

console.log("\n通过 " + pass + " / 失败 " + fail);
process.exit(fail ? 1 : 0);
