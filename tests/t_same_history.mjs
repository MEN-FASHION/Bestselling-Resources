/* 20261223E · 灯箱左侧「同款 / 相似款」跨期记录自检（分两列）
 * 口径：同款 = 同款同色或同款不同色（图片同，或去掉颜色/尺码/背景词后标题是同一款）
 *      相似款 = 同叶子类目下核心词重合到阈值（整体款式材质相近），不管背景、不管颜色
 */
import fs from "fs";
import vm from "vm";

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };

console.log("一、接入与口径（静态）");
{
  ["rank.html", "rhythm.html", "event.html"].forEach((f) => {
    ok(/js\/same-history\.js/.test(fs.readFileSync(f, "utf8")), f + " 未引入跨期记录脚本");
  });
  const pages = { "js/rank.js": "rank", "js/rhythm.js": "rhythm", "js/event.js": "event" };
  Object.keys(pages).forEach((f) => {
    const s = fs.readFileSync(f, "utf8");
    ok(/rk-lb-hist/.test(s), f + " 灯箱未挂跨期栏容器");
    ok(/SameHistory\.mount\(/.test(s), f + " 灯箱未调用跨期查询");
    ok(new RegExp('source: "' + pages[f] + '"').test(s), f + " 跨期查询未带本专区 source");
    ok(/category: it\.leaf_category/.test(s), f + " 未把叶子类目传给跨期面板（相似款要同品类内比）");
  });
  const sb = fs.readFileSync("js/supabase.js", "utf8");
  ok(/async listRankItemHistory\(opts\)/.test(sb), "数据层缺少跨期查询接口");
  ok(/leaf_category/.test(sb.slice(sb.indexOf("listRankItemHistory"), sb.indexOf("listRankItemHistory") + 4200)), "跨期查询未取同叶子类目候选池");
  const css = fs.readFileSync("css/style.css", "utf8");
  ok(/\.rk-hist-cols\b/.test(css) && /grid-template-columns:\s*1fr 1fr/.test(css), "面板应是并排两列（同款 | 相似款）");
  ok(/data-kind="sim"/.test(css), "相似款列应有独立配色");
  const sh = fs.readFileSync("js/same-history.js", "utf8");
  ok(/SAME_LINE\s*=\s*0\.72/.test(sh), "同款阈值没落到代码里");
  ok(/SIM_LINE\s*=\s*0\.40/.test(sh), "相似款阈值没落到代码里（要比同款松）");
  ok(/color:/.test(sh) && /bg:/.test(sh), "缺颜色词 / 背景词表");
  ok(/buildIdf/.test(sh), "打分应带词频权重（常见词不该把无关款撞成相似）");
}

/* ---------- 跑一遍渲染 ---------- */
function boot() {
  const src = fs.readFileSync("js/same-history.js", "utf8");
  const host = { innerHTML: "", querySelector: () => null };
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return { host, ctx };
}
async function run(rows, opts) {
  const { host, ctx } = boot();
  const api = { async listRankItemHistory(o) { api.got = o; return rows; } };
  ctx.SB = api;
  const res = await ctx.SameHistory.mount(host, Object.assign({
    url: "https://img/a.jpg",
    title: "Men Wool Blend Coat Lapel Collar Long Sleeve Warm Black",
    category: "男士大衣",
    table: "rank_items", source: "rank", sizeType: "standard", periodLabel: "W51",
  }, opts || {}));
  return { res, host, api };
}

const BASE = "Men Wool Blend Coat Lapel Collar Long Sleeve Warm";
const ROWS = [
  // 同款·同色：图片完全相同（带后缀也算）
  { id: 20, image_url: "https://img/a.jpg?width=340", title: BASE + " Black", site: "us", period_label: "W51", leaf_category: "男士大衣" },
  // 同款·异色：不同图，标题去掉颜色后是同一款
  { id: 19, image_url: "https://img/white.jpg", title: BASE + " White", site: "us", period_label: "W48", leaf_category: "男士大衣" },
  { id: 18, image_url: "https://img/khaki.jpg", title: BASE + " Khaki", site: "uk", period_label: "W48", leaf_category: "男士大衣" },
  // 相似款：同品类，款式材质词大体重合（少了身形/加了个无关词）
  { id: 17, image_url: "https://img/sim.jpg", title: "Men Wool Blend Coat Lapel Collar Casual", site: "de", period_label: "W44", leaf_category: "男士大衣" },
  // 同品类但完全不像
  { id: 16, image_url: "https://img/other.jpg", title: "Women Summer Floral Midi Dress Sleeveless Beach", site: "de", period_label: "W40", leaf_category: "男士大衣" },
  // 别的叶子类目，哪怕标题很像也不能算相似款
  { id: 15, image_url: "https://img/cat.jpg", title: BASE + " Grey", site: "fr", period_label: "W39", leaf_category: "男士夹克" },
];

{
  const { res, host, api } = await run(ROWS);
  ok(api.got.category === "男士大衣", "查询要带上叶子类目");
  ok(api.got.title.includes("Wool Blend Coat"), "查询要带上当前标题");

  const sameLabels = res.same.map((g) => g.label);
  const simLabels = res.similar.map((g) => g.label);
  ok(sameLabels.indexOf("W51") >= 0, "图片相同的期次应进「同款」列");
  ok(sameLabels.indexOf("W48") >= 0, "同款不同色（W48 白 / 卡其）应进「同款」列");
  ok(simLabels.indexOf("W44") >= 0, "款式材质相近的 W44 应进「相似款」列");
  ok(simLabels.indexOf("W40") === -1, "完全不像的款不能进相似款列");
  ok(sameLabels.indexOf("W39") === -1 && simLabels.indexOf("W39") === -1, "别的叶子类目不许混进来");

  const w48 = res.same.find((g) => g.label === "W48");
  ok(w48 && w48.colorTag === "异色", "不同颜色的同款要标「异色」");
  const w51 = res.same.find((g) => g.label === "W51");
  ok(w51 && w51.colorTag === "同色", "图片相同标「同色」");
  ok(w48 && w48.n === 2, "同一期多个同款应累计条数");
  ok(w48 && Object.keys(w48.sites).length === 2, "同期同款跨站点要合并站点");
  const w44 = res.similar.find((g) => g.label === "W44");
  ok(w44 && w44.pct >= 0.42 && w44.pct < 0.8, "相似款给出相似度且在阈值区间");

  const h = host.innerHTML;
  ok(/rk-hist-col" data-kind="same"/.test(h), "要渲染「同款」列");
  ok(/rk-hist-col" data-kind="sim"/.test(h), "要渲染「相似款」列");
  ok(/rk-hist-tag is-same">同色/.test(h) && /rk-hist-tag is-same">异色/.test(h), "同款列要区分同色 / 异色角标");
  ok(/rk-hist-tag is-sim">\d+%/.test(h), "相似款列要显示相似度百分比");
  ok(/rk-hist-tag is-cur/.test(h), "当前期要标「本期」");
  ok(/rk-hist-colhd">同款<b>2<\/b>/.test(h), "同款列头要带条数（W51 / W48 两期）");
  ok(/rk-hist-colhd">相似款<b>1<\/b>/.test(h), "相似款列头要带条数（只有 W44 一期）");
  ok(!/Women Summer Floral/.test(h), "无关款不该出现在列表");
}

/* 背景词不参与比较：只差「white background / model」这类词，仍算同一款 */
{
  const { res } = await run([
    { id: 30, image_url: "https://img/bg.jpg", title: BASE + " Black White Background Model Photo", site: "us", period_label: "W50", leaf_category: "男士大衣" },
  ]);
  ok(res.same.length === 1 && res.same[0].label === "W50", "只差背景 / 模特词的应仍判为同款");
}

/* 颜色写在前面 / 顺序不同也应认得出来（无视词序） */
{
  const { res } = await run([
    { id: 31, image_url: "https://img/order.jpg", title: "Black Lapel Collar Men Wool Blend Coat Long Sleeve Warm", site: "us", period_label: "W47", leaf_category: "男士大衣" },
  ]);
  ok(res.same.length === 1, "词序不同但同款词齐全应进同款列");
  ok(res.same[0].colorTag === "同色", "同色判定应按颜色词交集");
}

/* 空结果 & 异常 */
{
  const { res, host } = await run([{ id: 40, image_url: "https://img/x.jpg", title: "Nothing Like It At All Okay", site: "us", period_label: "W10", leaf_category: "男士大衣" }]);
  ok(res.same.length === 0 && res.similar.length === 0, "都不像时两列都空");
  ok(/没有找到同款/.test(host.innerHTML), "全空要有明确空态");
}
{
  const { res, host } = await run([]);
  ok(res.same.length === 0 && res.similar.length === 0 && /没有找到同款/.test(host.innerHTML), "无记录给空态");
}
{
  const { host, ctx } = boot();
  ctx.SB = { async listRankItemHistory() { throw new Error("boom"); } };
  const res = await ctx.SameHistory.mount(host, { url: "https://img/a.jpg", title: BASE, category: "男士大衣", table: "rank_items" });
  ok(res.same.length === 0 && /没有找到同款/.test(host.innerHTML), "查询异常要兜住，不把灯箱拖死");
}

/* 只有同款时，相似款列保留并显示「暂无」 */
{
  const { res, host } = await run([ROWS[1]]);
  ok(res.same.length === 1 && res.similar.length === 0, "只有同款时相似款列为空");
  ok(/rk-hist-col" data-kind="sim"/.test(host.innerHTML) && /rk-hist-none">暂无/.test(host.innerHTML), "相似款列空着也要留着并写暂无");
}

/* 点击跳转 */
{
  const src = fs.readFileSync("js/same-history.js", "utf8");
  let click = null;
  const host = {
    innerHTML: "",
    querySelector(sel) { return sel === ".rk-hist-cols" ? { set onclick(f) { click = f; } } : null; },
  };
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  ctx.SB = { async listRankItemHistory() { return [ROWS[1]]; } };
  let picked = "";
  await ctx.SameHistory.mount(host, { url: "https://img/a.jpg", title: BASE + " Black", category: "男士大衣", table: "rank_items", onPick: (u) => { picked = u; } });
  ok(typeof click === "function", "期次卡片应可点击");
  click({ target: { closest: () => ({ getAttribute: () => "https://img/white.jpg" }) } });
  ok(picked === "https://img/white.jpg", "点某期应跳到那一期的图");
}

/* 真实长标题（TEMU 风格）召回：颜色不同 / 词序不同 / 多写了无关词都应进同款或相似款 */
{
  const CUR = "Men's Winter Wool Blend Coat, Lapel Collar, Long Sleeve, Warm Thick Outerwear, Black";
  const realRows = [
    { id: 101, image_url: "https://img/khaki.jpg", title: "Men Winter Thicken Wool Coat Lapel Collar Long Sleeve Casual Outerwear Warm Jacket, Khaki", site: "us", period_label: "W49", leaf_category: "男士大衣" },
    { id: 102, image_url: "https://img/jacket.jpg", title: "Men Wool Coat Lapel Collar Long Sleeve Winter Warm Thick Jacket Outerwear Solid Color", site: "us", period_label: "W47", leaf_category: "男士大衣" },
    { id: 103, image_url: "https://img/tshirt.jpg", title: "Men Casual Long Sleeve T Shirt Cotton Crew Neck Summer Loose Top", site: "us", period_label: "W45", leaf_category: "男士大衣" },
  ];
  const { res, host } = await run(realRows, { title: CUR });
  const all = res.same.map((g) => g.label).concat(res.similar.map((g) => g.label));
  ok(res.same.length + res.similar.length >= 2, "真实长标题：两款相似款应能识别出来（阈值太严会全空）");
  ok(all.indexOf("W49") >= 0 || all.indexOf("W47") >= 0, "颜色不同 / 词序不同的同款应命中");
  ok(all.indexOf("W45") === -1, "同品类但明显不同款（T恤）不能算相似");
  ok(/rk-hist-cols/.test(host.innerHTML), "两列都要渲染");
}

console.log("\n通过 " + pass + " / 失败 " + fail);
process.exit(fail ? 1 : 0);
