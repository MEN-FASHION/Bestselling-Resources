/* ============================================================================
 * 20261129G · 往期补标（趋势上升榜 / 上新节奏 面板内直接按类目 + 期次选图）
 * ----------------------------------------------------------------------------
 * 用户诉求：以前传过的表（往期周次 / 月份）也要能像刚导入那样——
 *   选类目 + 期次 → 一张张看图 → 标记是不是印花。
 * 这里给两个面板各挂一个「往期补标」按钮：先弹出筛选小窗（类目 / 期次 / 站点），
 * 读取库里已有批次，再把图摆进同一个印花核对池（自动弹出）。
 *
 * 数据来源与「印花补标」面板一致：rank_batches / rank_items，不改任何表。
 * 标记走 site_settings.frontend_dims.print_flags（图片地址 → 1/0），与当期共用同一份。
 * ==========================================================================*/
(function () {
  "use strict";

  var $ = function (s, r) { return (r || document).querySelector(s); };

  var ZONES = {
    rank: { key: "rank", label: "趋势上升榜 · 周次", ptype: "week" },
    rhythm: { key: "rhythm", label: "上新节奏 · 月份", ptype: "month" }
  };

  var ov = null, cur = null, busy = false;

  function sb() { return window.SBX || window.SB || null; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fillSel(sel, list, allLabel) {
    if (!sel) return;
    var html = allLabel == null ? "" : '<option value="">' + esc(allLabel) + "</option>";
    (list || []).forEach(function (v) { html += '<option value="' + esc(v) + '">' + esc(v) + "</option>"; });
    sel.innerHTML = html;
    sel.value = "";
  }

  function buildPicker() {
    if (ov) return ov;
    ov = document.createElement("div");
    ov.className = "pf-mask";
    ov.innerHTML =
      '<div class="pf-modal pp-modal" role="dialog" aria-modal="true">' +
        '<div class="pf-modal-head">' +
          '<b class="pf-modal-title">往期补标 · 按类目 / 期次选图</b>' +
          '<span class="pf-modal-act"><button type="button" class="btn-ghost small pp-close">关闭 ✕</button></span>' +
        '</div>' +
        '<div class="pf-modal-body pp-body">' +
          '<p class="pf-hint" style="margin-top:0">' +
            '读的是<b>以前传过的表</b>（库里已有的批次），挑<b>类目 + 期次</b>把这一批图摆出来，' +
            '逐张点选 → 标记为印花。<b>标记按图片地址存</b>，与当期共用一份，标完前台立即按新结论。' +
          '</p>' +
          '<div class="pp-filters">' +
            '<label>专区<input class="pp-zone" type="text" readonly></label>' +
            '<label>类目<select class="pp-cat"></select></label>' +
            '<label>期次<select class="pp-period"></select></label>' +
            '<label>站点<select class="pp-site"></select></label>' +
          '</div>' +
          '<div class="pp-tip"></div>' +
          '<div class="pp-act">' +
            '<button type="button" class="btn-primary pp-load">读取图片并核对</button>' +
            '<span class="pp-hinttxt">类目 / 期次 / 站点都可以留空＝全部</span>' +
            '<button type="button" class="btn-ghost small pf-goto-printflag" style="margin-left:auto">P / S / T 专区补标</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(ov);
    ov.addEventListener("click", function (e) { if (e.target === ov) closePicker(); });
    $(".pp-close", ov).addEventListener("click", closePicker);
    $(".pp-load", ov).addEventListener("click", doLoad);
    return ov;
  }

  function closePicker() { if (ov) ov.style.display = "none"; }

  function tip(msg, good) {
    var el = ov && $(".pp-tip", ov);
    if (!el) return;
    el.textContent = msg || "";
    el.style.color = good === true ? "#1f7a4d" : good === false ? "#b32d2d" : "#8a8474";
  }

  async function loadFacets() {
    var S = sb();
    if (!S || typeof S.rankFacetsBySource !== "function") { tip("数据层未就绪，请强刷页面后重试", false); return; }
    tip("正在读取类目 / 期次清单…");
    try {
      var f = await S.rankFacetsBySource(cur.key, cur.ptype) || {};
      fillSel($(".pp-cat", ov), (f.categories || []).slice().sort(), "全部类目");
      fillSel($(".pp-period", ov), (f.periods || []).slice().sort(), "全部期次");
      fillSel($(".pp-site", ov), (f.sites || []).slice().sort(), "全部站点");
      tip("共 " + (f.categories || []).length + " 个类目 · " + (f.periods || []).length + " 个期次，选好后点「读取图片并核对」。", true);
    } catch (e) {
      tip("类目 / 期次读取失败，请重试", false);
    }
  }

  function poolHost() {
    var host = document.getElementById("pp-pool");
    if (!host) {
      host = document.createElement("div");
      host.id = "pp-pool";
      host.className = "pf-host";
      host.style.display = "none";
      document.body.appendChild(host);
    }
    var btn = document.getElementById("pp-pool-open");
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.id = "pp-pool-open";
      btn.style.display = "none";
      document.body.appendChild(btn);
    }
    return host;
  }

  function showPool(rows) {
    var host = poolHost();
    var btn = document.getElementById("pp-pool-open");
    var imgs = (rows || []).map(function (r) {
      var p = String(r.period_label || "").trim();
      var c = String(r.category || "").trim();
      return {
        image_url: String(r.image_url || "").trim(),
        title: String(r.title || "").trim(),
        period: p,
        category: c
      };
    }).filter(function (x) { return x.image_url; });

    if (!imgs.length) return 0;
    window.PrintFlag.bindImportPool({ host: host, button: btn, rows: imgs, autoOpen: false, per: 120 });
    /* 同样的图重复读时 autoOpen 不会触发，这里显式打开一次 */
    if (window.PrintFlag.openImportPool) window.PrintFlag.openImportPool("pp-pool");
    return imgs.length;
  }

  async function doLoad() {
    if (busy) return;
    var S = sb();
    if (!S || typeof S.listRankItems !== "function") { tip("数据层未就绪，请强刷页面后重试", false); return; }
    var cat = ($(".pp-cat", ov).value || "").trim();
    var per = ($(".pp-period", ov).value || "").trim();
    var site = ($(".pp-site", ov).value || "").trim();
    var btn = $(".pp-load", ov);
    busy = true;
    if (btn) { btn.disabled = true; btn.textContent = "读取中…"; }
    tip("正在读取这一批图…");
    try {
      var rows = await S.listRankItems({
        source: cur.key,
        periodType: cur.ptype,
        category: cat || undefined,
        periods: per ? [per] : undefined,
        sites: site ? [site] : undefined,
        max: 20000
      });
      rows = (rows || []).filter(function (r) { return r && r.image_url; });
      if (!rows.length) {
        tip("这个组合下没有图。试试把类目 / 期次 / 站点留空，或确认这一期确实传过。", false);
        return;
      }
      closePicker();
      var n = showPool(rows);
      if (!n) tip("这批没有可用的图片地址", false);
    } catch (e) {
      tip("读取失败，请重试", false);
    } finally {
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = "读取图片并核对"; }
    }
  }

  function open(zoneKey) {
    cur = ZONES[zoneKey] || ZONES.rank;
    buildPicker();
    var z = $(".pp-zone", ov);
    if (z) z.value = cur.label;
    ov.style.display = "flex";
    loadFacets();
  }

  document.addEventListener("click", function (e) {
    var t = e.target;
    var b = t && t.closest ? t.closest(".pp-open") : null;
    if (!b) return;
    if (e.preventDefault) e.preventDefault();
    open(b.getAttribute("data-zone") || "rank");
  });

  window.PrintPast = { open: open };
})();
