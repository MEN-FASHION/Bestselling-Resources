/* 20261129B · 印花核对池 · 真实执行自检（假 DOM 真跑）
 *
 * 为什么要真跑：
 *   核对池的价值全在交互上 —— 单选、全选本页、全选本组、分页、批量标记。
 *   只检查源码里有几个字符串，抓不到「点了没反应」「全选选中的是上一页」这类真实缺陷。
 *
 * 假 DOM 的两条硬要求（沿用 20261114H 那次事故的教训）：
 *   ① 事件必须真的注册、真的回调（注册了但取错元素 = 点了没反应）；
 *   ② 属性必须真的存下来（getAttribute 读不到 data-u，就会把标记打到空地址上）。
 */
import fs from "fs";
import path from "path";
import vm from "vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

/* ---------- 极简 DOM ---------- */
function mkEl(tag) {
  const e = {
    tagName: (tag || "div").toUpperCase(),
    _html: "", textContent: "", value: "", disabled: false, className: "", id: "",
    style: {},   /* 20261129R：屏幕中央大提示要设置 style.display，假 DOM 需要这一层 */
    __attrs: {}, __ev: {}, __q: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); },
    setAttribute(k, v) { this.__attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.__attrs, k) ? this.__attrs[k] : null; },
    addEventListener(t, fn) { (this.__ev[t] = this.__ev[t] || []).push(fn); },
    appendChild(c) { return c; },
    querySelector(sel) {
      if (!this.__q[sel]) this.__q[sel] = mkEl("div");
      return this.__q[sel];
    },
    querySelectorAll() { return []; },
    closest() { return null; },
    fire(t, ev) { (this.__ev[t] || []).forEach((f) => f(ev || {})); }
  };
  return e;
}
/* querySelector 在 mount 里以 (.sel, root) 形式调用 → 需要按 root 缓存 */
function attachQS(el) {
  const cache = {};
  el.querySelector = (sel) => {
    if (!cache[sel]) cache[sel] = mkEl("div");
    return cache[sel];
  };
  el.__cache = cache;
  return el;
}

/* ---------- 数据层替身 ---------- */
const STORE = { flags: {} };
const SBXFake = {
  async getPrintFlags() { return Object.assign({}, STORE.flags); },
  async setPrintFlags(list) {
    const m = Object.assign({}, STORE.flags);
    (list || []).forEach((x) => {
      if (x.val === 1 || x.val === 0) m[x.url] = x.val; else delete m[x.url];
    });
    STORE.flags = m;
    return (list || []).length;
  }
};

const sandbox = {
  console, setTimeout, clearTimeout, Promise, Object, Array, String, JSON, Date, RegExp, Math,
  document: {
    readyState: "complete", querySelector: () => null, addEventListener() {}, head: null,
    body: mkEl("div"),
    createElement: () => { const e = mkEl("div"); (sandbox.__created = sandbox.__created || []).push(e); return e; }
  },
  localStorage: { length: 0, key: () => null, getItem: () => null }
};
sandbox.window = sandbox;
sandbox.window.SBX = SBXFake;
sandbox.window.sbToast = (msg) => { sandbox.__toast = msg; };
vm.createContext(sandbox);
vm.runInContext(read("js/print-flag.js"), sandbox, { filename: "print-flag.js" });

const PF = sandbox.window.PrintFlag;
const tick = () => new Promise((r) => setTimeout(r, 0));
/* 20261129E 起「已保存 / 没有要改的」走屏幕中央卡片，这里读卡片的文字 */
function toastText() {
  const list = sandbox.__created || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const el = list[i];
    if (String(el.className || "").indexOf("pf-done-mask") < 0) continue;
    /* 标题 / 副标题是分别写到 <b> <i> 上的，假 DOM 里拿不到渲染结果，
       所以把卡片本身和它缓存过的子节点文字一起拼起来比对。 */
    let txt = String(el.innerHTML || "");
    const q = el.__q || {};
    Object.keys(q).forEach((k) => { const t = q[k] && q[k].textContent; if (t) txt += " " + t; });
    return txt;
  }
  return "";
}

(async () => {
  /* ================= 一、挂载与渲染 ================= */
  console.log("一、挂载与渲染");
  const host = attachQS(mkEl("div"));
  /* mount 内部用 (document || root).querySelector，root 即 host */
  sandbox.document.querySelector = (sel) => host.querySelector(sel);

  const pool = PF.mount(host, { title: "导入预览 · 印花核对池", per: 2 });
  ok(!!pool, "mount 返回池子句柄（失败会直接抛错，页面就白屏）");

  const el = (sel) => host.querySelector(sel);
  await tick();

  /* 三张图、两个组，其中一张自动判为印花（能看出「自动·印花」角标） */
  pool.setImages([
    { url: "https://img/a.jpg", label: "印花卫衣", group: "第45周 · 卫衣", tag: { pattern_tags: ["满印"] } },
    { url: "https://img/b.jpg", label: "纯色卫衣", group: "第45周 · 卫衣", tag: { pattern_tags: ["纯色/无图案"] } },
    { url: "https://img/c.jpg", label: "纯色长裤", group: "第46周 · 长裤", tag: { craft_tags: ["水洗"] } }
  ]);
  await tick();

  ok(pool.getImages().length === 3, "三张图都进池（地址归一后不重复）");
  const html = el(".pf-groups").innerHTML;
  ok(/印花卫衣/.test(html) && /纯色长裤/.test(html), "卡片按组渲染出来（标题带进 caption）");
  ok(/class="pf-chip is-p">印花</.test(html), "自动判为印花的图打「印花」角标");
  ok(/第45周 · 卫衣/.test(html) && /第46周 · 长裤/.test(html), "分组行按「期次 · 类目」分开");
  ok(/全选本组/.test(html), "每个分组行都有「全选本组」");
  ok(/img\/a\.jpg/.test(html), "缩略图地址已写进 img src");

  /* ================= 二、选择交互 ================= */
  console.log("二、选择交互");
  /* 单选：模拟点第三张 */
  const card = mkEl("div");
  card.setAttribute("data-u", "https://img/c.jpg");
  card.setAttribute("data-i", "2");
  el(".pf-groups").fire("click", { target: { closest: (s) => (s === ".pf-card" ? card : null) } });
  ok(pool.getSelection().length === 1 && pool.getSelection()[0] === "https://img/c.jpg",
    "点图即选中（单选）", JSON.stringify(pool.getSelection()));

  /* 再点一次 = 取消 */
  el(".pf-groups").fire("click", { target: { closest: (s) => (s === ".pf-card" ? card : null) } });
  ok(pool.getSelection().length === 0, "再点一次取消选择");

  /* Shift 连选：先点第 1 张，再 Shift 点第 3 张 → 三张全选 */
  const c1 = mkEl("div"); c1.setAttribute("data-u", "https://img/a.jpg"); c1.setAttribute("data-i", "0");
  const c3 = mkEl("div"); c3.setAttribute("data-u", "https://img/c.jpg"); c3.setAttribute("data-i", "2");
  el(".pf-groups").fire("click", { target: { closest: (s) => (s === ".pf-card" ? c1 : null) } });
  el(".pf-groups").fire("click", { target: { closest: (s) => (s === ".pf-card" ? c3 : null) }, shiftKey: true });
  ok(pool.getSelection().length === 3, "Shift 连选：一次圈住第 1～3 张", JSON.stringify(pool.getSelection()));

  /* 清空 */
  el(".pf-none").fire("click", {});
  ok(pool.getSelection().length === 0, "「清空选择」把选择清掉");

  /* 全选本页 */
  el(".pf-all").fire("click", {});
  ok(pool.getSelection().length === 3, "「全选本页」选中当前页全部");

  /* ================= 三、全选本组 ================= */
  console.log("三、全选本组");
  el(".pf-none").fire("click", {});
  const grows = mkEl("div");
  grows.setAttribute("data-group", "第45周 · 卫衣");
  const gbtn = mkEl("button");
  gbtn.closest = (sel) => (sel === ".pf-grow" ? grows : null);
  el(".pf-groups").fire("click", {
    target: { closest: (sel) => (sel === ".pf-gpick" ? gbtn : null) }
  });
  const sel = pool.getSelection();
  ok(sel.length === 2 && sel.indexOf("https://img/a.jpg") >= 0 && sel.indexOf("https://img/b.jpg") >= 0,
    "「全选本组」只选这一组的图，不跨组", JSON.stringify(sel));

  /* 再点一次 = 取消本组 */
  const gbtn2 = mkEl("button");
  gbtn2.closest = () => grows;
  el(".pf-groups").fire("click", { target: { closest: (sel) => (sel === ".pf-gpick" ? gbtn2 : null) } });
  ok(pool.getSelection().length === 0, "「取消本组」把这一组取消掉（不会误清别的组）");

  /* ================= 四、筛选不串组 ================= */
  console.log("四、筛选");
  el(".pf-filter").value = "p";
  el(".pf-filter").fire("change", {});
  el(".pf-all").fire("click", {});
  const autoSel = pool.getSelection();
  ok(autoSel.length === 1 && autoSel[0] === "https://img/a.jpg",
    "按「只看印花」筛选后全选，只选中判为印花的那张", JSON.stringify(autoSel));

  el(".pf-filter").value = "all";
  el(".pf-filter").fire("change", {});
  el(".pf-none").fire("click", {});

  /* ================= 五、批量标记（真写数据层） ================= */
  console.log("五、批量标记");
  el(".pf-all").fire("click", {});
  ok(el(".pf-mark-p").disabled === false, "有选择时「标记为印花」可用");

  el(".pf-mark-p").fire("click", {});
  await tick(); await tick();
  const saved = Object.keys(STORE.flags).filter((k) => STORE.flags[k] === 1);
  ok(saved.length === 3, "三张图都写进了人工标记（1=印花）", JSON.stringify(STORE.flags));
  ok(PF.judge("https://img/b.jpg", { pattern_tags: ["纯色/无图案"] }).print === true,
    "原本自动判纯色的图，人工标成印花后判定为印花");
  ok(PF.judge("https://img/a.jpg", { pattern_tags: ["满印"] }).source === "manual",
    "原本自动判印花的图，标记后来源变为「人工」");
  ok(/已保存|人工标记/.test(toastText()), "保存后有明确提示（不静默）", toastText().slice(0, 90));

  /* 标为纯色：把刚才那批改回来（标记成功会清空选择，先重新全选） */
  el(".pf-all").fire("click", {});
  el(".pf-mark-s").fire("click", {});
  await tick(); await tick();
  ok(Object.keys(STORE.flags).every((k) => STORE.flags[k] === 0), "「标记为纯色」把同一批改成 0", JSON.stringify(STORE.flags));
  ok(PF.judge("https://img/a.jpg", { pattern_tags: ["满印"] }).print === false,
    "人工纯色优先于「满印」的自动判定");

  /* 清除人工标记 → 回到自动 */
  el(".pf-all").fire("click", {});
  el(".pf-mark-c").fire("click", {});
  await tick(); await tick();
  ok(Object.keys(STORE.flags).length === 0, "「清除人工标记」把记录删掉", JSON.stringify(STORE.flags));
  ok(PF.judge("https://img/a.jpg", { pattern_tags: ["满印"] }).print === true &&
     PF.judge("https://img/a.jpg", { pattern_tags: ["满印"] }).source === "auto",
    "清除后回到打标自动判定");

  /* 已经同状态的图不再重复写：先标一次，再标一次，第二次应提示「没有要改的」 */
  el(".pf-all").fire("click", {});
  el(".pf-mark-p").fire("click", {});
  await tick(); await tick();
  el(".pf-all").fire("click", {});
  el(".pf-mark-p").fire("click", {});
  await tick(); await tick();
  ok(/不用改|没有要改/.test(toastText()), "重复标记同状态时提示「没有要改的」，不产生无意义写入", toastText().slice(0, 90));

  /* ================= 六、分页 ================= */
  console.log("六、分页");
  const many = [];
  for (let i = 0; i < 30; i++) many.push({ url: "https://img/p" + i + ".jpg", label: "第" + i + "张", group: "第45周 · 卫衣" });
  pool.setImages(many);
  await tick();
  ok(pool._state.per === 24, "每页 24 张起（o.per 小于该值时按 24 兜底，避免一屏塞太满）", String(pool._state.per));
  ok(/第 1 \/ 2 页/.test(el(".pf-pager").innerHTML), "分页信息正确（30 张 / 每页 24 张 = 2 页）", el(".pf-pager").innerHTML.slice(0, 70));

  /* 全选只作用于本页，不跨页乱选 */
  el(".pf-none").fire("click", {});
  el(".pf-all").fire("click", {});
  ok(pool.getSelection().length === 24, "「全选本页」只选本页 24 张，不会把 30 张全选", String(pool.getSelection().length));

  /* 翻页 */
  const nextBtn = mkEl("button");
  nextBtn.className = "pf-next";
  nextBtn.classList = { add() {}, remove() {}, toggle() {}, contains: (c) => c === "pf-next" };
  el(".pf-pager").fire("click", { target: nextBtn });
  ok(pool._state.page === 2, "点「下一页」页码前进");

  const prevBtn = mkEl("button");
  prevBtn.className = "pf-prev";
  prevBtn.classList = { add() {}, remove() {}, toggle() {}, contains: (c) => c === "pf-prev" };
  el(".pf-pager").fire("click", { target: prevBtn });
  ok(pool._state.page === 1, "点「上一页」页码后退");

  /* 换一批图：上一批的选择必须清掉（否则会把 A 批的选择标到 B 批图上） */
  el(".pf-none").fire("click", {});
  el(".pf-all").fire("click", {});
  ok(pool.getSelection().length === 24, "翻页前先选中本页 24 张");
  pool.setImages([{ url: "https://img/z.jpg", label: "新一批", group: "第47周 · 卫衣" }]);
  await tick();
  ok(pool.getSelection().length === 0, "换一批图后，不在新清单里的选择被清掉（防误标）");

  /* 清空 */
  pool.clear();
  ok(pool.getImages().length === 0, "clear() 清空整池（导入完成后调用）");

  console.log("\n" + (fail === 0 ? "✅ " : "❌ ") + "pass " + pass + " / fail " + fail);
  process.exit(fail ? 1 : 0);
})();
