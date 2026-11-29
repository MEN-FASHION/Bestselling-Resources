/* ============================================================================
 * 20261129A · 后台「印花补标 · 人工核对」面板
 * ----------------------------------------------------------------------------
 * 用途：把「以前传过的图」重新读出来，人工圈出印花款（或把误判的改回纯色）。
 *   前台「隐藏印花款」以前只有自动判定：没打标的判不出来、打错了也改不动。
 *   这里补上人工口径，人工标记永久优先于自动判定。
 *
 * 读图来源（都来自 rank_items，与前台同一份数据，不改任何表）：
 *   · 趋势上升榜：period_type=week
 *   · 上新节奏：period_type=month
 *   · P / S / T 专区：period_type=month + 该渠道归属
 *
 * 写入：site_settings.frontend_dims.print_flags = { 图片地址: 1 | 0 }
 * ==========================================================================*/
(function () {
  "use strict";

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var pool = null, inited = false;

  var ZONES = [
    { key: "rank", label: "趋势上升榜（周次）", ptype: "week" },
    { key: "rhythm", label: "上新节奏（月度）", ptype: "month" },
    { key: "pinterest", label: "P 专区", ptype: "month", channel: "pinterest" },
    { key: "shein", label: "S 专区", ptype: "month", channel: "shein" },
    { key: "tiktok", label: "T 专区", ptype: "month", channel: "tiktok" }
  ];

  function tip(msg, kind) {
    var el = $("#pf-tip");
    if (!el) return;
    el.textContent = msg || "";
    el.className = "rank-file-tip" + (kind === true ? " good" : kind === false ? " bad" : "");
  }

  /* 20261129K：期次去重归一（W46 / 第46周 / 46周 / 2026-W46 视为同一周），
     否则下拉里同一周会出现多条。查询时数据层会把各种写法一起匹配。 */
  function normPeriodLabel(v) {
    if (typeof window.normPeriodLabel === "function") return window.normPeriodLabel(v);
    var s = String(v == null ? "" : v).trim();
    var m = s.match(/[Ww]\s*0*(\d{1,2})/), n = m ? parseInt(m[1], 10) : null;
    if (!n) { m = s.match(/第\s*0*(\d{1,2})\s*周/); if (m) n = parseInt(m[1], 10); }
    if (!n) { m = s.match(/^0*(\d{1,2})\s*周$/); if (m) n = parseInt(m[1], 10); }
    if (n >= 1 && n <= 53) return "W" + n;
    return s;
  }
  function normPeriods(list) {
    var seen = {}, out = [];
    (list || []).forEach(function (p) {
      var n = normPeriodLabel(p);
      if (!n || seen[n]) return;
      seen[n] = 1; out.push(n);
    });
    out.sort(function (a, b) {
      var aw = /^W\d+$/.test(a), bw = /^W\d+$/.test(b);
      if (aw && bw) return (parseInt(a.replace(/\D/g, ""), 10) || 0) - (parseInt(b.replace(/\D/g, ""), 10) || 0);
      if (aw) return -1;
      if (bw) return 1;
      return String(a).localeCompare(String(b));
    });
    return out;
  }

  function zoneOf(key) {
    for (var i = 0; i < ZONES.length; i++) if (ZONES[i].key === key) return ZONES[i];
    return ZONES[0];
  }

  function fillSelect(sel, list, allLabel) {
    if (!sel) return;
    var cur = sel.value;
    var html = allLabel != null ? '<option value="">' + allLabel + '</option>' : "";
    (list || []).forEach(function (v) {
      var val = typeof v === "string" ? v : v.value;
      var txt = typeof v === "string" ? v : v.label;
      html += '<option value="' + String(val).replace(/"/g, "&quot;") + '">'
        + String(txt).replace(/[<>&]/g, function (c) { return { "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]; })
        + '</option>';
    });
    sel.innerHTML = html;
    if (cur) sel.value = cur;
    if (sel.value !== cur) sel.value = "";
  }

  async function loadFacets() {
    var S = window.SBX || window.SB;
    var z = zoneOf($("#pf-zone").value);
    var f = { sites: [], periods: [], categories: [] };
    try {
      if (S && typeof S.rankFacetsBySource === "function") {
        f = await S.rankFacetsBySource(z.channel ? "rank" : z.key, z.ptype) || f;
      }
    } catch (e) { /* 读不到就只给「全部」 */ }
    /* 渠道图只出现在月度批次里，期次直接用月度候选 */
    fillSelect($("#pf-cat"), (f.categories || []).slice().sort(), "全部类目");
    fillSelect($("#pf-period"), normPeriods(f.periods || []), "全部期次");
    fillSelect($("#pf-site"), (f.sites || []).slice().sort(), "全部站点");
  }

  async function loadImages() {
    var S = window.SBX || window.SB;
    if (!S) { tip("数据层未就绪，请强刷页面", false); return; }
    var z = zoneOf($("#pf-zone").value);
    var cat = ($("#pf-cat").value || "").trim();
    var per = ($("#pf-period").value || "").trim();
    var site = ($("#pf-site").value || "").trim();
    var btn = $("#pf-load");
    if (btn) { btn.disabled = true; btn.textContent = "读取中…"; }
    tip("正在读取图片…");
    try {
      var rows = [];
      if (z.channel) {
        rows = await S.listRankChannelPics({
          periodType: "month",
          category: cat || undefined,
          periods: per ? [per] : undefined
        });
        rows = (rows || []).filter(function (r) {
          return String(r.channel || "").trim() === z.channel;
        });
      } else {
        rows = await S.listRankItems({
          source: z.key,
          periodType: z.ptype,
          category: cat || undefined,
          periods: per ? [per] : undefined,
          sites: site ? [site] : undefined,
          max: 20000
        });
      }
      if (!rows.length) {
        tip("这个组合下没有图。换个类目 / 期次试试，或先把期次留空。", false);
        if (pool) pool.setImages([]);
        return;
      }
      var imgs = rows.map(function (r) {
        var g = [];
        var p = String(r.period_label || "").trim();
        var c = String(r.category || "").trim();
        if (p) g.push(p);
        if (c) g.push(c);
        return {
          url: String(r.image_url || "").trim(),
          label: String(r.title || "").trim(),
          group: g.join(" · ")
        };
      });
      pool.setImages(imgs, { title: "印花核对池（" + z.label + " · " + imgs.length + " 张）" });
      tip("已读取 " + imgs.length + " 张。点图选择（Shift 连选）→ 标记为印花 / 纯色。", true);
    } catch (e) {
      tip("读取失败：" + ((e && e.message) || "请重试"), false);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "读取图片"; }
    }
  }

  function init() {
    if (inited) return;
    var el = $("#pf-pool");
    if (!el || !window.PrintFlag) return;
    inited = true;

    fillSelect($("#pf-zone"), ZONES.map(function (z) { return { value: z.key, label: z.label }; }));
    try { if (window.PrintFlag && window.PrintFlag.loadFlags) window.PrintFlag.loadFlags(); } catch (e) { /* 忽略 */ }

    pool = window.PrintFlag.mount(el, {
      title: "印花核对池",
      hint: '读出一批图后，<b>点图选择</b>（Shift 连选）、用「全选本页 / 全选本组」批量圈选，'
        + '再点「标记为印花」。人工标记优先于自动判定，前台下次取数即生效。'
    });

    $("#pf-zone").addEventListener("change", function () {
      var z = zoneOf($("#pf-zone").value);
      var pt = $("#pf-ptype");
      if (pt) { pt.value = z.ptype; pt.disabled = true; }
      loadFacets();
    });
    ["#pf-cat", "#pf-period", "#pf-site"].forEach(function (s) {
      var e = $(s);
      if (e) e.addEventListener("change", function () { /* 只改筛选，不自动读（避免误触发全量读取） */ });
    });
    var pt = $("#pf-ptype");
    if (pt) { pt.value = "week"; pt.disabled = true; }
    $("#pf-load").addEventListener("click", loadImages);
    $("#pf-reload").addEventListener("click", function () {
      loadFacets();
      if (pool) pool.refresh();
    });
    loadFacets();
  }

  window.PrintFlagAdmin = { init: init, loadImages: loadImages, loadFacets: loadFacets, ZONES: ZONES };
})();
