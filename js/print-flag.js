/* ============================================================================
 * 20261129A · 印花人工标记（导入预览池 + 后台补标）
 * ----------------------------------------------------------------------------
 * 需求原文：
 *   「后台不是有一个隐藏印花款的标签吗，我希望在导入表格的时候，可以出来一个
 *    导入预览的池子，管理员可以单选、全选某行、或者全选，标记为印花标签里；
 *    同时后台管理员可以维护以前传过的图，标记为印花，相当于人工后期补标。」
 *
 * 三件事：
 *   ① 一张图一行记录：site_settings.frontend_dims.print_flags = { 图片地址: 1 | 0 }
 *        1 = 人工判为印花；0 = 人工判为纯色；没记录 = 按打标结果自动判定
 *      （复用配置列，与渠道归属字典同一套做法，不用跑 SQL 补丁）
 *   ② 一个可复用的「核对池」控件：缩略图网格 + 单选 / 全选本组 / 全选本页 / 反选，
 *      筛选（搜索、按组、按状态）+ 分页，批量「标为印花 / 标为纯色 / 清除人工标记」
 *   ③ 自动判定与前台完全同一套口径（图案类型 / 图案元素 / 二次工艺），
 *      池子里每张图都标明「自动·印花 / 自动·纯色 / 人工·印花 / 人工·纯色」，
 *      人工标记永远优先于自动判定 —— 这就是"补标"的意义。
 *
 * 只做标记，不改打标数据、不改图片、不改任何已有标签。
 * ==========================================================================*/
(function () {
  "use strict";

  var $ = function (s, r) { return (r || document).querySelector(s); };

  /* ==========================================================================
   * 一、自动判定（必须与 rank.js / rhythm.js 的 itemIsPrint 同口径）
   * --------------------------------------------------------------------------
   * 这几段是判断"这张图是不是有图案/印花"的唯一口径，三处各有一份实现，
   * 复制过来是为了让池子里显示的"自动结论"和前台隐藏逻辑完全一致；
   * 改动时必须三处同步（tests/t_print_flag.mjs 会逐条比对）。
   * ========================================================================*/
  var PATCH_LABEL_RE = /章仔|织唛|烫标|印花标|皮标|绣标|刺绣贴|肩章|臂章|商标|吊牌|洗标|尺码标|挂牌|标识牌/;
  var NO_PATTERN_VALS = ["纯色/无图案", "纯色", "无图案", "无", "none", "-"];
  var COLOR_BLOCK_VALS = ["拼色", "撞色", "双色拼接", "色块拼接"];
  var STRUCT_VALS = ["拉链", "抽绳", "口袋", "工装口袋", "贴袋", "口袋盖", "荷叶边", "蕾丝", "镂空",
    "绑带", "开衩", "翻边", "双层", "腰带", "金属扣件", "织带", "肩章", "臂章", "反光条", "褶皱"];

  function toArr(v) {
    if (v == null) return [];
    if (Object.prototype.toString.call(v) === "[object Array]") return v.filter(function (x) { return x != null && x !== ""; });
    if (typeof v === "string") return v.split(/[,，、|；;]/).map(function (x) { return String(x).trim(); }).filter(Boolean);
    return [];
  }
  function isPatchLabel(v) { return PATCH_LABEL_RE.test(String(v || "")); }
  function patternIsPrint(v) {
    var x = String(v || "");
    if (!x || isPatchLabel(x)) return false;
    return /印花|满印|局部印|定位印|数码印|丝印|胶印|喷绘|喷墨|烫画|烫图|热转印|转移印|升华/.test(x);
  }
  function graphicVal(v) {
    var x = String(v || "").trim();
    if (!x || isPatchLabel(x)) return false;
    if (NO_PATTERN_VALS.indexOf(x) >= 0) return false;
    if (COLOR_BLOCK_VALS.indexOf(x) >= 0) return false;
    if (STRUCT_VALS.indexOf(x) >= 0) return false;
    return true;
  }
  function craftIsPrint(v) {
    return /印花|喷绘|喷墨|拔印|局部印|满印|烫图|烫画|热转印|转移印|烫印|烫金|烫银|烫钻|水钻|镭射|夜光|反光印|植绒印|丝印|丝网|胶印|升华|数码印/.test(String(v || ""));
  }
  /* 一张图按打标结果是不是"印花款"：图案类型 / 图案元素 / 二次工艺，任一处命中即算 */
  function autoIsPrint(t) {
    if (!t) return false;
    var P = toArr(t.pattern_tags), E = toArr(t.element_tags), C = toArr(t.craft_tags);
    if (P.some(patternIsPrint) || E.some(patternIsPrint)) return true;
    if (P.some(graphicVal)) return true;
    if (E.some(graphicVal)) return true;
    return C.some(function (v) { return !isPatchLabel(v) && craftIsPrint(v); });
  }

  /* ==========================================================================
   * 二、人工标记的读写
   * ========================================================================*/
  function sb() { return window.SBX || window.SB || null; }
  function keyOf(u) { return String(u || "").trim().split("#")[0].split("?")[0]; }

  var FLAGS = {}, FLAGS_AT = 0, FLAGS_BUSY = null;

  function normMap(raw) {
    var m = {};
    Object.keys(raw || {}).forEach(function (k) {
      var v = raw[k];
      if (v === 1 || v === true || v === "1") m[k] = 1;
      else if (v === 0 || v === false || v === "0") m[k] = 0;
    });
    return m;
  }

  async function loadFlags(force) {
    var now = Date.now();
    if (!force && FLAGS_AT && now - FLAGS_AT < 30000) return FLAGS;
    if (FLAGS_BUSY) return FLAGS_BUSY;
    var S = sb();
    FLAGS_BUSY = (async function () {
      var m = {};
      try {
        if (S && typeof S.getPrintFlags === "function") m = normMap(await S.getPrintFlags(true));
      } catch (e) { m = {}; }
      FLAGS = m; FLAGS_AT = Date.now(); FLAGS_BUSY = null;
      return FLAGS;
    })();
    return FLAGS_BUSY;
  }

  function manualOf(u) {
    var k = keyOf(u);
    if (!k) return null;
    if (!Object.prototype.hasOwnProperty.call(FLAGS, k)) return null;
    return FLAGS[k];
  }

  /* 批量写入：entries = [{url, val}]，val = 1 / 0 / null(清除) */
  async function mark(entries) {
    var list = (entries || []).filter(function (e) { return e && e.url; })
      .map(function (e) { return { url: keyOf(e.url), val: (e.val === 1 || e.val === 0) ? e.val : null }; });
    if (!list.length) return 0;
    var S = sb();
    if (!S || typeof S.setPrintFlags !== "function") throw new Error("数据层版本偏旧，请强刷页面后重试");
    var n = await S.setPrintFlags(list);
    list.forEach(function (e) {
      if (e.val === 1 || e.val === 0) FLAGS[e.url] = e.val;
      else delete FLAGS[e.url];
    });
    FLAGS_AT = Date.now();
    return n;
  }

  /* 结论：人工优先，其次自动；都没有 = 按纯色处理（未打标的图不隐藏） */
  function judge(url, tagRec) {
    var man = manualOf(url);
    var auto = autoIsPrint(tagRec);
    if (man === 1) return { print: true, source: "manual", manual: 1, auto: auto };
    if (man === 0) return { print: false, source: "manual", manual: 0, auto: auto };
    return { print: auto, source: tagRec ? "auto" : "none", manual: null, auto: auto };
  }

  /* 把选中的一批地址整理成最小写入集：值已经一样的不写（少一次全量配置写入） */
  function diffEntries(urls, val) {
    var out = [];
    (urls || []).forEach(function (u) {
      var k = keyOf(u);
      if (!k) return;
      var cur = Object.prototype.hasOwnProperty.call(FLAGS, k) ? FLAGS[k] : null;
      var next = (val === 1 || val === 0) ? val : null;
      if (cur === next) return;
      out.push({ url: k, val: next });
    });
    return out;
  }

  /* ==========================================================================
   * 三、核对池（可复用控件）
   * ========================================================================*/
  var TAGCACHE = {};

  function labelOf(r) {
    var man = manualOf(r.url);
    var auto = autoIsPrint(r.tag);
    if (man === 1) return { cls: "is-man-p", txt: "人工 · 印花" };
    if (man === 0) return { cls: "is-man-s", txt: "人工 · 纯色" };
    if (!r.tag) return { cls: "is-none", txt: "未打标" };
    return auto ? { cls: "is-auto-p", txt: "自动 · 印花" } : { cls: "is-auto-s", txt: "自动 · 纯色" };
  }

  function mount(el, opts) {
    if (!el) return null;
    var o = opts || {};
    if (el.__pfPool) { el.__pfPool.setImages(o.images, o); return el.__pfPool; }
    if (document.readyState === "loading") { /* 极端情况：先记下，等 DOM 就绪再挂 */ }

    var st = {
      images: [], sel: {}, q: "", filter: "all", group: "", page: 1, per: Math.max(24, o.per || 120),
      busy: false, loading: 0
    };

    el.classList.add("pf-pool");
    el.innerHTML =
      '<div class="pf-head"><b class="pf-title">' + esc(o.title || "印花核对池") + '</b>' +
        '<span class="pf-stat"></span></div>' +
      (o.hint ? '<div class="pf-hint">' + o.hint + '</div>' : '') +
      '<div class="pf-toolbar">' +
        '<input class="pf-q" type="search" placeholder="搜标题 / 类目 / 期次">' +
        '<select class="pf-group"><option value="">全部组</option></select>' +
        '<select class="pf-filter">' +
          '<option value="all">全部状态</option>' +
          '<option value="unmarked">未人工标记</option>' +
          '<option value="man-p">人工·印花</option>' +
          '<option value="man-s">人工·纯色</option>' +
          '<option value="auto-p">自动·印花</option>' +
          '<option value="auto-s">自动·纯色</option>' +
        '</select>' +
        '<button type="button" class="btn-ghost small pf-all">全选本页</button>' +
        '<button type="button" class="btn-ghost small pf-inv">反选本页</button>' +
        '<button type="button" class="btn-ghost small pf-none">清空选择</button>' +
      '</div>' +
      '<div class="pf-actions">' +
        '<button type="button" class="btn-primary small pf-mark-p" disabled>标记为印花</button>' +
        '<button type="button" class="btn-ghost small pf-mark-s" disabled>标记为纯色</button>' +
        '<button type="button" class="btn-ghost small pf-mark-c" disabled>清除人工标记</button>' +
        '<span class="pf-selinfo"></span>' +
      '</div>' +
      '<div class="pf-groups"></div>' +
      '<div class="pf-pager"></div>';

    var qEl = $(".pf-q", el), gEl = $(".pf-group", el), fEl = $(".pf-filter", el);
    var groupsEl = $(".pf-groups", el), pagerEl = $(".pf-pager", el);
    var statEl = $(".pf-stat", el), selEl = $(".pf-selinfo", el);
    var btnP = $(".pf-mark-p", el), btnS = $(".pf-mark-s", el), btnC = $(".pf-mark-c", el);

    function esc(s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    function filtered() {
      var q = st.q.trim().toLowerCase();
      return st.images.filter(function (r) {
        if (st.group && (r.group || "") !== st.group) return false;
        if (q) {
          var hay = [r.label || "", r.group || "", r.url || ""].join(" ").toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        if (st.filter !== "all") {
          var man = manualOf(r.url);
          var auto = autoIsPrint(r.tag);
          if (st.filter === "unmarked" && man !== null) return false;
          if (st.filter === "man-p" && man !== 1) return false;
          if (st.filter === "man-s" && man !== 0) return false;
          if (st.filter === "auto-p" && !(man === null && auto)) return false;
          if (st.filter === "auto-s" && !(man === null && !auto)) return false;
        }
        return true;
      });
    }

    function selCount() { return Object.keys(st.sel).filter(function (k) { return st.sel[k]; }).length; }
    function selUrls() { return Object.keys(st.sel).filter(function (k) { return st.sel[k]; }); }

    function counts() {
      var manP = 0, manS = 0, autoP = 0, autoS = 0, none = 0;
      st.images.forEach(function (r) {
        var man = manualOf(r.url);
        if (man === 1) { manP++; return; }
        if (man === 0) { manS++; return; }
        if (!r.tag) { none++; return; }
        if (autoIsPrint(r.tag)) autoP++; else autoS++;
      });
      return { manP: manP, manS: manS, autoP: autoP, autoS: autoS, none: none };
    }

    function render() {
      var list = filtered();
      var c = counts();
      statEl.textContent = "共 " + st.images.length + " 张 · 人工印花 " + c.manP + " · 人工纯色 " + c.manS
        + " · 自动印花 " + c.autoP + " · 自动纯色 " + c.autoS + (c.none ? " · 未打标 " + c.none : "");
      var n = selCount();
      selEl.textContent = n ? ("已选 " + n + " 张") : "未选择（点图选择，或用上面的全选）";
      btnP.disabled = btnS.disabled = btnC.disabled = !n || st.busy;

      /* 组下拉：按出现顺序，带上数量 */
      var gs = [], gm = {};
      st.images.forEach(function (r) {
        var g = r.group || "";
        if (!gm[g]) { gm[g] = 0; gs.push(g); }
        gm[g]++;
      });
      gEl.innerHTML = '<option value="">全部组（' + st.images.length + '）</option>'
        + gs.map(function (g) {
          return '<option value="' + esc(g) + '"' + (st.group === g ? " selected" : "") + '>'
            + (g ? esc(g) : "未分组") + '（' + gm[g] + '）</option>';
        }).join("");

      /* 分页 */
      var per = st.per, pages = Math.max(1, Math.ceil(list.length / per));
      if (st.page > pages) st.page = pages;
      if (st.page < 1) st.page = 1;
      var start = (st.page - 1) * per;
      var pageList = list.slice(start, start + per);

      if (!st.images.length) {
        groupsEl.innerHTML = '<div class="pf-empty">还没有图片。先选类目 / 期次后点「读取图片」。</div>';
        pagerEl.innerHTML = "";
        return;
      }
      if (!list.length) {
        groupsEl.innerHTML = '<div class="pf-empty">当前筛选下没有图片。</div>';
        pagerEl.innerHTML = "";
        return;
      }

      /* 按组渲染；同组内连续排。当前页可能跨组，用包含关系判断 */
      var order = [], bucket = {};
      pageList.forEach(function (r) {
        var g = r.group || "";
        if (!bucket[g]) { bucket[g] = []; order.push(g); }
        bucket[g].push(r);
      });
      var html = "";
      order.forEach(function (g) {
        var arr = bucket[g];
        var allSel = arr.every(function (r) { return st.sel[r.url]; });
        html += '<div class="pf-grow" data-group="' + esc(g) + '">'
          + '<span class="pf-gname">' + (g ? esc(g) : "未分组") + ' <i>' + arr.length + ' 张</i></span>'
          + '<button type="button" class="btn-ghost small pf-gpick">' + (allSel ? "取消本组" : "全选本组") + '</button>'
          + '</div><div class="pf-grid">';
        arr.forEach(function (r, i) {
          var lb = labelOf(r);
          var on = !!st.sel[r.url];
          var src = window.imgThumb ? window.imgThumb(r.url, 240) : r.url;
          html += '<div class="pf-card' + (on ? " is-sel" : "") + '" data-u="' + esc(r.url) + '" data-i="' + (start + i) + '">'
            + '<span class="pf-chk">' + (on ? "✓" : "") + '</span>'
            + '<img loading="lazy" decoding="async" src="' + esc(src) + '" alt="">'
            + '<span class="pf-chip ' + lb.cls + '">' + lb.txt + '</span>'
            + (r.label ? '<span class="pf-cap">' + esc(r.label) + '</span>' : '')
            + '</div>';
        });
        html += "</div>";
      });
      groupsEl.innerHTML = html;

      pagerEl.innerHTML = '<span>第 ' + st.page + " / " + pages + " 页 · 共 " + list.length + " 张（本页 "
        + (start + 1) + "–" + (start + pageList.length) + '）</span>'
        + '<button type="button" class="btn-ghost small pf-prev"' + (st.page <= 1 ? " disabled" : "") + '>‹ 上一页</button>'
        + '<button type="button" class="btn-ghost small pf-next"' + (st.page >= pages ? " disabled" : "") + '>下一页 ›</button>'
        + '<select class="pf-per">' + [60, 120, 300].map(function (v) {
          return '<option value="' + v + '"' + (st.per === v ? " selected" : "") + '>每页 ' + v + '</option>';
        }).join("") + '</select>';

      loadTags(pageList);
    }

    /* 只为当前页的图取打标维度（几百张一次请求就够），拿到后补上「自动」角标 */
    function loadTags(pageList) {
      var S = sb();
      if (!S || typeof S.listImageTags !== "function") return;
      var need = pageList.filter(function (r) { return !r.tag && !TAGCACHE[keyOf(r.url)]; })
        .map(function (r) { return keyOf(r.url); });
      if (!need.length) return;
      st.loading++;
      S.listImageTags(need).then(function (map) {
        var changed = false;
        pageList.forEach(function (r) {
          var k = keyOf(r.url);
          if (!r.tag && map && map[k]) { r.tag = map[k]; TAGCACHE[k] = map[k]; changed = true; }
          else if (!r.tag) TAGCACHE[k] = { __none: 1 };
        });
        if (changed && st.loading === 1) render();
      }).catch(function () { /* 取不到就打「未打标」，不影响标记 */ })
        .then(function () { st.loading = Math.max(0, st.loading - 1); });
    }

    /* ---------- 交互 ---------- */
    qEl.addEventListener("input", function () { st.q = qEl.value || ""; st.page = 1; render(); });
    gEl.addEventListener("change", function () { st.group = gEl.value || ""; st.page = 1; render(); });
    fEl.addEventListener("change", function () { st.filter = fEl.value || "all"; st.page = 1; render(); });

    $(".pf-all", el).addEventListener("click", function () {
      filtered().slice((st.page - 1) * st.per, st.page * st.per).forEach(function (r) { st.sel[r.url] = true; });
      render();
    });
    $(".pf-inv", el).addEventListener("click", function () {
      filtered().slice((st.page - 1) * st.per, st.page * st.per).forEach(function (r) {
        if (st.sel[r.url]) delete st.sel[r.url]; else st.sel[r.url] = true;
      });
      render();
    });
    $(".pf-none", el).addEventListener("click", function () { st.sel = {}; render(); });

    pagerEl.addEventListener("click", function (e) {
      var t = e.target;
      if (t.classList.contains("pf-prev")) { st.page--; render(); }
      else if (t.classList.contains("pf-next")) { st.page++; render(); }
    });
    pagerEl.addEventListener("change", function (e) {
      if (e.target.classList.contains("pf-per")) { st.per = parseInt(e.target.value, 10) || 120; st.page = 1; render(); }
    });

    var lastIdx = null;
    groupsEl.addEventListener("click", function (e) {
      var gb = e.target.closest ? e.target.closest(".pf-gpick") : null;
      if (gb) {
        var row = gb.closest(".pf-grow");
        var g = row ? row.getAttribute("data-group") : "";
        var inGroup = filtered().filter(function (r) { return (r.group || "") === (g || ""); })
          .slice((st.page - 1) * st.per, st.page * st.per);
        /* 本组在当前页里的那些，全选 / 取消 */
        var all = inGroup.length && inGroup.every(function (r) { return st.sel[r.url]; });
        inGroup.forEach(function (r) { if (all) delete st.sel[r.url]; else st.sel[r.url] = true; });
        render();
        return;
      }
      var card = e.target.closest ? e.target.closest(".pf-card") : null;
      if (!card) return;
      var u = card.getAttribute("data-u");
      var idx = parseInt(card.getAttribute("data-i"), 10);
      if (e.shiftKey && lastIdx != null && !isNaN(idx)) {
        var arr = filtered();
        var a = Math.min(lastIdx, idx), b = Math.max(lastIdx, idx);
        for (var i = a; i <= b; i++) if (arr[i]) st.sel[arr[i].url] = true;
      } else if (st.sel[u]) delete st.sel[u];
      else st.sel[u] = true;
      if (!isNaN(idx)) lastIdx = idx;
      render();
    });

    async function doMark(val) {
      if (st.busy) return;
      var urls = selUrls();
      if (!urls.length) return;
      var entries = diffEntries(urls, val);
      if (!entries.length) { toast("选中的图已经是这个状态了，没有要改的"); return; }
      st.busy = true; render();
      var btnTxt = val === 1 ? "标记为印花" : (val === 0 ? "标记为纯色" : "清除人工标记");
      try {
        var n = await mark(entries);
        toast(btnTxt + "：" + n + " 张已保存（人工标记优先于自动判定）", true);
        if (typeof o.onChange === "function") { try { o.onChange(entries); } catch (e) { /* 忽略 */ } }
      } catch (err) {
        toast("保存失败：" + ((err && err.message) || "请重试"), false);
      }
      st.busy = false;
      render();
    }
    btnP.addEventListener("click", function () { doMark(1); });
    btnS.addEventListener("click", function () { doMark(0); });
    btnC.addEventListener("click", function () { doMark(null); });

    function toast(msg, good) {
      if (typeof o.toast === "function") return o.toast(msg, good);
      if (typeof window.sbToast === "function") return window.sbToast(msg, good);
      try { console.log(msg); } catch (e) { /* 忽略 */ }
    }

    var pool = {
      setImages: function (list, cfg) {
        var seen = {}, out = [];
        (list || []).forEach(function (r) {
          if (!r || !r.url) return;
          var k = keyOf(r.url);
          if (!k || seen[k]) return;
          seen[k] = 1;
          out.push({ url: r.url, label: r.label || "", group: r.group || "", tag: r.tag || TAGCACHE[k] || null });
        });
        st.images = out;
        if (cfg && cfg.title) { var t = $(".pf-title", el); if (t) t.textContent = cfg.title; }
        /* 文件换了：选中的图不在新清单里的清掉，避免误标到别的图上 */
        var alive = {};
        out.forEach(function (r) { alive[r.url] = 1; });
        Object.keys(st.sel).forEach(function (u) { if (!alive[u]) delete st.sel[u]; });
        st.page = 1;
        loadFlags().then(function () { render(); });
        return pool;
      },
      refresh: function () { return loadFlags(true).then(function () { render(); }); },
      clear: function () { st.images = []; st.sel = {}; st.q = ""; st.page = 1; if (qEl) qEl.value = ""; render(); },
      getImages: function () { return st.images.slice(); },
      getSelection: function () { return selUrls(); },
      _state: st
    };
    el.__pfPool = pool;
    pool.setImages(o.images || [], o);
    return pool;
  }

  window.PrintFlag = {
    /* 供其它模块 / 测试使用 */
    autoIsPrint: autoIsPrint,
    patternIsPrint: patternIsPrint,
    graphicVal: graphicVal,
    craftIsPrint: craftIsPrint,
    isPatchLabel: isPatchLabel,
    keyOf: keyOf,
    judge: judge,
    diffEntries: diffEntries,
    manualOf: manualOf,
    loadFlags: loadFlags,
    mark: mark,
    mount: mount,
    /* 导入预览池：把解析出来的表格行直接摆成核对池（期次 · 类目 作为一组）
       rows 里的字段：image_url / title（可无）/ period / leaf_category（可无） */
    mountImportPool: function (el, rows, opts) {
      if (!el) return null;
      var o = opts || {};
      var imgs = (rows || []).map(function (r) {
        var g = [];
        var p = String((r.period || r.period_label || "") || "").trim();
        var c = String((r.leaf_category || r.category || "") || "").trim();
        if (p) g.push(p);
        if (o.categoryOverride) c = String(o.categoryOverride).trim();
        if (c) g.push(c);
        return {
          url: String(r.image_url || r.url || ""),
          label: String(r.title || r.goods_name || "").trim(),
          group: g.join(" · ")
        };
      }).filter(function (x) { return x.url; });
      var pool = mount(el, Object.assign({}, o, {
        title: o.title || "导入预览 · 印花核对池",
        hint: '先在这里把<b>含印花图案</b>的款圈出来（点图选择，Shift 连选，或用「全选本页 / 全选本组」），'
          + '再点「标记为印花」。标完再点下面的导入按钮 —— <b>标记按图片地址存，导入后会一直生效</b>，不用重复标。'
      }));
      if (pool) pool.setImages(imgs, o);
      return pool;
    },
    flags: function () { return Object.assign({}, FLAGS); },
    _core: { autoIsPrint: autoIsPrint, judge: judge, diffEntries: diffEntries, keyOf: keyOf, toArr: toArr }
  };
})();
