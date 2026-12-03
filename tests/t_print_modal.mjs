/* 20261129B-02 · 导入预览池「弹窗 + 自适应尺寸」自检（假 DOM 真跑）
 *
 * 需求原文：
 *   「不要在下方出现，直接弹出一个窗口，这个窗口可以自动调整尺寸。」
 *
 * 这条需求有三个容易做偏的点，所以必须真跑而不是只查字符串：
 *   ① 池子不能再长在表单下方（宿主默认隐藏、只由弹窗承载）；
 *   ② 弹出的窗口要按屏幕自适应（打开时算一次、窗口缩放时重算），
 *      而且手动拖过大小之后不能被自动尺寸强行改回去；
 *   ③ 关掉要真的关（Esc / 点遮罩 / 关闭按钮），关掉再打开不能丢已勾选的图。
 *
 * 反向验证（去掉就必须报错）：
 *   · 把「打开时按屏幕算尺寸」摘掉 → 尺寸断言失败；
 *   · 把 data-manual 判断摘掉 → 手动拖过之后仍被改回，断言失败。
 */
import fs from "fs";
import path from "path";
import vm from "vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log("  ✗ " + m + (extra ? "  → " + extra : "")); } };
const tick = () => new Promise((r) => setTimeout(r, 0));

/* ---------- 极简 DOM（这次要比 t_print_pool 多支持：style / children / classList 记录 / getBoundingClientRect） ---------- */
function mkEl(tag) {
  const e = {
    tagName: (tag || "div").toUpperCase(),
    _html: "", textContent: "", value: "", disabled: false, className: "", id: "",
    style: {},
    children: [],
    __attrs: {}, __ev: {}, __q: {}, __cls: {},
    classList: {
      add(c) { e.__cls[c] = true; },
      remove(c) { delete e.__cls[c]; },
      toggle(c) { e.__cls[c] ? delete e.__cls[c] : (e.__cls[c] = true); },
      contains(c) { return !!e.__cls[c]; }
    },
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); },
    setAttribute(k, v) { this.__attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.__attrs, k) ? this.__attrs[k] : null; },
    removeAttribute(k) { delete this.__attrs[k]; },
    addEventListener(t, fn) { (this.__ev[t] = this.__ev[t] || []).push(fn); },
    removeEventListener(t, fn) { this.__ev[t] = (this.__ev[t] || []).filter((f) => f !== fn); },
    appendChild(c) { this.children.push(c); return c; },
    querySelector(sel) {
      if (!this.__q[sel]) this.__q[sel] = mkEl("div");
      return this.__q[sel];
    },
    querySelectorAll() { return []; },
    closest() { return null; },
    getBoundingClientRect() { return { width: 900, height: 700, top: 0, left: 0 }; },
    fire(t, ev) { (this.__ev[t] || []).forEach((f) => f(ev || {})); }
  };
  return e;
}

/* ---------- 数据层替身 ---------- */
const STORE = { flags: {} };
const SBXFake = {
  async getPrintFlags() { return Object.assign({}, STORE.flags); },
  async setPrintFlags(list) {
    const m = Object.assign({}, STORE.flags);
    (list || []).forEach((x) => { if (x.val === 1 || x.val === 0) m[x.url] = x.val; else delete m[x.url]; });
    STORE.flags = m;
    return (list || []).length;
  }
};

const docHandlers = {}, winHandlers = {};
const body = mkEl("body");
const sandbox = {
  console, setTimeout, clearTimeout, Promise, Object, Array, String, JSON, Date, RegExp, Math,
  document: {
    readyState: "complete", body,
    querySelector: () => null,
    addEventListener(t, fn) { (docHandlers[t] = docHandlers[t] || []).push(fn); },
    removeEventListener(t, fn) { docHandlers[t] = (docHandlers[t] || []).filter((f) => f !== fn); },
    createElement: (t) => mkEl(t),
    head: null
  },
  localStorage: { length: 0, key: () => null, getItem: () => null },
  innerWidth: 1000, innerHeight: 800
};
sandbox.window = sandbox;
sandbox.window.SBX = SBXFake;
sandbox.window.sbToast = (m) => { sandbox.__toast = m; };
sandbox.window.addEventListener = (t, fn) => { (winHandlers[t] = winHandlers[t] || []).push(fn); };
sandbox.window.removeEventListener = (t, fn) => { winHandlers[t] = (winHandlers[t] || []).filter((f) => f !== fn); };
vm.createContext(sandbox);
vm.runInContext(read("js/print-flag.js"), sandbox, { filename: "print-flag.js" });

const PF = sandbox.window.PrintFlag;

(async () => {
  /* ================= 一、入口：默认收起，有数据才出按钮 ================= */
  console.log("一、入口按钮");
  const host = mkEl("div"); host.id = "rank-print-pool"; host.style.display = "none";
  const btn = mkEl("button"); btn.id = "rank-print-open"; btn.style.display = "none";
  const tip = mkEl("span"); tip.id = "rank-print-tip";

  const rec = PF.bindImportPool({ host, button: btn, tip, rows: [], per: 6 });
  ok(!!rec, "bindImportPool 返回句柄");
  ok(btn.style.display === "none", "没有表格行时按钮不出现（不会凭空弹一个空窗口）");

  const rows = [
    { image_url: "https://img/a.jpg", title: "印花卫衣", period: "第45周", leaf_category: "卫衣" },
    { image_url: "https://img/b.jpg", title: "纯色长裤", period: "第46周", leaf_category: "长裤" }
  ];
  PF.bindImportPool({ host, button: btn, tip, rows, categoryOverride: "卫衣", per: 6 });
  ok(btn.style.display === "", "解析出表格后按钮出现");
  ok(/2 张/.test(btn.textContent), "按钮上写着这批有多少张（点之前就知道池子多大）", btn.textContent);
  ok(/导入前先圈出/.test(tip.textContent), "按钮旁有说明文字");

  /* ================= 二、点按钮 → 弹窗打开 ================= */
  console.log("二、弹窗打开");
  ok(body.children.length === 0, "打开之前 document.body 里没有任何弹窗");
  btn.fire("click", {});
  await tick();

  const mask = body.children[0];
  ok(!!mask && mask.className === "pf-mask", "点按钮后 body 里挂出遮罩层（弹窗在最上层，不是内联块）");
  ok(mask.style.display !== "none", "遮罩可见");
  ok(body.classList.contains("pf-modal-open"), "打开时给 body 加了 pf-modal-open（底层页面不再跟着滚）");

  const dlg = mask.querySelector(".pf-modal");
  ok(dlg.style.width === "920px", "宽度按 92vw 算（1000 → 920）", dlg.style.width);
  ok(dlg.style.height === "720px", "高度按 90vh 算（800 → 720）", dlg.style.height);
  ok(host.style.display === "", "宿主容器显示出来（准备搬进弹窗）");
  ok(mask.querySelector(".pf-modal-body").children.indexOf(host) >= 0,
    "宿主 div 被搬进弹窗的 body 里（所以池子只出现在窗口内）");
  ok(!!host.__pfPool, "池子在弹窗里真的挂起来了");

  /* ================= 三、窗口缩放 → 尺寸跟着重算 ================= */
  console.log("三、窗口缩放自适应");
  sandbox.innerWidth = 1600; sandbox.innerHeight = 1000;
  (winHandlers.resize || []).forEach((f) => f());
  ok(dlg.style.width === "920px", "未过防抖时间前不动（避免拖动窗口时疯狂重排）", dlg.style.width);
  await new Promise((r) => setTimeout(r, 200));
  ok(dlg.style.width === "1472px", "窗口放大后宽度重算（1600 → 1472）", dlg.style.width);
  ok(dlg.style.height === "900px", "高度重算（1000 → 900）", dlg.style.height);

  sandbox.innerWidth = 1920; sandbox.innerHeight = 1200;
  (winHandlers.resize || []).forEach((f) => f());
  await new Promise((r) => setTimeout(r, 200));
  ok(dlg.style.width === "1480px", "超宽屏封顶 1480（不会铺满整个屏幕）", dlg.style.width);
  ok(dlg.style.height === "940px", "超高屏封顶 940", dlg.style.height);

  sandbox.innerWidth = 1000; sandbox.innerHeight = 800;
  (winHandlers.resize || []).forEach((f) => f());
  await new Promise((r) => setTimeout(r, 200));

  /* ================= 四、手动拖过大小后不再被自动尺寸改回去 ================= */
  console.log("四、手动拖拽优先");
  dlg.setAttribute("data-manual", "1");
  dlg.style.width = "700px"; dlg.style.height = "500px";
  sandbox.innerWidth = 1500; sandbox.innerHeight = 950;
  (winHandlers.resize || []).forEach((f) => f());
  await new Promise((r) => setTimeout(r, 200));
  ok(dlg.style.width === "700px", "手动拖过之后，窗口缩放不覆盖你的尺寸");
  ok(dlg.style.height === "500px", "高度同样保留");

  mask.querySelector(".pf-autosize").fire("click", {});
  ok(dlg.getAttribute("data-manual") === null, "点「自适应大小」后清掉手动标记");
  ok(dlg.style.width === "1380px", "并立刻按当前屏幕重算（1500 → 1380）", dlg.style.width);

  /* ================= 五、关闭：关闭按钮 / 遮罩 / Esc ================= */
  console.log("五、关闭");
  mask.querySelector(".pf-close").fire("click", {});
  ok(mask.style.display === "none", "关闭按钮能关掉");
  ok(!body.classList.contains("pf-modal-open"), "关闭后解开 body 的滚动锁");
  ok(!!host.__pfPool, "关掉只是隐藏，池子本身还在（再打开不用重新取数）");

  btn.fire("click", {});
  ok(mask.style.display !== "none", "再点按钮能重新打开");
  mask.fire("click", { target: mask });
  ok(mask.style.display === "none", "点遮罩关闭");

  btn.fire("click", {});
  (docHandlers.keydown || []).forEach((f) => f({ key: "Escape" }));
  ok(mask.style.display === "none", "按 Esc 关闭");

  /* 反向：点弹窗内部不能被当成点遮罩关掉 */
  btn.fire("click", {});
  mask.fire("click", { target: dlg });
  ok(mask.style.display !== "none", "点弹窗里面的内容不会误关窗口");

  /* ================= 六、导入完成 → 清池子并收起入口 ================= */
  console.log("六、导入完成后的收尾");
  PF.resetImportPool(host);
  ok(btn.style.display === "none", "导入完成后入口按钮收起");
  ok(mask.style.display === "none", "弹窗一并关掉");
  ok(host.__pfPool.getImages().length === 0, "池子里的图清空（标记已按地址存下，不用留在页面）");

  /* ================= 七、接线与样式（静态检查） ================= */
  console.log("七、接线与样式");
  const HTML = read("admin.html");
  const CSS = read("css/style.css");
  ok(/id="rank-print-pool"[^>]*style="display:none"/.test(HTML) && /id="rm-print-pool"[^>]*style="display:none"/.test(HTML),
    "两个宿主容器默认隐藏（不再在表单下方铺开）");
  ok(/\.pf-mask \{[^}]*position: fixed/.test(CSS), "遮罩是 fixed 全屏（浮在页面上方）");
  ok(/\.pf-modal-body \{[^}]*overflow: auto/.test(CSS), "弹窗内容区自己滚动（长池子不会把窗口撑破）");
  ok(/\.pf-modal-body \.pf-pager \{[^}]*position: static/.test(CSS), "分页条固定在滚动区外（翻页不用滚到底）");
  ok(/\.pf-grip \{[^}]*cursor: nwse-resize/.test(CSS), "右下角有拖拽把手");
  ok(!/\.pf-host \{[^}]*display: block/.test(CSS), "没有把宿主强行显示回内联的样式");

  console.log("\n" + (fail ? "❌" : "✅") + " pass " + pass + " / fail " + fail);
  process.exit(fail ? 1 : 0);
})();
