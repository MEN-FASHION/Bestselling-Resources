/* 20261223F · 同款 / 相似款「跨期记录」面板（灯箱最左侧，分两列）
   ────────────────────────────────────────────────────────────
   · 同款列：同一款商品，同色 / 不同色都算 —— 图片地址（归一后）相同，或标题的「款式词」几乎重合
   · 相似款列：同一叶子类目里款式、材质词重合到阈值（不管颜色、不管背景、不管词序）
   打分用「加权重合度」：同品类里越常见的词（men / casual / long 这种）权重越低，
   越少见的词（hooded / sherpa / corduroy 这种）权重越高 —— 只靠常见词撞上不会被算成相似。
   ──────────────────────────────────────────────────────────── */
(function () {
  "use strict";
  if (window.SameHistory) return;

  /* 两道线：加权重合度 >= SAME_LINE 归「同款」；>= SIM_LINE 且 < SAME_LINE 归「相似款」 */
  var SAME_LINE = 0.72;
  var SIM_LINE = 0.40;

  var WORDS = {
    color: "black white red blue green grey gray brown beige khaki pink purple yellow orange navy " +
      "cream ivory coffee apricot wine rose burgundy tan camel olive teal mint lavender maroon " +
      "dark light deep pale bright royal army multicolor colorful color multi " +
      "黑 白 红 蓝 绿 灰 棕 米 卡其 粉 紫 黄 橙 藏青 酒红 杏 咖 浅 深 拼色 彩色 色",
    size: "size s m l xl xxl xxxl xs xxs 2xl 3xl 4xl 5xl plus petite tall small medium large oversized slim loose " +
      "码 大码 中码 小码 加大 宽松 修身 加肥",
    pack: "pack pcs piece pieces set lot new sale hot fashion style trending popular wholesale " +
      "件 套 装 新 款",
    who: "men mens man menswear women womens woman womems ladies lady unisex adult kid kids boy boys girl girls " +
      "男 女 男士 女士 男装 女装 儿童 情侣",
    bg: "background bg model models wear wearing studio shot photo photos picture pictures image images " +
      "white plain simple isolated display show showing high quality hd hq " +
      "背景 模特 拍摄 实拍 白底 平铺 展示 图"
  };
  function setOf(s) { var o = {}; String(s).split(/\s+/).forEach(function (w) { if (w) o[w] = 1; }); return o; }
  var COLOR = setOf(WORDS.color), SIZE = setOf(WORDS.size), PACK = setOf(WORDS.pack);
  var WHO = setOf(WORDS.who), BG = setOf(WORDS.bg);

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

  /* 标题 → 词元（英文按词，去掉标点/数字/单字母；中文整词保留，再用 2 字切分补召回） */
  function rawTokens(t) {
    var s = String(t == null ? "" : t).toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, " ")
      .replace(/\s+/g, " ").trim();
    var out = [];
    if (!s) return out;
    s.split(" ").forEach(function (p) {
      if (!p) return;
      if (/^[0-9]+$/.test(p)) return;
      if (/^[a-z]$/.test(p)) return;
      if (/[a-z]/.test(p)) {
        out.push(stem(p));
      } else if (p.length >= 2) {
        out.push(p);
        for (var i = 0; i + 2 <= p.length; i++) out.push(p.slice(i, i + 2));  /* 中文 2 字滑窗 */
      }
    });
    return out;
  }
  function stem(w) {
    if (w.length > 4 && /s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
    return w;
  }

  /* 款式词：去掉颜色 / 尺码 / 包装营销 / 人群 / 背景词 —— 只留款式与材质本体 */
  function styleTokens(t) {
    var seen = {}, arr = [];
    rawTokens(t).forEach(function (w) {
      if (COLOR[w] || SIZE[w] || PACK[w] || WHO[w] || BG[w]) return;
      if (!seen[w]) { seen[w] = 1; arr.push(w); }
    });
    return arr;
  }
  function colorTokens(t) {
    var seen = {}, arr = [];
    rawTokens(t).forEach(function (w) { if (COLOR[w] && !seen[w]) { seen[w] = 1; arr.push(w); } });
    return arr;
  }
  function toWeighted(tokens, idf) {
    var o = {}, arr = [];
    tokens.forEach(function (w) {
      if (o[w] != null) return;
      o[w] = idf[w] != null ? idf[w] : 1;
      arr.push(w);
    });
    return o;
  }
  /* 加权重合度：重合一侧权重和 / 较小一侧权重和（长标题多写几个词不惩罚） */
  function score(a, b) {
    var i, shared = 0, minSum = Infinity;
    var sa = 0, sb = 0;
    for (i in a) sa += a[i];
    for (i in b) sb += b[i];
    if (!sa || !sb) return 0;
    for (i in a) if (b[i] != null) shared += Math.min(a[i], b[i]);
    minSum = Math.min(sa, sb);
    return minSum ? shared / minSum : 0;
  }
  function sameColor(a, b) {
    if (!a.length || !b.length) return true;
    for (var i = 0; i < a.length; i++) if (b.indexOf(a[i]) >= 0) return true;
    return false;
  }
  function siteZh(s) {
    var m = { us: "美国", uk: "英国", de: "德国", fr: "法国", it: "意大利", es: "西班牙",
      ca: "加拿大", au: "澳大利亚", mx: "墨西哥", jp: "日本", nl: "荷兰", be: "比利时",
      se: "瑞典", pl: "波兰", pt: "葡萄牙", br: "巴西", lots: "全站点" };
    return m[String(s || "").toLowerCase()] || String(s || "");
  }

  /* 候选池里每个词的「稀有度」权重：越常见权重越低 */
  function buildIdf(rows, curTokens) {
    var N = rows.length + 1, df = {};
    function bump(toks) { toSet(toks).forEach(function (w) { df[w] = (df[w] || 0) + 1; }); }
    function toSet(toks) { var s = {}; toks.forEach(function (w) { s[w] = 1; }); var a = []; for (var k in s) a.push(k); return a; }
    bump(curTokens);
    rows.forEach(function (r) { bump(r.styleTokens || styleTokens(r.title)); });
    var idf = {};
    Object.keys(df).forEach(function (w) {
      idf[w] = Math.log(1 + N / (1 + df[w]));
    });
    return idf;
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
    var curTitle = String(o.title == null ? "" : o.title);
    var curCategory = String(o.category == null ? "" : o.category).trim();
    var curImg = imgKey(o.url);
    var curStyle = styleTokens(curTitle);
    var curColor = colorTokens(curTitle);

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
        category: curCategory,
        source: o.source || "",
        sizeType: o.sizeType || ""
      });
    } catch (e) { rows = []; }
    rows = (rows || []).filter(Boolean);
    rows.forEach(function (r) { r.styleTokens = styleTokens(r.title); });

    var idf = buildIdf(rows, curStyle);
    var curW = toWeighted(curStyle, idf);

    /* 每条候选定成同款 / 相似款，分别按期次归并（一期一行） */
    var buckets = { same: {}, sim: {} }, orders = { same: [], sim: [] };
    rows.forEach(function (r) {
      var rowW = toWeighted(r.styleTokens, idf);
      var rowColor = colorTokens(r.title);
      /* 同叶子类目才允许「看标题像」；不同类目 / 类目缺失时只认图片完全相同 */
      var sameCat = !curCategory || !r.leaf_category || curCategory === r.leaf_category;
      var kind = "", pct = 0, colorTag = "";
      if (curImg && imgKey(r.image_url) === curImg) {
        kind = "same"; pct = 1; colorTag = "同色";
      } else if (sameCat) {
        var sc = score(curW, rowW);
        if (sc >= SAME_LINE) {
          kind = "same"; pct = sc;
          colorTag = sameColor(curColor, rowColor) ? "同色" : "异色";
        } else if (sc >= SIM_LINE) {
          kind = "sim"; pct = sc;
        }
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

  window.SameHistory = {
    mount: mount, imgKey: imgKey,
    _limits: { SAME_LINE: SAME_LINE, SIM_LINE: SIM_LINE },
    _score: score, _styleTokens: styleTokens
  };
})();
