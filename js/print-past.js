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
    rhythm: { key: "rhythm", ptype: "month", label: "上新节奏（月份）" },
    /* 20261129R：营销节点榜用的是独立表（event_items / event_batches），
       所以取数不走 SBX 的榜单方法，而是走 window.SBX_EV，期次是「营销节点」。 */
    event:  { key: "event",  ptype: "event", label: "营销节点榜（营销节点）", api: "SBX_EV" }
  };

  /* 本专区该用哪个数据层 */
  function apiOf(z) {
    if (z && z.api === "SBX_EV" && window.SBX_EV) return window.SBX_EV;
    return sb();
  }

  var ST = {};   /* 每个专区一份：{ cat, period, site, busy } */

  function sb() { return window.SBX || window.SB || null; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* 20261129K：期次归一 + 去重 + 排序。
     库里同一周可能有多种写法（W46 / w46 / 第46周 / 46周 / 2026-W46），
     批次表是按原文聚合的，所以下拉里会出现「第46周」和「W46」两条一模一样的东西。
     这里统一成「W46」这种写法（月份原样保留）并合并，查询时数据层会把各种写法一起匹配，不会漏数据。 */
  function normPeriodLabel(v) {
    if (typeof window.normPeriodLabel === "function") return window.normPeriodLabel(v);
    var s = String(v == null ? "" : v).trim();
    var m = s.match(/[Ww]\s*0*(\d{1,2})/);
    var n = m ? parseInt(m[1], 10) : null;
    if (!n) { m = s.match(/第\s*0*(\d{1,2})\s*周/); if (m) n = parseInt(m[1], 10); }
    if (!n) { m = s.match(/^0*(\d{1,2})\s*周$/); if (m) n = parseInt(m[1], 10); }
    if (n >= 1 && n <= 53) return "W" + n;
    return s;
  }

  function weekNo(label) {
    var m = String(label || "").match(/(\d{1,2})/);
    return m ? parseInt(m[1], 10) : 999;
  }

  function normPeriods(list) {
    var seen = {}, out = [];
    (list || []).forEach(function (p) {
      var n = normPeriodLabel(p);
      if (!n || seen[n]) return;
      seen[n] = 1;
      out.push(n);
    });
    /* 周次按周号排序，其余（月份等）按字符串排 */
    out.sort(function (a, b) {
      var aw = /^W\d+$/.test(a), bw = /^W\d+$/.test(b);
      if (aw && bw) return weekNo(a) - weekNo(b);
      if (aw) return -1;
      if (bw) return 1;
      return String(a).localeCompare(String(b));
    });
    return out;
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
    /* 每个专区一个独立池子 + 一个隐藏的启动按钮（避免和「当期导入」的池子互相覆盖）。
       20261129L 修复：核对池的绑定接口要求 host 和 button 同时存在，少了 button 会直接
       返回空、池子根本没建起来 —— 表现就是点「读取并核对」后报「读取失败」。
       这里给一个真实按钮，用 .pp-pool-btn 强制隐藏（!important，防止被池子控件改回可见）。 */
    var hostId = "past-pool-" + key;
    var host = document.getElementById(hostId);
    if (!host) {
      host = document.createElement("div");
      host.id = hostId;
      host.className = "pf-host";
      host.style.display = "none";
      document.body.appendChild(host);
    }
    var btnId = hostId + "-launch";
    var btn = document.getElementById(btnId);
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.id = btnId;
      btn.className = "pp-pool-btn";
      document.body.appendChild(btn);
    }
    return { host: host, btn: btn };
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
    var z = ZONES[key], st = ST[key], S = apiOf(z);
    var _fac = (z.api === "SBX_EV") ? (S && typeof S.eventFacets === "function") : (S && typeof S.rankFacetsBySource === "function");
    if (!_fac) { msg(el, "数据层未就绪，请强刷页面后重试", false); return; }
    msg(el, "正在读取类目 / 期次…");
    try {
      /* 20261204D：节点榜的类目 / 节点清单也按尺码取（标码、大码各一套，别把标码类目带进大码） */
      var f = (z.api === "SBX_EV")
        ? (await S.eventFacets(z.ptype, st.size || "standard") || {})
        : (await S.rankFacetsBySource(z.key, z.ptype) || {});
      st.cats = (f.categories || []).slice().sort();
      /* 20261129R：节点名原样（黑五 / 2026双11 都是人写的名字，不能归一成「第N周」） */
      st.periods = (z.ptype === "event")
        ? (f.periods || []).slice().filter(function (v, i, a) { return v && a.indexOf(v) === i; })
        : normPeriods(f.periods || []);
      st.sites = (f.sites || []).slice().sort();
      fill(el.querySelector(".pp-cat"), st.cats, "全部类目", st.cat);
      fill(el.querySelector(".pp-period"), st.periods, z.ptype === "event" ? "全部节点" : "全部期次", st.period);
      fill(el.querySelector(".pp-site"), st.sites, "全部站点", st.site);
      var szTail = (z.api === "SBX_EV") ? ("（" + (st.size === "plus" ? "大码" : st.size === "" ? "标码+大码" : "标码") + "）") : "";
      msg(el, "可选 " + st.cats.length + " 个类目 · " + st.periods.length + " 个" + (z.ptype === "event" ? "节点" : "期次") + "；留空＝全部" + szTail, true);
    } catch (e) {
      msg(el, "类目 / " + (z.ptype === "event" ? "节点" : "期次") + "读取失败，请重试", false);
    }
  }

  async function doLoad(key, el) {
    var st = ST[key], z = ZONES[key], S = apiOf(z);
    if (st.busy) return;
    var _has = (z.api === "SBX_EV") ? (S && typeof S.listEventItems === "function") : (S && typeof S.listRankItems === "function");
    if (!_has) { msg(el, "数据层未就绪，请强刷页面后重试", false); return; }
    if (!window.PrintFlag || typeof window.PrintFlag.bindImportPool !== "function") {
      msg(el, "核对池未就绪，请强刷页面后重试", false); return;
    }
    st.cat = (el.querySelector(".pp-cat").value || "").trim();
    st.period = (el.querySelector(".pp-period").value || "").trim();
    st.site = (el.querySelector(".pp-site").value || "").trim();
    /* 20261204D：尺码筛选（只有营销节点榜有这套）—— 空 = 标码 + 大码一起读 */
    var _szSel = el.querySelector(".pp-size");
    st.size = (z.api === "SBX_EV" && _szSel) ? String(_szSel.value) : "";
    if (st.size === "plus") {
      var _ready = null;
      try { if (S && typeof S.sizeColumnReady === "function") _ready = await S.sizeColumnReady(); } catch (e) { _ready = null; }
      if (_ready && _ready.items === false) {
        msg(el, "大码暂不可用：数据库还没执行尺码补丁（sql/patch_20261204A_size_type.sql），执行之前大码按空数据处理", false);
        return;
      }
    }

    var btn = el.querySelector(".pp-load");
    st.busy = true;
    if (btn) { btn.disabled = true; btn.textContent = "读取中…"; }
    msg(el, "正在读取这一批图…");

    /* 20261129N：先按「专区 + 类目 + 期次 + 站点」完整条件读；
       若这次查询本身报错（库缺 source 列、站点列写法不一致等），
       退一步去掉专区/站点条件再读一次 —— 峰值场景下宁可多带出一些图，
       也比整块报错、一张都看不到要好。 */
    async function query(useSource, useSite) {
      var fn = (z.api === "SBX_EV") ? S.listEventItems : S.listRankItems;
      return await fn.call(S, {
        source: useSource ? z.key : undefined,
        periodType: z.ptype,
        category: st.cat || undefined,
        periods: st.period ? [st.period] : undefined,
        sites: (useSite && st.site) ? [st.site] : undefined,
        /* 20261204D：尺码筛选（节点榜独有）。空 = 两套一起读；其余只读那一套 */
        sizeType: (z.api === "SBX_EV" && st.size) ? st.size : undefined,
        max: 20000
      });
    }

    try {
      var rows, degraded = "";
      try {
        rows = await query(true, true);
      } catch (e1) {
        try {
          rows = await query(false, true);
          degraded = "（已忽略专区过滤重试）";
        } catch (e2) {
          try {
            rows = await query(false, false);
            degraded = "（已忽略专区与站点过滤重试）";
          } catch (e3) {
            throw e2 || e3;
          }
        }
      }
      rows = (rows || []).filter(function (r) { return r && r.image_url; });
      if (!rows.length) {
        var tip = (z.api === "SBX_EV" && st.size === "plus")
          ? "大码下这个组合没有图（大码要单独导过才有；标码的图不会算进大码）。可换「标码 + 大码」，或把类目 / 节点 / 站点留空再试。"
          : "这个组合下没有图。试试把类目 / " + (z.ptype === "event" ? "节点" : "期次") + " / 站点留空，或确认这一次确实传过。";
        msg(el, tip, false);
        return;
      }
      var p = poolFor(key);
      var rec = window.PrintFlag.bindImportPool({
        host: p.host, button: p.btn, rows: rows, autoOpen: false, per: 120
      });
      if (!rec) { msg(el, "核对池未建起来，请强刷页面后重试", false); return; }
      window.PrintFlag.openImportPool(p.host.id);
      msg(el, "已读出 " + rows.length + " 张" + degraded + "，已弹出核对窗口（关掉后点「圈出印花款」可再打开）", true);
    } catch (e) {
      /* 出错把真正的原因写出来，别再只说「读取失败」——那样没法判断是数据问题还是页面问题 */
      var why = (e && (e.message || e.hint || e.details)) || "";
      msg(el, "读取失败：" + (why ? String(why).slice(0, 160) : "请重试"), false);
    } finally {
      st.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = "读取并核对"; }
    }
  }

  function mount(key, el) {
    if (!el || el.getAttribute("data-mounted") === "1") return;
    el.setAttribute("data-mounted", "1");
    ST[key] = { cat: "", period: "", site: "", size: "standard", busy: false, cats: [], periods: [], sites: [] };
    var z = ZONES[key];

    /* 20261204D：营销节点榜的往期补标要能按「标码 / 大码」筛（两套数据、两套类目都要分家） */
    var sizeSel = (z.api === "SBX_EV")
      ? ('<label>尺码<select class="pp-size">' +
           '<option value="standard" selected>标码</option>' +
           '<option value="plus">大码</option>' +
           '<option value="">标码 + 大码</option>' +
         '</select></label>')
      : "";

    el.innerHTML =
      '<div class="pp-card">' +
        '<div class="pp-card-head">' +
          '<b>印花补标 · 往期</b>' +
          '<span class="pp-ver">v20261204D</span>' +
          '<span class="pp-card-sub">' + esc(z.label) + '：按类目 / ' + (z.ptype === "event" ? "节点" : "期次") + '把<b>以前传过的表</b>读出来，逐张勾「是不是印花」，不用重传表格</span>' +
        '</div>' +
        '<div class="pp-card-row">' +
          sizeSel +
          '<label>类目<select class="pp-cat"><option value="">全部类目</option></select></label>' +
          '<label>' + (z.ptype === "event" ? "节点" : "期次") + '<select class="pp-period"><option value="">' + (z.ptype === "event" ? "全部节点" : "全部期次") + '</option></select></label>' +
          '<label>站点<select class="pp-site"><option value="">全部站点</option></select></label>' +
          '<button type="button" class="btn-primary small pp-load">读取并核对</button>' +
          '<span class="pp-msg"></span>' +
        '</div>' +
      '</div>';

    var szEl = el.querySelector(".pp-size");
    if (szEl) {
      szEl.addEventListener("change", function () {
        /* 换尺码 = 换一整套类目 / 节点：先清掉旧选择，再重新拉清单，防止拿标码的类目去查大码 */
        ST[key].size = String(szEl.value || "standard");
        ST[key].cat = "";
        ST[key].period = "";
        loadFacets(key, el);
      });
    }

    el.querySelector(".pp-load").addEventListener("click", function () { doLoad(key, el); });
    loadFacets(key, el);
  }

  function boot() {
    mount("rank", document.getElementById("rank-past-inline"));
    mount("rhythm", document.getElementById("rm-past-inline"));
    mount("event", document.getElementById("ev-past-inline"));
    /* 切到面板时刷新一次清单（新传的表会多出新期次） */
    document.addEventListener("click", function (e) {
      var n = e.target && e.target.closest ? e.target.closest(".nav-item") : null;
      if (!n) return;
      var t = n.getAttribute("data-target");
      if (t === "rank-card") loadFacets("rank", document.getElementById("rank-past-inline"));
      if (t === "rhythm-card") loadFacets("rhythm", document.getElementById("rm-past-inline"));
      if (t === "event-card") loadFacets("event", document.getElementById("ev-past-inline"));
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else setTimeout(boot, 0);

  window.PrintPast = { mount: mount, load: doLoad };
})();
