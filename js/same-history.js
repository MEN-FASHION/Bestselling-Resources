/* 20261223E · 同款 / 相似款「跨期记录」面板（灯箱最左侧，分两列）
   ────────────────────────────────────────────────────────────
   两个专区口径一致（趋势上升榜 / 上新节奏 / 营销节点榜共用这份）：
   · 同款列：同一款商品，同色或不同色都算同款
             —— 图片地址（归一后）相同，或标题去掉颜色 / 尺码 / 包装 / 背景词后是同一款
   · 相似款列：整体款式、材质相近就行，不管背景、不管颜色
             —— 同叶子类目下标题核心词重合度达到「像」的阈值（低于同款线）
   判定都靠这四项：图片地址、标题词元、叶子类目、期次。
   ──────────────────────────────────────────────────────────── */
(function () {
  "use strict";
  if (window.SameHistory) return;

  /* 同款 / 相似款的两道阈值：>= 同款线＝同款；>= 相似线 且 < 同款线＝相似款 */
  var SAME_LINE = 0.80;
  var SIM_LINE = 0.42;

  /* 比「同款」时忽略的词：颜色、尺码、数量包装（同款不同色就靠去掉它们才认得出来） */
  var COLOR_WORDS = ("black white red blue green grey gray brown beige khaki pink purple yellow orange navy "
    + "cream ivory coffee apricot wine rose burgundy tan camel olive teal mint lavender maroon khaki "
    + "dark light deep pale bright royal army multicolor colorful multi color "
    + "黑 白 红 蓝 绿 灰 棕 米 卡其 粉 紫 黄 橙 藏青 酒红 杏 咖 浅 深 拼色 彩色").split(/\s+/);
  var SIZE_WORDS = ("size s m l xl xxl xxxl xs xxs 2xl 3xl 4xl 5xl plus petite regular tall "
    + "small medium large extra oversized slim loose "
    + "码 大码 中码 小码 加大 宽松 修身 加肥").split(/\s+/);
  var PACK_WORDS = ("pack pcs piece pieces set lot new 2024 2025 2026 1 2 3 4 5 6 8 10 12 20 "
    + "件 套 装 新 款").split(/\s+/);
  /* 背景 / 拍摄相关的词两边都不参与比较（用户要求：不用管背景） */
  var BG_WORDS = ("background bg model models wear wearing studio shot photo photos picture pictures image images "
    + "white plain simple isolated display show showing high quality hd hq "
    + "背景 模特 拍摄 实拍 白底 平铺 展示 图").split(/\s+/);

  var STOP_SAME = toSet(COLOR_WORDS.concat(SIZE_WORDS, PACK_WORDS, BG_WORDS));
  var STOP_SIM = toSet(BG_WORDS.concat(PACK_WORDS));
  var COLOR_SET = toSet(COLOR_WORDS);

  function toSet(arr) { var o = {}; arr.forEach(function (w) { o[w] = 1; }); return o; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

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

  /* 标题 → 词元数组（英文按词、中文按 2 字滑窗太碎，这里中文整体保留成一个词元） */
  function tokens(t) {
    var s = String(t == null ? "" : t).toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, " ")
      .replace(/\s+/g, " ").trim();
    if (!s) return [];
    var parts = s.split(" ");
    var out = [];
    parts.forEach(function (p) {
      if (!p) return;
      if (/^[0-9]+$/.test(p)) return;                  /* 纯数字当尺寸 / 包装，直接丢 */
      if (/^[a-z]$/.test(p)) return;                   /* 单字母＝尺码 */
      out.push(p);
    });
    return out;
  }
  function core(t, stop) {
    var o = {}, arr = [];
    tokens(t).forEach(function (w) {
      if (stop[w]) return;
      if (!o[w]) { o[w] = 1; arr.push(w); }
    });
    return arr;
  }
  /* 带权重的重合度：重合词 / 并集；完全一样给 1 */
  function jaccard(a, b) {
    if (!a.length || !b.length) return 0;
    var sa = {}, sb = {}, i, inter = 0;
    for (i = 0; i < a.length; i++) sa[a[i]] = 1;
    for (i = 0; i < b.length; i++) sb[b[i]] = 1;
    for (var k in sa) if (sb[k]) inter++;
    var union = 0;
    for (k in sa) union++;
    for (k in sb) if (!sa[k]) union++;
    return union ? inter / union : 0;
  }
  function colorTokens(t) {
    var o = {}, arr = [];
    tokens(t).forEach(function (w) { if (COLOR_SET[w] && !o[w]) { o[w] = 1; arr.push(w); } });
    return arr;
  }
  function siteZh(s) {
    var m = { us: "美国", uk: "英国", de: "德国", fr: "法国", it: "意大利", es: "西班牙",
      ca: "加拿大", au: "澳大利亚", mx: "墨西哥", jp: "日本", nl: "荷兰", be: "比利时",
      se: "瑞典", pl: "波兰", pt: "葡萄牙", br: "巴西", lots: "全站点" };
    return m[String(s || "").toLowerCase()] || String(s || "");
  }

  /* 判定一条历史记录与当前款的关系：{ kind: "same" | "sim", pct } */
  function judge(cur, row) {
    var curImg = cur.imgKey, rowImg = imgKey(row.image_url);
    if (curImg && rowImg && curImg === rowImg) {
      return { kind: "same", pct: 1, colorTag: "同色" };
    }
    var j = jaccard(cur.core, row.core);
    if (j >= SAME_LINE) {
      return { kind: "same", pct: j, colorTag: sameColor(cur.color, row.color) ? "同色" : "异色" };
    }
    if (j >= SIM_LINE) return { kind: "sim", pct: j, colorTag: "" };
    return null;
  }
  function sameColor(a, b) {
    if (!a.length || !b.length) return true;          /* 两边都没写颜色，按同色看 */
    for (var i = 0; i < a.length; i++) if (b.indexOf(a[i]) >= 0) return true;
    return false;
  }

  function shell(host, inner) {
    host.innerHTML = '<div class="rk-hist-hd"><span class="rk-hist-mark">◷</span>跨期记录'
      + '<span class="rk-hist-hint">同款 / 相似款</span></div>'
      + '<div class="rk-hist-body">' + inner + "</div>";
  }

  /* host: 面板容器；opts: url / title / category / table / source / sizeType / periodLabel / onPick(url) */
  async function mount(host, opts) {
    if (!host) return { same: [], similar: [] };
    var o = opts || {};
    var api = (o.table === "event_items" && window.SBX_EV) ? window.SBX_EV : window.SB;
    var cur = {
      imgKey: imgKey(o.url),
      title: String(o.title == null ? "" : o.title),
      category: String(o.category == null ? "" : o.category).trim(),
    };
    cur.core = core(cur.title, STOP_SAME);
    cur.color = colorTokens(cur.title);
    cur.coreSim = core(cur.title, STOP_SIM);

    shell(host, '<div class="rk-hist-empty">正在查其它期次…</div>');
    if (!api || typeof api.listRankItemHistory !== "function") {
      shell(host, '<div class="rk-hist-empty">暂不支持跨期查询</div>');
      return { same: [], similar: [] };
    }

    var rows = [];
    try {
      rows = await api.listRankItemHistory({
        table: o.table || "rank_items",
        imageUrl: o.url || "",
        title: o.title || "",
        category: cur.category,
        source: o.source || "",
        sizeType: o.sizeType || ""
      });
    } catch (e) { rows = []; }

    /* 每条候选定成同款 / 相似款，分别按期次归并（一期一行） */
    var buckets = { same: {}, sim: {} }, orders = { same: [], sim: [] };
    (rows || []).forEach(function (r) {
      if (!r) return;
      var rowCore = core(r.title, STOP_SAME);
      var rowCoreSim = core(r.title, STOP_SIM);
      var rowColor = colorTokens(r.title);
      /* 同叶子类目才允许「看标题像」；不同类目 / 类目缺失时只认图片完全相同 */
      var sameCat = !cur.category || !r.leaf_category || cur.category === r.leaf_category;
      var kind = "", pct = 0, colorTag = "";
      if (cur.imgKey && imgKey(r.image_url) === cur.imgKey) {
        kind = "same"; pct = 1; colorTag = "同色";
      } else if (sameCat && jaccard(cur.core, rowCore) >= SAME_LINE) {
        kind = "same"; pct = jaccard(cur.core, rowCore);
        colorTag = sameColor(cur.color, rowColor) ? "同色" : "异色";
      } else if (sameCat) {
        var js = jaccard(cur.coreSim, rowCoreSim);
        if (js >= SIM_LINE) { kind = "sim"; pct = js; }
      }
      if (!kind) return;

      var p = String(r.period_label == null ? "" : r.period_label).trim() || "未标注期次";
      var b = buckets[kind];
      var g = b[p];
      if (!g) {
        g = b[p] = { label: p, kind: kind, url: r.image_url || "", sites: {}, n: 0, lastId: 0, pct: 0, colorTag: "" };
        orders[kind].push(p);
      }
      if (pct > g.pct) { g.pct = pct; g.colorTag = colorTag; g.url = r.image_url || g.url; }
      var st = String(r.site || "").trim();
      if (st) g.sites[st] = 1;
      g.n++;
      var id = Number(r.id) || 0;
      if (id > g.lastId) { g.lastId = id; if (!g.url) g.url = r.image_url || ""; }
    });

    function listOf(kind) {
      return orders[kind].map(function (k) { return buckets[kind][k]; })
        .sort(function (a, b) { return b.lastId - a.lastId; });
    }
    var same = listOf("same"), sim = listOf("sim");

    if (!same.length && !sim.length) {
      shell(host, '<div class="rk-hist-empty">其它期次里没有找到同款 / 相似款</div>');
      return { same: same, similar: sim };
    }
    if (!sim.length) {
      /* 相似款一列空着也留着，用户一眼能看出「这列没有」而不是以为少了功能 */
    }

    function cardHtml(g, idx) {
      var isCur = o.periodLabel && String(g.label) === String(o.periodLabel);
      var sites = Object.keys(g.sites).map(siteZh).join(" / ");
      var tag;
      if (g.kind === "same") {
        tag = '<i class="rk-hist-tag is-same">' + esc(g.colorTag || "同款") + "</i>";
      } else {
        tag = '<i class="rk-hist-tag is-sim">' + Math.round((g.pct || 0) * 100) + "%</i>";
      }
      return '<button type="button" class="rk-hist-row' + (isCur ? " is-cur" : "") + '" data-k="' + g.kind + '" data-i="' + idx + '"'
        + ' data-url="' + esc(g.url) + '">'
        + '<span class="rk-hist-th">' + (g.url ? '<img src="' + esc(g.url) + '" alt="" loading="lazy">' : "") + "</span>"
        + '<span class="rk-hist-info">'
        +   '<span class="rk-hist-p">' + esc(g.label) + (isCur ? '<i class="rk-hist-tag is-cur">本期</i>' : "") + "</span>"
        +   '<span class="rk-hist-m">' + tag + '<span class="rk-hist-s">' + esc(sites || "—") + "</span></span>"
        + "</span></button>";
    }

    function colHtml(kind, title, list) {
      var body = list.length
        ? list.map(function (g, i) { return cardHtml(g, i); }).join("")
        : '<div class="rk-hist-none">暂无</div>';
      return '<div class="rk-hist-col" data-kind="' + kind + '">'
        + '<div class="rk-hist-colhd">' + title + '<b>' + list.length + "</b></div>"
        + '<div class="rk-hist-list">' + body + "</div></div>";
    }

    shell(host, '<div class="rk-hist-cols">'
      + colHtml("same", "同款", same)
      + colHtml("sim", "相似款", sim)
      + "</div>");

    var box = host.querySelector(".rk-hist-cols");
    if (box) {
      box.onclick = function (e) {
        var btn = e.target && e.target.closest ? e.target.closest(".rk-hist-row") : null;
        if (!btn) return;
        var u = btn.getAttribute("data-url");
        if (u && typeof o.onPick === "function") o.onPick(u);
      };
    }
    return { same: same, similar: sim };
  }

  window.SameHistory = { mount: mount, imgKey: imgKey, judge: judge, _limits: { SAME_LINE: SAME_LINE, SIM_LINE: SIM_LINE } };
})();
