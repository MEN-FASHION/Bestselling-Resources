/* ============================================================================
 * 20261129H · 面板内嵌「印花补标（往期）」
 * ----------------------------------------------------------------------------
 * 用户诉求：往期（以前传过的表）也要能像刚导入那样按类目 + 期次选图打印花，
 * 并且这个「印花补标」要直接长在「趋势上升榜」和「上新节奏」面板里，不跳别处。
 *
 * 做法：在这两个面板的导入按钮下方各内嵌一块卡片（类目 / 期次 / 站点 + 读取并核对），
 * 读的是库里已有批次（rank_batches / rank_items），读到的图直接摆进同一个印花核对池，
 * 顶部固定、只有图片滚动，标记口径与当期完全一致。
 * 标记存 site_settings.frontend_dims.print_flags（图片地址 → 1/0），与当期共用一份。
 * ==========================================================================*/
(function () {
  "use strict";

  var ZONES = {
    rank:   { key: "rank",   ptype: "week",  label: "趋势上升榜（周次）" },
    rhythm: { key: "rhythm", ptype: "month", label: "上新节奏（月份）" }
  };

  var ST = {};   /* 每个专区一份：{ cat, period, site, busy } */

  function sb() { return window.SBX || window.SB || null; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function opt(list, allLabel, cur) {
    var html = allLabel == null ? "" : '<option value="">' + esc(allLabel) + "</option>";
    (list || []).forEach(function (v) {
      var s = String(v);
      html += '<option value="' + esc(s) + '"' + (s === cur ? " selected" : "") + ">" + esc(s) + "</option>";
    });
    return html;
  }

  function poolFor(key) {
    /* 每个专区一个独立池子 + 一个隐藏的启动按钮，避免和「当期导入」的池子互相覆盖 */
    var hostId = "past-pool-" + key;
    var host = document.getElementById(hostId);
    if (!host) {
      host = document.createElement("div");
      host.id = hostId;
      host.className = "pf-host";
      host.style.display = "none";
      document.body.appendChild(host);
    }
    /* 不传 button：这个池子只靠「读取并核对」自动弹出，
       传了隐藏按钮反而会被池子控件改成可见、飘在页面最下面 */
    return { host: host };
  }

  function msg(el, text, good) {
    var m = el.querySelector(".pp-msg");
    if (!m) return;
    m.textContent = text || "";
    m.className = "pp-msg" + (good === true ? " is-ok" : good === false ? " is-bad" : "");
  }

  function fill(sel, list, allLabel, cur) {
    if (!sel) return;
    sel.innerHTML = opt(list, allLabel, cur || "");
    if (cur) sel.value = cur;
  }

  async function loadFacets(key, el) {
    var S = sb(), z = ZONES[key], st = ST[key];
    if (!S || typeof S.rankFacetsBySource !== "function") { msg(el, "数据层未就绪，请强刷页面后重试", false); return; }
    msg(el, "正在读取类目 / 期次…");
    try {
      var f = await S.rankFacetsBySource(z.key, z.ptype) || {};
      st.cats = (f.categories || []).slice().sort();
      st.periods = (f.periods || []).slice().sort();
      st.sites = (f.sites || []).slice().sort();
      fill(el.querySelector(".pp-cat"), st.cats, "全部类目", st.cat);
      fill(el.querySelector(".pp-period"), st.periods, "全部期次", st.period);
      fill(el.querySelector(".pp-site"), st.sites, "全部站点", st.site);
      msg(el, "可选 " + st.cats.length + " 个类目 · " + st.periods.length + " 个期次；留空＝全部", true);
    } catch (e) {
      msg(el, "类目 / 期次读取失败，请重试", false);
    }
  }

  async function doLoad(key, el) {
    var st = ST[key], z = ZONES[key], S = sb();
    if (st.busy) return;
    if (!S || typeof S.listRankItems !== "function") { msg(el, "数据层未就绪，请强刷页面后重试", false); return; }
    if (!window.PrintFlag || typeof window.PrintFlag.bindImportPool !== "function") {
      msg(el, "核对池未就绪，请强刷页面后重试", false); return;
    }
    st.cat = (el.querySelector(".pp-cat").value || "").trim();
    st.period = (el.querySelector(".pp-period").value || "").trim();
    st.site = (el.querySelector(".pp-site").value || "").trim();

    var btn = el.querySelector(".pp-load");
    st.busy = true;
    if (btn) { btn.disabled = true; btn.textContent = "读取中…"; }
    msg(el, "正在读取这一批图…");
    try {
      var rows = await S.listRankItems({
        source: z.key,
        periodType: z.ptype,
        category: st.cat || undefined,
        periods: st.period ? [st.period] : undefined,
        sites: st.site ? [st.site] : undefined,
        max: 20000
      });
      rows = (rows || []).filter(function (r) { return r && r.image_url; });
      if (!rows.length) {
        msg(el, "这个组合下没有图。试试把类目 / 期次 / 站点留空，或确认这一期确实传过。", false);
        return;
      }
      var p = poolFor(key);
      /* 同一批地址重复读取时 autoOpen 不会再触发，这里显式打开一次 */
      window.PrintFlag.bindImportPool({ host: p.host, rows: rows, autoOpen: false, per: 120 });
      window.PrintFlag.openImportPool(p.host.id);
      msg(el, "已读出 " + rows.length + " 张，已弹出核对窗口（关掉后点「圈出印花款」可再打开）", true);
    } catch (e) {
      msg(el, "读取失败，请重试", false);
    } finally {
      st.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = "读取并核对"; }
    }
  }

  function mount(key, el) {
    if (!el || el.getAttribute("data-mounted") === "1") return;
    el.setAttribute("data-mounted", "1");
    ST[key] = { cat: "", period: "", site: "", busy: false, cats: [], periods: [], sites: [] };
    var z = ZONES[key];

    el.innerHTML =
      '<div class="pp-card">' +
        '<div class="pp-card-head">' +
          '<b>印花补标 · 往期</b>' +
          '<span class="pp-card-sub">' + esc(z.label) + '：按类目 / 期次把<b>以前传过的表</b>读出来，逐张勾「是不是印花」，不用重传表格</span>' +
        '</div>' +
        '<div class="pp-card-row">' +
          '<label>类目<select class="pp-cat"><option value="">全部类目</option></select></label>' +
          '<label>期次<select class="pp-period"><option value="">全部期次</option></select></label>' +
          '<label>站点<select class="pp-site"><option value="">全部站点</option></select></label>' +
          '<button type="button" class="btn-primary small pp-load">读取并核对</button>' +
          '<span class="pp-msg"></span>' +
        '</div>' +
      '</div>';

    el.querySelector(".pp-load").addEventListener("click", function () { doLoad(key, el); });
    loadFacets(key, el);
  }

  function boot() {
    mount("rank", document.getElementById("rank-past-inline"));
    mount("rhythm", document.getElementById("rm-past-inline"));
    /* 切到面板时刷新一次清单（新传的表会多出新期次） */
    document.addEventListener("click", function (e) {
      var n = e.target && e.target.closest ? e.target.closest(".nav-item") : null;
      if (!n) return;
      var t = n.getAttribute("data-target");
      if (t === "rank-card") loadFacets("rank", document.getElementById("rank-past-inline"));
      if (t === "rhythm-card") loadFacets("rhythm", document.getElementById("rm-past-inline"));
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else setTimeout(boot, 0);

  window.PrintPast = { mount: mount, load: doLoad };
})();
