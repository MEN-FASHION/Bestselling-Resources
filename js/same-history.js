/* 20261223D · 同款 / 相似款「跨期记录」面板（灯箱左侧）
   ────────────────────────────────────────────────────────────
   三个专区（趋势上升榜 / 上新节奏 / 营销节点榜）共用这一份。
   数据来自 SB / SBX_EV 的 listRankItemHistory：按 image_url（同款）与 title（相似款）
   把这一款在其它周次 / 月份 / 营销节点里的出现记录全部捞回来，按期次归并后列在左侧。
   同款 / 相似款的判定与「同款归并」的那套前缀归一保持同一口径（imgKey）。 */
(function () {
  "use strict";
  if (window.SameHistory) return;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* 与列表的「同款」判定同一口径：去掉 ?width= / _400x400 之类的无损后缀再比 */
  function imgKey(u) {
    var t = String(u == null ? "" : u).trim();
    if (!t) return "";
    t = t.split("#")[0].split("?")[0];
    t = t.replace(/^https?:\/\//i, "");
    t = t.replace(/_\d+x\d+(?=\.|$)/i, "");
    t = t.replace(/(@|!)\d+[wx]\d*$/i, "");
    t = t.replace(/(\.(?:jpe?g|png|webp|gif))_\d+$/i, "$1");
    return t.toLowerCase();
  }
  function titleKey(t) {
    var s = String(t == null ? "" : t).trim().toLowerCase().replace(/\s+/g, " ");
    return s.length >= 4 ? s : "";
  }
  function siteZh(s) {
    var m = { us: "美国", uk: "英国", de: "德国", fr: "法国", it: "意大利", es: "西班牙",
      ca: "加拿大", au: "澳大利亚", mx: "墨西哥", jp: "日本", nl: "荷兰", be: "比利时",
      se: "瑞典", pl: "波兰", pt: "葡萄牙", br: "巴西", lots: "全站点" };
    return m[String(s || "").toLowerCase()] || String(s || "");
  }

  function shell(host, inner) {
    host.innerHTML = '<div class="rk-hist-hd"><span class="rk-hist-mark">◷</span>跨期记录'
      + '<span class="rk-hist-hint">同款 / 相似款</span></div>'
      + '<div class="rk-hist-body">' + inner + "</div>";
  }

  /* host: 面板容器；opts: url / title / table / source / sizeType / periodLabel / onPick(url) */
  async function mount(host, opts) {
    if (!host) return [];
    var o = opts || {};
    var api = (o.table === "event_items" && window.SBX_EV) ? window.SBX_EV : window.SB;
    var curKey = imgKey(o.url), curTitle = titleKey(o.title);
    shell(host, '<div class="rk-hist-empty">正在查其它期次…</div>');
    if (!api || typeof api.listRankItemHistory !== "function") {
      shell(host, '<div class="rk-hist-empty">暂不支持跨期查询</div>');
      return [];
    }

    var rows = [];
    try {
      rows = await api.listRankItemHistory({
        table: o.table || "rank_items",
        imageUrl: o.url || "",
        title: o.title || "",
        source: o.source || "",
        sizeType: o.sizeType || ""
      });
    } catch (e) { rows = []; }

    /* 按期次归并：一期一行，同款优先 */
    var map = {}, order = [];
    (rows || []).forEach(function (r) {
      var p = String(r.period_label == null ? "" : r.period_label).trim() || "未标注期次";
      var g = map[p];
      if (!g) { g = map[p] = { label: p, same: false, similar: false, sites: {}, n: 0, url: r.image_url || "", lastId: 0 }; order.push(p); }
      var isSame = curKey && imgKey(r.image_url) === curKey;
      var tk = titleKey(r.title);
      var isSim = (!isSame) && curTitle && tk && tk === curTitle;
      if (isSame) { g.same = true; g.url = r.image_url || g.url; }
      else if (isSim) g.similar = true;
      var st = String(r.site || "").trim();
      if (st) g.sites[st] = 1;
      g.n++;
      var id = Number(r.id) || 0;
      if (id > g.lastId) { g.lastId = id; if (!g.url) g.url = r.image_url || ""; }
    });

    var list = order.map(function (k) { return map[k]; })
      .filter(function (g) { return g.same || g.similar; })
      .sort(function (a, b) { return b.lastId - a.lastId; });

    if (!list.length) {
      shell(host, '<div class="rk-hist-empty">其它期次里没有找到同款 / 相似款</div>');
      return list;
    }

    var sum = list.filter(function (g) { return g.same; }).length;
    var html = '<div class="rk-hist-sum">共出现 <b>' + list.length + "</b> 个期次"
      + (sum ? '，其中 <b>' + sum + "</b> 期是同款" : "") + "</div>";
    html += '<div class="rk-hist-list">';
    list.forEach(function (g, i) {
      var isCur = o.periodLabel && String(g.label) === String(o.periodLabel);
      var sites = Object.keys(g.sites).map(siteZh).join(" / ");
      html += '<button type="button" class="rk-hist-row' + (isCur ? " is-cur" : "") + '" data-i="' + i + '"'
        + ' data-url="' + esc(g.url) + '">'
        +   '<span class="rk-hist-th">'
        +     (g.url ? '<img src="' + esc(g.url) + '" alt="" loading="lazy">' : "")
        +   "</span>"
        +   '<span class="rk-hist-info">'
        +     '<span class="rk-hist-p">' + esc(g.label)
        +       (g.same ? '<i class="rk-hist-tag is-same">同款</i>' : '<i class="rk-hist-tag is-sim">相似款</i>')
        +       (isCur ? '<i class="rk-hist-tag is-cur">本期</i>' : "")
        +     "</span>"
        +     '<span class="rk-hist-m">' + esc(sites || "—") + (g.n > 1 ? " · " + g.n + " 条" : "") + "</span>"
        +   "</span>"
        + "</button>";
    });
    html += "</div>";
    shell(host, html);

    var box = host.querySelector(".rk-hist-list");
    if (box) {
      box.onclick = function (e) {
        var btn = e.target && e.target.closest ? e.target.closest(".rk-hist-row") : null;
        if (!btn) return;
        var u = btn.getAttribute("data-url");
        if (u && typeof o.onPick === "function") o.onPick(u);
      };
    }
    return list;
  }

  window.SameHistory = { mount: mount, imgKey: imgKey };
})();
