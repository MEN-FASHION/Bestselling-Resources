/* ============================================================================
 * event-data.js —— 「营销节点榜」专区的数据层（20261129R）
 *
 * 与趋势上升榜**不共用表**：
 *   event_batches —— 上传台账
 *   event_items   —— 榜单条目
 * 两表结构照榜单表复制（见 sql/patch_20261129R_event_zone.sql），
 * 只是「期次」换成了「营销节点」（黑五 / 双11 / 圣诞 …），节点名原样存储。
 *
 * 做法：继承 SBX 的通用小工具（列白名单降级、缺列自愈、分批翻页等），
 *       只把「读写哪张表」换成 event_* —— 取数口径、权限口径、容错逻辑一律不变，
 *       避免另写一套逻辑导致两个专区的行为悄悄分叉。
 * ==========================================================================*/
/* 底层客户端：由 supabase.js 在初始化后暴露（只在本仓库脚本之间复用） */
var client = null;
/* 列白名单被服务端整体拒绝后就不再试（与榜单页同一语义，本域独立记一份） */
var COLS_REJECTED = false;
/* 20261205A：脏站点名过滤（null / undefined / NaN 这类占位词不是国家站点） */
function _siteCleanList(list) {
  var JUNK = /^(null|undefined|nan|none|nil|na)$/;
  var bad = function (v) {
    var s = String(v == null ? "" : v).trim();
    if (!s) return true;
    var k = s.toLowerCase().replace(/[\s·．.、,，/|｜_\-—－:：'"“”‘’（）()\[\]【】]/g, "");
    return !k || JUNK.test(k);
  };
  return (Array.isArray(list) ? list : []).filter(function (v) { return !bad(v); });
}
function _evClient() {
  if (!client) client = window.__tbClient;
  if (!client) throw new Error("数据层未就绪，请刷新页面");
  return client;
}

/* 站点清单（rank_sites）与地区分组是全站共用的一份，节点榜不另建一套：
   直接借用榜单域的实现，两个专区看到的是同一批站点。 */
function _sbShared() {
  var s = window.SB;
  if (!s || typeof s.addRankSite !== "function") throw new Error("数据层未就绪，请刷新页面");
  return s;
}

/* 20261129S：errHint 是 supabase.js 里 IIFE 内的私有函数，脚本外面拿不到。
   本文件多处用它把「缺列」翻译成能照做的提示，此前一走到这些分支就变成
   ReferenceError: errHint is not defined（提示没了，只剩一句莫名报错）。这里自带一份。 */
/* 20261129T：expandPeriods 也是 supabase.js IIFE 内的私有函数，脚本外面调不到。
   事故：导入时 listRankItems 一带 periods 就抛 ReferenceError: expandPeriods is not defined，
   整组直接记成「失败」，导入结果永远是「写入 0 条」。
   节点榜的口径是「节点名原样比对」，所以这里**不做期次写法展开**（避免把「2026双11」
   展开成一堆月份写法），只把原始写法与去空白后的写法一起带上，防止库里留了尾随空格。
   函数名与榜单域一致，代码上下文不用改。 */
function expandPeriods(list) {
  var out = [];
  (list || []).forEach(function (v) {
    var raw = String(v == null ? "" : v);
    var s = raw.trim();
    if (!s) return;
    if (out.indexOf(s) < 0) out.push(s);
    if (raw !== s && out.indexOf(raw) < 0) out.push(raw);
  });
  return out.length ? out : (list || []);
}

function errHint(err, prefix) {
  const msg = String((err && (err.message || err.details || err.hint)) || "");
  const base = prefix || "操作失败";
  if (!msg) return base + "：请稍后重试";
  if (/schema cache|does not exist/i.test(msg)
      && /['"](site|node_date|source|title|period_label|period_type|category|image_url)['"]/i.test(msg)) {
    return base + "：数据库缺少必需列，请先执行 sql/patch_20261129R_event_zone.sql 后刷新重试（" + msg + "）";
  }
  return base + "：" + msg;
}
/* 20261129S：原型必须挂到 window.SB 上。
   事故：这里原写成 Object.create(window.SBX || {})，而全站从来没有给 window.SBX 赋过值
   （只暴露了 window.SB）→ 原型是个空对象 → 凡是没在本文件里显式写出来的方法全部不存在，
   后台点「新增站点」直接抛 SBX_EV.addRankSite is not a function。
   换成 window.SB 之后，_srcCond / _missMark / _safeInsert / _dropMiss 这些通用工具自然继承；
   凡涉及「读写哪张表」的方法，下面一律再显式覆盖成 event_*，绝不落到 rank_* 上。 */
window.SBX_EV = Object.create(window.SB || window.SBX || {});

Object.assign(window.SBX_EV, {
    /* 20261204G：尺码类型（standard 标码 / plus 大码）列探测。
       库里还没有这一列时不报错：标码照旧看全部历史数据，大码当作空集。 */
    async rankSizeColumn() {
      if (this._szColOk !== null && this._szColOk !== undefined) return this._szColOk;
      try {
        const r = await _evClient().from("event_items").select("size_type").limit(1);
        this._szColOk = !(r && r.error);
      } catch (e) { this._szColOk = false; }
      return this._szColOk;
    },
    async rankBatchSizeColumn() {
      if (this._zbColOk !== null && this._zbColOk !== undefined) return this._zbColOk;
      try {
        const r = await _evClient().from("event_batches").select("size_type").limit(1);
        this._zbColOk = !(r && r.error);
      } catch (e) { this._zbColOk = false; }
      return this._zbColOk;
    },
    /* 标码 = size_type 为 standard 或还没标注（历史数据）；大码 = plus */
    _sizeCond(q, sizeType) {
      return sizeType === "plus" ? q.eq("size_type", "plus") : q.or("size_type.eq.standard,size_type.is.null");
    },
    /* 20261204G：尺码列是否已经就绪（前台 / 后台据此决定提示什么） */
    async sizeColumnReady() {
      let items = false, batches = false;
      try { items = !!(await this.rankSizeColumn()); } catch (e) { items = false; }
      try { batches = !!(await this.rankBatchSizeColumn()); } catch (e) { batches = false; }
      return { items: items, batches: batches };
    },
    /* 20261204G：事故修复 —— 尺码列还没加时，「大码」必须当空集 / 拒绝写入。
       以前这里退化成「不过滤」，后果有两个：
         1) 大码页把标码的数据整份读出来，看起来和标码"一模一样"；
         2) 覆盖导入 / 撤销按未过滤条件执行，会把标码的数据一起清掉。
       标码不受影响：历史数据本来就都是标码，列不存在时不过滤等于全量，口径一致。 */
    async _sizeBlocked(sizeType, kind) {
      if (String(sizeType || "") !== "plus") return false;
      const ok = kind === "batch" ? await this.rankBatchSizeColumn() : await this.rankSizeColumn();
      return !ok;
    },
    async listRankItems(filter) {
      const f = filter || {};
      /* 服务端单次查询会被截断在 1000 行（与这里写多少 limit 无关，是接口层的上限）。
         类目对比要同时取「4 个类目 × 2 周」的图，行数轻松超过 1000，
         一旦被截断就会表现为「勾了 4 个类目，下面只有 1 列有图」——
         被截掉的是哪几个类目取决于数据库返回顺序，看起来像是那几个类目没上传。
         这里改成分页取全量：按 id 升序翻页，取到不满一页为止。 */
      /* 20261109G：上限从 20000 提到 60000。
         之前 2 万行的天花板会「静默吃掉最新的数据」——按 id 升序翻页，超出的正是最后上传的那批，
         表现就是：前台能看到新传的期次，导出打标表里却没有那几周（用户传了很多图却导不出来）。
         现在把天花板抬到远高于当前数据量，并把"是否被截断"记下来，导出时明确提示，不再假装完整。 */
      const PAGE = 1000;
      /* 天花板可按调用方放开（f.max）：导出要大而全，就把上限调高；
         默认 60000 已远高于常规类目 / 期次查询的真实量级。 */
      const MAX = Math.max(1000, Number(f.max) || 60000);
      const wanted = f.limit || 0;
      /* 20261104G：列白名单是"猜"出来的优化。一旦服务端不认其中某一列，
         整条查询会以 400 整体失败，前台表现就是「一张图都没有」——这比慢严重得多。
         所以做成可降级：白名单失败立刻退回全量再取一次，并在本次会话内记住。 */
      const useSlim = () => !!f.cols && !COLS_REJECTED;
      const build = (from, to, cols) => {
        /* cols：只需要 URL 做比对时不要拉全量字段（每条记录几十个字段，上万行就是几 MB） */
        /* 20261104F：cols 由调用方指定成"渲染真正要用的列"。
           榜单页原来 select("*") 会把每条记录的几十个字段全拉回来，一个类目三周就是好几 MB，
           切类目慢的大头在这里。导出/后台那些页面仍走全量（它们要 flag_* 等列），所以默认保持 *。 */
        let q = _evClient().from("event_items").select(cols || "*");
        if (f.category) q = q.eq("category", f.category);
        else if (f.categories && f.categories.length) q = q.in("category", f.categories);
        if (f.periodType) q = q.eq("period_type", f.periodType);
        if (f.periods && f.periods.length) q = q.in("period_label", expandPeriods(f.periods));
        if (f.sites && f.sites.length) q = q.in("site", f.sites);
        if (f.sizeType && _sizeOk) q = _sizeType === "plus" ? q.eq("size_type", "plus") : q.or("size_type.eq.standard,size_type.is.null");
        if (f.source && _srcOk) q = this._srcCond(q, f.source);
        return q.order("id", { ascending: true }).range(from, to);
      };
      /* 20261113B：按数据域隔离（趋势上升榜 / 上新节奏 / 标题组词台） */
      const _srcOk = f.source ? await this.rankSourceColumn() : true;
      /* 20261204G：尺码类型过滤（标码 / 大码） */
      const _sizeType = f.sizeType ? String(f.sizeType) : "";
      const _sizeOk = _sizeType ? await this.rankSizeColumn() : false;
      /* 20261204G：大码 + 尺码列还没加 → 直接当空集，不能再"不过滤"把标码数据当大码读出来 */
      if (await this._sizeBlocked(_sizeType, "item")) return [];
      const out = [];
      this._rankTruncated = false;
      /* 列缺失自愈：已确认不存在的列（如 title / channel）不再带进 select，
         否则整条查询会被数据库整体拒绝。 */
      const colsSafe = (c) => {
        if (!c) return c;
        const list = String(c).split(",").map((x) => x.trim())
          .filter((x) => x)
          /* 20261122Z：必需维度列（站点 / 期次 / 类目 / 首图）不许被剔掉。
             以前只要会话里把它们记成"缺列"，select 里就没了 site，读回来的条目
             全都没有站点 → 前台站点菜单空、按站点过滤后一张图都不剩。 */
          .filter((x) => this._mustKeep("event_items", x) || !this._missKnow("event_items", x));
        return list.join(",") || "id";
      };

      for (let from = 0; from < MAX; from += PAGE) {
        const to = Math.min(from + PAGE, MAX) - 1;
        let res = await build(from, to, useSlim() ? colsSafe(f.cols) : "*");
        if (res.error && useSlim()) {
          /* 先分清是「某一列不存在」还是「白名单整体不被接受」：
             前者只把那一列摘掉再试，白名单留着（速度不丢）；
             后者才退回全量。以前一律退回全量，等于每次都白付一次 400。 */
          const miss = this._missName(res.error);
          if (miss) {
            this._missMark("event_items", miss);
            res = await build(from, to, colsSafe(f.cols));
          }
          if (res.error) {
            COLS_REJECTED = true;                     /* 记住：后续不再试白名单 */
            res = await build(from, to, "*");
          }
        }
        let { data, error } = res;
        /* 兜底只放宽「取哪些列」，绝不放弃筛选条件。
           20261113D 修：以前这里会退回「整表 select * 只按范围取」，
           拿到的是库里最前面 1000 行 —— 与所选类目 / 期次 / 站点完全无关。
           于是页面要么一片空白（这 1000 行恰好都不是要看的），要么数据看着"乱了"。
           现在最松的一层也只是「全列 + 去掉数据域条件」，类目 / 期次 / 站点始终保留。 */
        if (error && f.source && _srcOk) {
          const noSrc = await (async () => {
            let q2 = _evClient().from("event_items").select("*");
            if (f.category) q2 = q2.eq("category", f.category);
            else if (f.categories && f.categories.length) q2 = q2.in("category", f.categories);
            if (f.periodType) q2 = q2.eq("period_type", f.periodType);
            if (f.periods && f.periods.length) q2 = q2.in("period_label", expandPeriods(f.periods));
            if (f.sites && f.sites.length) q2 = q2.in("site", f.sites);
            if (f.sizeType && _sizeOk) q2 = _sizeType === "plus" ? q2.eq("size_type", "plus") : q2.or("size_type.eq.standard,size_type.is.null");
            return q2.order("id", { ascending: true }).range(from, to);
          })();
          if (!noSrc.error) { data = noSrc.data; error = null; }
        }
        if (error) throw new Error("读取榜单数据失败，请刷新重试");
        const rows = data || [];
        for (const r of rows) out.push(r);
        if (rows.length < PAGE) break;                  /* 已取完 */
        if (wanted && out.length >= wanted) break;      /* 调用方只要前 N 条 */
      }
      /* 取到上限还没取完 = 被截断。不要静默：调用方（导出 / 核对）要能把这件事说出来。 */
      if (out.length >= MAX) this._rankTruncated = true;
      return wanted ? out.slice(0, wanted) : out;
    },
    async rankFacetsBySource(src, periodType, sizeType) {
      const out = { sites: [], periods: [], categories: [] };
      const srcOk = src ? await this.rankSourceColumn() : false;
      const szWant = sizeType ? String(sizeType) : "";
      const szOk = szWant ? await this.rankBatchSizeColumn() : false;
      /* 20261204G：大码 + 台账没有尺码列 → 空集（否则大码页会显示整套标码的节点/类目） */
      if (szWant === "plus" && !szOk) return out;
      const per = {}, cats = {}, sites = {};
      try {
        for (let page = 0; page < 40; page++) {
          const { data, error } = await _evClient().from("event_batches").select("*")
            .order("id", { ascending: true }).range(page * 1000, page * 1000 + 999);
          if (error) break;
          const rows = data || [];
          rows.forEach((b) => {
            const bs = b && b.source != null ? String(b.source) : "";
            if (src && srcOk) {
              if (src === "rank" ? !(bs === "" || bs === "rank") : bs !== src) return;
            }
            const tp = (b && b.period_type) || "week";
            if (periodType && tp !== periodType) return;
            if (szWant && szOk) {
              const bsz = (b && b.size_type != null) ? String(b.size_type) : "";
              if (szWant === "plus" ? bsz !== "plus" : !(bsz === "" || bsz === "standard")) return;
            }
            const lb = String((b && b.period_label) || "").trim();
            if (lb) per[lb] = 1;
            const c = String((b && b.category) || "").trim();
            if (c) cats[c] = 1;
            String((b && b.site) || "").split(",").forEach((x) => {
              const v = x.trim();
              if (v) sites[v] = 1;
            });
          });
          if (rows.length < 1000) break;
        }
      } catch (e) { /* 读不到批次 → 返回空，前台按"无数据"处理 */ }
      out.periods = Object.keys(per).sort();
      out.categories = Object.keys(cats);
      out.sites = _siteCleanList(Object.keys(sites));
      return out;
    },
    async rankFacetsByType(periodType, sizeType) {
      /* 20261129S：这里原来调 this.rankFacets() —— 那是榜单域的 RPC（rank_facets 聚合的是榜单表），
         在节点榜里会把趋势上升榜的期次/类目/站点当成自己的。改成走本域的取数。 */
      const all = await this.rankFacetsBySource("event", null, sizeType);
      const out = {
        sites: (all && all.sites) || [],
        periods: (all && all.periods) || [],
        categories: (all && all.categories) || [],
      };
      if (!periodType) return out;

      const typeOf = {};          // 期次名 → 周度/月度
      const cats = {};            // 该类型下出现过的类目
      const sites = {};           // 该类型下出现过的站点
      try {
        for (let page = 0; page < 20; page++) {
          const { data, error } = await _evClient().from("event_batches")
            .select("*")
            .order("id", { ascending: true })
            .range(page * 1000, page * 1000 + 999);
          if (error) break;
          const rows = data || [];
          rows.forEach((b) => {
            const lb = String((b && b.period_label) || "").trim();
            const tp = (b && b.period_type) || "week";
            if (lb && !typeOf[lb]) typeOf[lb] = tp;
            if (tp !== periodType) return;
            const c = String((b && b.category) || "").trim();
            if (c) cats[c] = 1;
            String((b && b.site) || "").split(",").forEach((s) => {
              const v = s.trim();
              if (v) sites[v] = 1;
            });
          });
          if (rows.length < 1000) break;
        }
      } catch (e) { /* 取不到批次就全部走名称兜底 */ }

      const guess = (lb) => {
        const s = String(lb || "");
        if (/\d{1,2}\s*月/.test(s)) return "month";
        if (/^20\d{2}[-/.]\d{1,2}$/.test(s)) return "month";
        return "week";
      };
      out.periods = out.periods.filter((lb) => (typeOf[lb] || guess(lb)) === periodType);

      /* 月度是后加的独立专区，类目 / 站点一律以它自己的数据为准；
         周度沿用原有口径（不缩减），避免历史数据没有批次记录时筛选项凭空变少。 */
      if (periodType === "month") {
        const cl = Object.keys(cats);
        const sl = Object.keys(sites);
        if (cl.length) out.categories = out.categories.filter((c) => cats[c]);
        if (sl.length) out.sites = out.sites.filter((s) => sites[s]);
      }
      return out;
    },
    async rankItemFacets(src, periodType, sizeType) {
      const want = src ? String(src) : "";
      let srcOk = true;
      try {
        const probe = await _evClient().from("event_items").select("source").limit(1);
        if (probe.error) srcOk = false;
      } catch (e) { srcOk = false; }
      /* 20261204G：这个兜底以前完全不带尺码，大码页一旦触发它就会把标码的节点/类目补上来。
         现在按尺码过滤；大码 + 没有尺码列 → 空集。 */
      const szWant = sizeType ? String(sizeType) : "";
      const szOk = szWant ? await this.rankSizeColumn() : false;
      if (szWant === "plus" && !szOk) return { periods: [], categories: [], sites: [] };
      const per = {}, cats = {}, sites = {};
      const cols = "site, period_label, period_type, category" + (srcOk ? ", source" : "") + (szOk ? ", size_type" : "");
      for (let page = 0; page < 40; page++) {
        const { data, error } = await _evClient().from("event_items")
          .select(this._colList("event_items", cols))
          .order("id", { ascending: true }).range(page * 1000, page * 1000 + 999);
        if (error) break;
        const rows = data || [];
        rows.forEach((r) => {
          if (want && srcOk) {
            const s = r && r.source ? String(r.source) : "";
            const ok = want === "rank" ? (s === "" || s === "rank") : s === want;
            if (!ok) return;
          }
          if (szWant && szOk) {
            const rsz = (r && r.size_type != null) ? String(r.size_type) : "";
            if (szWant === "plus" ? rsz !== "plus" : !(rsz === "" || rsz === "standard")) return;
          }
          if (periodType) {
            const tp = (r && r.period_type) || "week";
            if (tp !== periodType) return;
          }
          const lb = String((r && r.period_label) || "").trim();
          if (lb) per[lb] = 1;
          const c = String((r && r.category) || "").trim();
          if (c) cats[c] = 1;
          String((r && r.site) || "").split(",").forEach((x) => {
            const v = x.trim();
            if (v) sites[v] = 1;
          });
        });
        if (rows.length < 1000) break;
      }
      return { periods: Object.keys(per).sort(), categories: Object.keys(cats), sites: Object.keys(sites) };
    },
    async rankItemSites(src) {
      const want = src ? String(src) : "";
      let srcOk = true;
      const out = {};
      try {
        const probe = await _evClient().from("event_items").select("site, source").limit(1);
        if (probe.error) srcOk = false;
      } catch (e) { srcOk = false; }
      const useSrc = !!(want && srcOk);
      for (let page = 0; page < 60; page++) {
        let q = useSrc
          ? _evClient().from("event_items").select(this._colList("event_items", "site, source"))
          : _evClient().from("event_items").select(this._colList("event_items", "site"));
        const { data, error } = await q.order("id", { ascending: true }).range(page * 1000, page * 1000 + 999);
        if (error) break;
        const rows = data || [];
        rows.forEach((r) => {
          if (useSrc) {
            const s = r && r.source ? String(r.source) : "";
            const ok = want === "rank" ? (s === "" || s === "rank") : s === want;
            if (!ok) return;
          }
          String((r && r.site) || "").split(",").forEach((x) => {
            const v = x.trim();
            if (v) out[v] = 1;
          });
        });
        if (rows.length < 1000) break;
      }
      return Object.keys(out);
    },
    async rankPeriodsByCategory(source, periodType, categories, sizeType) {
      const want = source ? String(source) : "";
      const bSrcOk = want ? await this.rankBatchSourceColumn() : false;
      const szWant = sizeType ? String(sizeType) : "";
      const szOk = szWant ? await this.rankBatchSizeColumn() : false;
      const cats = (categories || []).map((c) => String(c || "").trim()).filter(Boolean);
      /* 20261204G：大码 + 台账没有尺码列 → 空集 */
      if (szWant === "plus" && !szOk) return [];
      const map = new Map();
      try {
        for (let page = 0; page < 3; page++) {
          let q = _evClient().from("event_batches")
            .select("id, period_label, period_type, category" + (bSrcOk ? ", source" : "") + (szOk ? ", size_type" : ""))
            .order("id", { ascending: true })
            .range(page * 1000, page * 1000 + 999);
          if (cats.length) q = q.in("category", cats);
          const { data, error } = await q;
          if (error) break;
          const rows = data || [];
          rows.forEach((b) => {
            if (bSrcOk && want) {
              const v = String((b && b.source) || "");
              /* 趋势上升榜的历史数据 source 为空也算本域（与 _srcCond 口径一致） */
              if (want === "rank" ? (v !== "" && v !== "rank") : v !== want) return;
            }
            if (periodType && ((b && b.period_type) || "week") !== periodType) return;
            if (szWant && szOk) {
              const bsz = (b && b.size_type != null) ? String(b.size_type) : "";
              if (szWant === "plus" ? bsz !== "plus" : !(bsz === "" || bsz === "standard")) return;
            }
            const lb = String((b && b.period_label) || "").trim();
            if (lb) map.set(lb, (map.get(lb) || 0) + 1);
          });
          if (rows.length < 1000) break;
        }
      } catch (e) { /* 读不到就当没有：调用方会退回普通空态 */ }
      return Array.from(map.keys());
    },
    async rankCategoryAudit(category, periodType) {
      const cat = String(category || "").trim();
      const out = {
        total: 0, like: false, bySource: {}, byType: {}, byPeriod: {},
        byCategory: {}, reals: [], error: "",
      };
      if (!cat) return out;
      const add = (m, k) => { m[k] = (m[k] || 0) + 1; };
      const run = async (useLike) => {
        const map = { total: 0, bySource: {}, byType: {}, byPeriod: {}, byCategory: {}, err: "" };
        for (let page = 0; page < 20; page++) {
          let q = _evClient().from("event_items").select("source,period_type,period_label,category");
          if (useLike) q = q.ilike("category", "%" + cat + "%");
          else q = q.eq("category", cat);
          if (periodType) q = q.eq("period_type", periodType);
          const { data, error } = await q.order("id", { ascending: true })
            .range(page * 1000, page * 1000 + 999);
          if (error) { map.err = String((error && error.message) || "读取失败"); break; }
          const rows = data || [];
          rows.forEach((r) => {
            map.total += 1;
            const s = String((r && r.source) || "").trim();
            add(map.bySource, s || "（未标专区）");
            add(map.byType, String((r && r.period_type) || "week"));
            add(map.byPeriod, String((r && r.period_label) || "（期次为空）"));
            add(map.byCategory, String((r && r.category) || "（类目为空）"));
          });
          if (rows.length < 1000) break;
        }
        return map;
      };
      let m = await run(false);
      let usedLike = false;
      if (!m.total) {
        const m2 = await run(true);
        if (m2.total) { m = m2; usedLike = true; }
        else if (!m.err && m2.err) m = m2;
      }
      out.total = m.total;
      out.like = usedLike;
      out.bySource = m.bySource;
      out.byType = m.byType;
      out.byPeriod = m.byPeriod;
      out.byCategory = m.byCategory;
      out.error = m.err || "";
      /* 模糊命中时，把「真实类目名」按条数排序交给调用方（用来改写查询） */
      out.reals = Object.keys(out.byCategory)
        .filter((c) => c && c !== "（类目为空）")
        .sort((a, b) => out.byCategory[b] - out.byCategory[a]);
      return out;
    },
    async listRankBatches(source) {
      /* 20261113B：带上数据域，后台台账才能按域区分；库里没有该列时自动退回旧字段，
         不至于因为一列不存在整块台账打不开。
         20261113C：新增 source 参数 —— 后台上传与台账按专区彻底分开，各面板只读自己的域。 */
      /* 20261114L：列探测改成问批次表本身（以前问的是条目表，两张表补列进度不一致时必然错判） */
      const withSrc = await this.rankBatchSourceColumn();
      const withSize = await this.rankBatchSizeColumn();
      const cols = "id, period_type, period_label, category, site, rows, skipped, created_at, node_date"
        + (withSrc ? ", source" : "") + (withSize ? ", size_type" : "");
      let { data, error } = await _evClient().from("event_batches").select(cols)
        .order("created_at", { ascending: false }).limit(500);
      if (error) {
        const r2 = await _evClient().from("event_batches")
          .select("id, period_type, period_label, category, site, rows, skipped, created_at")
          .order("created_at", { ascending: false }).limit(500);
        data = r2.data; error = r2.error;
      }
      if (error) throw new Error(error.message || "读取上传记录失败");
      let list = data || [];
      if (withSrc && source) {
        const want = String(source);
        list = list.filter((b) => {
          const s = (b && b.source) ? String(b.source) : "";
          /* 空 source 是升级前的历史数据，只属于趋势上升榜 */
          return want === "rank" ? (s === "" || s === "rank") : s === want;
        });
      }
      return list;
    },
    async createRankBatch(b) {
      /* 20261204G：大码 + 尺码列还没加 → 拒绝写入。
         否则 size_type 会被「缺列自愈」剔掉，大码数据静默存成标码，两套就彻底混了。 */
      if (await this._sizeBlocked((b && b.sizeType) || "", "batch")) {
        throw new Error("数据库还缺「尺码类型」列，无法区分标码/大码：请先在数据库执行 sql/patch_20261204A_size_type.sql 再导入");
      }
      const payload = {
        period_type: b.periodType || "week",
        period_label: b.periodLabel || "",
        category: b.category || "",
        site: b.site || "",
      };
      /* 20261113B：批次也要记数据域，后台台账才能按专区分开看 */
      if (b.source) payload.source = b.source;
      /* 20261204G：批次记尺码类型（standard 标码 / plus 大码），前台左侧两个按钮按它分家 */
      payload.size_type = (b.sizeType === "plus") ? "plus" : "standard";
      /* 节点日期（可空）：前台节点下拉按它排序，黑五不会被排在双11后面 */
      if (b.node_date) payload.node_date = b.node_date;
      /* 20261113P：批次写入也走「缺列自愈」。
         以前这里是裸 insert：rank_batches 若还没有 source 列（补结构脚本没跑，
         或数据库 schema 缓存还没刷新），整条请求被拒 → 这一组导入 0 条 →
         前台一条都不会变，用户看到的就是「我明明选了类目，前台还是老类目」。
         现在缺列自动剔除重试；schema 缓存类报错再重试一次（缓存刷新后就通过了）。 */
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const ins = await this._safeInsert("event_batches", payload, "id");
        if (!ins.error) {
          const row = (ins.data && ins.data[0]) || null;
          return row && row.id;
        }
        lastErr = ins.error;
      }
      throw new Error(errHint(lastErr, "创建上传批次失败"));
    },
    async updateRankBatch(id, patch) {
      /* 20261113P：同样做缺列自愈 —— 台账更新（条数/跳过数）不能因为一列不存在就整条失败 */
      let body = Object.assign({}, patch || {});
      for (let i = 0; i < 8; i++) {
        body = this._dropMiss("event_batches", body);
        const { error } = await _evClient().from("event_batches").update(body).eq("id", id);
        if (!error) return;
        const col = this._missName(error);
        if (col && Object.prototype.hasOwnProperty.call(body, col)) { this._missMark("event_batches", col); continue; }
        throw new Error(errHint(error, "更新批次失败"));
      }
    },
    async deleteRankBatch(id) {
      const bid = String(id || "").trim();
      if (!bid) return false;
      let b = null;
      /* 20261113C：批次带了数据域，删批次时只能清「同一域」的同槽位条目，
         否则删掉标题组词台的一批，会把趋势上升榜里同槽位的榜单数据一起清掉。 */
      try {
        const r1 = await _evClient().from("event_batches")
          .select("period_type,period_label,category,site,source,size_type").eq("id", bid).limit(1);
        if (r1.error) {
          const r2 = await _evClient().from("event_batches")
            .select("period_type,period_label,category,site").eq("id", bid).limit(1);
          b = (r2.data || [])[0] || null;
        } else {
          b = (r1.data || [])[0] || null;
        }
      } catch (e) { b = null; }
      if (b) {
        const sites = String(b.site || "").split(",").map((v) => v.trim()).filter(Boolean);
        try {
          await this.clearRankSlot({
            periodType: b.period_type || "week",
            periodLabel: b.period_label || "",
            category: b.category || "",
            sizeType: b.size_type ? String(b.size_type) : "",
            sites: sites,
            /* 空 source 的历史批次都属于趋势上升榜 */
            source: b.source ? String(b.source) : "rank",
          });
        } catch (e) { /* 条目清空失败仍继续删台账，由调用方提示 */ }
      }
      const { error } = await _evClient().from("event_batches").delete().eq("id", bid);
      if (error) throw new Error(error.message || "删除失败");
      return true;
    },
    async insertRankItems(rows) {
      const list = (rows || []).filter(Boolean);
      if (!list.length) return { inserted: 0 };
      let inserted = 0;
      for (let i = 0; i < list.length; i += 300) {
        const chunk = list.slice(i, i + 300);
        const ins = await this._safeInsert("event_items", chunk, "id");
        if (!ins.error) { inserted += (ins.data || []).length; continue; }
        const error = ins.error;
        const code = String((error && (error.code != null ? error.code : "")) || "");
        // 库里若还留着旧版唯一约束（同站点/期次/类目下同一张图算重复），
        // 直接插入会整批被拒；此时改成「覆盖写入」——同键的旧行被新数据更新，不新增重复。
        // 否则会出现「有效行 200，却一条也进不去」或「只进去一部分」。
        if (code === "23505") {
          const chunk2 = chunk.map((r) => this._dropMiss("event_items", Object.assign({}, r)));
          const { data: d2, error: e2 } = await client
            .from("event_items")
            .upsert(chunk2, { onConflict: "category,site,period_type,period_label,image_url", ignoreDuplicates: false })
            .select("id");
          if (e2) throw new Error(e2.message || "写入榜单数据失败");
          inserted += (d2 || []).length;
          continue;
        }
        throw new Error(error.message || "写入榜单数据失败");
      }
      return { inserted };
    },
    async deleteRankPeriod(oldLabel, oldType, source) {
      /* 20261113C：只删本域。三个专区可能有同名期次，不限定域就会连坐。 */
      const src = source ? String(source) : "";
      const srcOk = src ? await this.rankSourceColumn() : false;
      let removed = 0;
      for (let round = 0; round < 100; round++) {
        const rows = await this.listRankItems({ periods: [oldLabel], periodType: oldType || undefined, limit: 500, source: src || undefined });
        if (!rows.length) break;
        await this.deleteRankItemsByIds(rows.map((r) => r.id));
        removed += rows.length;
        if (rows.length < 500) break;
      }
      const bSrcOk = src ? await this.rankBatchSourceColumn() : false;
      let q = _evClient().from("event_batches").select(bSrcOk ? "id, source" : "id").eq("period_label", oldLabel);
      if (oldType) q = q.eq("period_type", oldType);
      const { data, error } = await q;
      if (error) throw new Error(errHint(error, "读取批次失败"));
      let bs = data || [];
      if (src && srcOk && bSrcOk) {
        bs = bs.filter((b) => {
          const s = b && b.source ? String(b.source) : "";
          return src === "rank" ? (s === "" || s === "rank") : s === src;
        });
      }
      for (const b of bs) await this.deleteRankBatch(b.id);
      this._lastPeriodDelete = { items: removed, batches: bs.length };
      return this._lastPeriodDelete;
    },
    async deleteRankPeriodCategory(o) {
      const periodType = (o && o.periodType) || "week";
      const periodLabel = (o && o.periodLabel) || "";
      const category = (o && o.category) || "";
      const src = (o && o.source) || "";
      const srcOk = src ? await this.rankSourceColumn() : false;
      let items = 0;
      for (let round = 0; round < 400; round++) {
        let q = _evClient().from("event_items").select("id")
          .eq("period_type", periodType).eq("period_label", periodLabel).eq("category", category);
        if (src && srcOk) q = this._srcCond(q, src);
        const { data, error } = await q.limit(500);
        if (error) throw new Error(errHint(error, "读取该类目条目失败"));
        const rows = data || [];
        if (!rows.length) break;
        await this.deleteRankItemsByIds(rows.map((r) => r.id));
        items += rows.length;
        if (rows.length < 500) break;
      }
      let batches = 0;
      try {
        const bSrcOk = src ? await this.rankBatchSourceColumn() : false;
        let bq = _evClient().from("event_batches").select(bSrcOk ? "id, source" : "id")
          .eq("period_type", periodType).eq("period_label", periodLabel).eq("category", category);
        const { data } = await bq;
        let bs = data || [];
        if (src && srcOk && bSrcOk) {
          bs = bs.filter((b) => {
            const s = b && b.source ? String(b.source) : "";
            return src === "rank" ? (s === "" || s === "rank") : s === src;
          });
        }
        for (const b of bs) { await this.deleteRankBatch(b.id); batches++; }
      } catch (e) { /* 批次仅作展示，失败忽略 */ }
      return { items: items, batches: batches };
    },
    async clearRankSlot(o) {
      const periodType = (o && o.periodType) || "week";
      const periodLabel = (o && o.periodLabel) || "";
      const category = (o && o.category) || "";
      const sites = ((o && o.sites) || []).filter(v => v != null && String(v).trim() !== "");
      /* 20261113B：只清「本专区」的数据，另一专区同槽位的数据不动 */
      const src = (o && o.source) || "";
      const srcOk = src ? await this.rankSourceColumn() : true;
      /* 20261204G：同一个类目 / 节点下「标码」和「大码」是两套数据，清理时不能互相删 */
      const szWant = (o && o.sizeType) ? String(o.sizeType) : "";
      const szOk = szWant ? await this.rankSizeColumn() : false;
      /* 20261204G：大码 + 没有尺码列 → 拒绝执行。否则条件不过滤，会把标码数据当成大码清掉 */
      if (await this._sizeBlocked(szWant, "item")) {
        throw new Error("数据库还缺「尺码类型」列，无法区分标码/大码：请先在数据库执行 sql/patch_20261204A_size_type.sql 再导入");
      }
      let items = 0;
      for (let round = 0; round < 400; round++) {
        let q = _evClient().from("event_items").select("id")
          .eq("period_type", periodType).eq("period_label", periodLabel).eq("category", category);
        if (sites.length) q = q.in("site", sites);
        if (szWant && szOk) q = this._sizeCond(q, szWant);
        if (src && srcOk) q = this._srcCond(q, src);
        const { data, error } = await q.limit(500);
        if (error) throw new Error(error.message || "读取旧榜单数据失败");
        const rows = data || [];
        if (!rows.length) break;
        await this.deleteRankItemsByIds(rows.map(r => r.id));
        items += rows.length;
        if (rows.length < 500) break;
      }
      // 上传记录（批次）仅作展示用途；只有「该批次的站点完全被本次覆盖」时才一并删除
      let batches = 0;
      try {
        let bq = _evClient().from("event_batches").select("id, site")
          .eq("period_type", periodType).eq("period_label", periodLabel).eq("category", category);
        if (src && srcOk) bq = this._srcCond(bq, src);
        /* 20261204G：台账也只删同一尺码的，别把另一套的上传记录顺手删掉 */
        if (szWant && szOk) bq = this._sizeCond(bq, szWant);
        const { data } = await bq;
        for (const b of (data || [])) {
          const bs = String(b.site || "").split(",").map(s => s.trim()).filter(Boolean);
          const covered = bs.length && bs.every(s => sites.indexOf(s) >= 0);
          /* 直接删台账，不回调 deleteRankBatch：后者会再进本函数，造成递归 */
          if (covered) { await _evClient().from("event_batches").delete().eq("id", b.id); batches++; }
        }
      } catch (e) { /* 批次仅作展示，失败忽略 */ }
      return { items: items, batches: batches };
    },
    async listRankSlotUrls(o) {
      const periodType = (o && o.periodType) || "week";
      const periodLabel = (o && o.periodLabel) || "";
      const category = (o && o.category) || "";
      const sites = ((o && o.sites) || []).filter(v => v != null && String(v).trim() !== "");
      const src = (o && o.source) || "";
      const srcOk = src ? await this.rankSourceColumn() : true;
      const szWant = (o && o.sizeType) ? String(o.sizeType) : "";
      const szOk = szWant ? await this.rankSizeColumn() : false;
      /* 20261204G：大码 + 没有尺码列 → 明确拒绝（否则查重查不到，会重复插入且分不开两套） */
      if (await this._sizeBlocked(szWant, "item")) {
        throw new Error("数据库还缺「尺码类型」列，无法区分标码/大码：请先在数据库执行 sql/patch_20261204A_size_type.sql 再导入");
      }
      const urls = [];
      for (let page = 0; page < 100; page++) {
        let q = _evClient().from("event_items").select("image_url")
          .eq("period_type", periodType).eq("period_label", periodLabel).eq("category", category)
          .order("id", { ascending: true })
          .range(page * 1000, page * 1000 + 999);
        if (sites.length) q = q.in("site", sites);
        if (szWant && szOk) q = this._sizeCond(q, szWant);
        if (src && srcOk) q = this._srcCond(q, src);
        const { data, error } = await q;
        if (error) throw new Error(error.message || "读取已有榜单图失败");
        const rows = data || [];
        rows.forEach(r => { if (r.image_url) urls.push(r.image_url); });
        if (rows.length < 1000) break;
      }
      return urls;
    },
    async countRankSlot(o) {
      const periodType = (o && o.periodType) || "week";
      const periodLabel = (o && o.periodLabel) || "";
      const category = (o && o.category) || "";
      const sites = ((o && o.sites) || []).filter(v => v != null && String(v).trim() !== "");
      const src = (o && o.source) || "";
      const srcOk = src ? await this.rankSourceColumn() : true;
      const szWant = (o && o.sizeType) ? String(o.sizeType) : "";
      const szOk = szWant ? await this.rankSizeColumn() : false;
      /* 20261204G：大码 + 没有尺码列 → 按 0 条算，绝不能把标码的条数当成大码 */
      if (await this._sizeBlocked(szWant, "item")) return 0;
      try {
        let q = _evClient().from("event_items").select("id", { count: "exact", head: true })
          .eq("period_type", periodType);
        if (periodLabel) q = q.eq("period_label", periodLabel);
        if (category) q = q.eq("category", category);
        if (sites.length) q = q.in("site", sites);
        if (szWant && szOk) q = this._sizeCond(q, szWant);
        if (src && srcOk) q = this._srcCond(q, src);
        const res = await q;
        if (res && res.error) return null;
        return (res && typeof res.count === "number") ? res.count : null;
      } catch (e) { return null; }
    },
    async updateRankPeriodData(oldLabel, oldType, newLabel, newType, source) {
      const from = String(oldLabel || "").trim(), to = String(newLabel || "").trim();
      const nt = newType || oldType || "week";
      if (!to) throw new Error("期次名称不能为空。");
      if (to === from && nt === (oldType || nt)) return 0;   // 无变化，直接返回，不做任何写操作
      /* 20261113C：按数据域迁移。后台上传隔离后，同一个期次名在三个专区里都存在，
         不限定域的话改一次名会把别的专区的数据一起搬走。 */
      const src = source ? String(source) : "";
      const srcOk = src ? await this.rankSourceColumn() : false;
      // 目标期次若已有数据，拒绝静默合并（会因去重跳过 + 删原数据而丢数据）
      const exist = await this._countRankItems({ periods: [to], periodType: nt, source: src });
      if (exist > 0) throw new Error("目标期次「" + to + "」（" + (nt === "month" ? "月度" : "周度") + "）已存在 " + exist + " 条数据，为避免覆盖丢失，未执行改名。请换一个名称，或先删除该期次。");
      let moved = 0;
      for (let round = 0; round < 100; round++) {
        let q = _evClient().from("event_items").select("*").eq("period_label", from).limit(500);
        if (oldType) q = q.eq("period_type", oldType);
        if (src && srcOk) q = this._srcCond(q, src);
        const { data: rows, error } = await q;
        if (error) throw new Error(error.message || "读取榜单条目失败");
        if (!rows || !rows.length) break;
        const news = rows.map((r) => { const o = Object.assign({}, r, { period_label: to, period_type: nt }); delete o.id; delete o.created_at; return o; });
        const ids = await this._insertRankItemsStrict(news);
        if (ids.length !== news.length) {
          if (ids.length) await this.deleteRankItemsByIds(ids);
          throw new Error("改名中止：新数据未完整写入（预期 " + news.length + " 条，实际 " + ids.length + " 条），原数据已保留。");
        }
        await this.deleteRankItemsByIds(rows.map((r) => r.id));
        moved += rows.length;
        if (rows.length < 500) break;
      }
      try {
        let bq = _evClient().from("event_batches").select("id, period_type, period_label, category, site, rows, skipped, source").eq("period_label", from);
        if (oldType) bq = bq.eq("period_type", oldType);
        const { data } = await bq;
        for (const b of (data || [])) {
          /* 只迁移本域的批次；缺 source 列时退化为旧行为 */
          if (src && srcOk) {
            const bs = b.source ? String(b.source) : "";
            if (src === "rank" ? !(bs === "" || bs === "rank") : bs !== src) continue;
          }
          const payload = { period_type: nt, period_label: to, category: b.category, site: b.site, rows: b.rows, skipped: b.skipped };
          if (b.source) payload.source = b.source;
          const { error: ie } = await _evClient().from("event_batches").insert(payload);
          if (ie) throw new Error(ie.message || "批次写入失败");
          await _evClient().from("event_batches").delete().eq("id", b.id);
        }
      } catch (e) { /* 批次仅作展示，失败忽略 */ }
      this._lastPeriodRename = { moved: moved, from: from, to: to };
      return moved;
    },
    async listRankCategories(source) {
      /* 20261113C：按域列类目。后台上传分开后，趋势上升榜的类目清理不该看到、
         更不该改到上新节奏 / 标题组词台里的同名类目。 */
      const want = source ? String(source) : "";
      const srcOk = want ? await this.rankSourceColumn() : false;
      /* 20261114L：批次表用批次表自己的探测结果，别拿条目表的去凑（缺列时整条 400） */
      const bSrcOk = want ? await this.rankBatchSourceColumn() : false;
      const hit = (s) => {
        if (!want || !srcOk) return true;
        const v = s ? String(s) : "";
        return want === "rank" ? (v === "" || v === "rank") : v === want;
      };
      const hitB = (s) => {
        if (!want || !bSrcOk) return true;
        const v = s ? String(s) : "";
        return want === "rank" ? (v === "" || v === "rank") : v === want;
      };
      const map = new Map();
      const touch = (c) => {
        const name = String(c || "").trim();
        const k = name || "(未填类目)";
        if (!map.has(k)) map.set(k, { category: name, batches: 0, est: 0, rows: 0, periods: new Set() });
        return map.get(k);
      };
      let cols = "id, period_label, category, rows";
      if (bSrcOk) cols += ", source";
      let { data, error } = await _evClient().from("event_batches")
        .select(cols).limit(2000);
      if (error && bSrcOk) {
        const r2 = await _evClient().from("event_batches").select("id, period_label, category, rows").limit(2000);
        data = r2.data; error = r2.error;
      }
      if (error) throw new Error(errHint(error, "读取类目失败"));
      (data || []).forEach((b) => {
        if (!hitB(b.source)) return;
        const e = touch(b.category);
        e.batches += 1;
        e.est += (typeof b.rows === "number" ? b.rows : 0);
        if (b.period_label) e.periods.add(b.period_label);
      });
      // 兜底：台账全空时才扫条目表（旧版删除只删台账，条目会残留）。
      // 台账有数据时不再全表扫描——几万行会把面板拖成一直「正在读取类目…」。
      try {
        for (let page = 0; map.size === 0 && page < 8; page++) {
          const { data: rows, error: e2 } = await _evClient().from("event_items")
            .select(srcOk ? "category, period_label, source" : "category, period_label")
            .order("id", { ascending: true })
            .range(page * 1000, page * 1000 + 999);
          if (e2) break;
          const list = rows || [];
          list.forEach((r) => {
            if (srcOk && !hit(r.source)) return;
            const e = touch(r.category);
            e.rows += 1;
            if (r.period_label) e.periods.add(r.period_label);
          });
          if (list.length < 1000) break;
        }
      } catch (e) { /* 条目统计失败时退回台账估算口径 */ }
      return Array.from(map.values())
        .map((e) => ({ category: e.category, batches: e.batches, rows: e.rows || e.est, exact: e.rows > 0, periods: e.periods.size }))
        .sort((a, b) => (b.rows - a.rows) || String(a.category).localeCompare(String(b.category)));
    },
    async deleteRankCategory(category, source) {
      const cat = String(category || "").trim();
      if (!cat) throw new Error("类目名称不能为空。");
      const want = source ? String(source) : "";
      const srcOk = want ? await this.rankSourceColumn() : false;
      let items = 0;
      for (let round = 0; round < 400; round++) {
        let q = _evClient().from("event_items").select("id").eq("category", cat).limit(500);
        if (want && srcOk) q = this._srcCond(q, want);
        const { data, error } = await q;
        if (error) throw new Error(error.message || "读取该类目条目失败");
        const rows = data || [];
        if (!rows.length) break;
        await this.deleteRankItemsByIds(rows.map((r) => r.id));
        items += rows.length;
        if (rows.length < 500) break;
      }
      let batches = 0;
      /* 20261114L：同样的坑 —— 写死 select("id, source") 在缺列的库上必然 400，
         这里以前是直接 throw，于是"条目删完了、台账删不掉"，前台类目依旧存在。 */
      const bSrcOk = want ? await this.rankBatchSourceColumn() : false;
      const { data: bs0, error: be } = await _evClient().from("event_batches")
        .select(bSrcOk ? "id, source" : "id").eq("category", cat);
      if (be) throw new Error(errHint(be, "读取该类目批次失败"));
      let bs = bs0 || [];
      if (want && srcOk && bSrcOk) {
        bs = bs.filter((b) => {
          const s = b && b.source ? String(b.source) : "";
          return want === "rank" ? (s === "" || s === "rank") : s === want;
        });
      }
      for (const b of bs) { await this.deleteRankBatch(b.id); batches++; }
      return { items: items, batches: batches };
    },
    async renameRankCategory(from, to, source) {
      const a = String(from || "").trim(), b = String(to || "").trim();
      if (!a || !b) throw new Error("类目名称不能为空。");
      if (a === b) return 0;
      const want = source ? String(source) : "";
      const srcOk = want ? await this.rankSourceColumn() : false;
      const exist = new Set(await this.listRankCategoryUrls(b, want));
      let moved = 0;
      for (let round = 0; round < 400; round++) {
        let q = _evClient().from("event_items").select("*").eq("category", a).limit(500);
        if (want && srcOk) q = this._srcCond(q, want);
        const { data: rows, error } = await q;
        if (error) throw new Error(error.message || "读取待迁移条目失败");
        const list = rows || [];
        if (!list.length) break;
        const news = list.filter((r) => !exist.has(String(r.image_url || ""))).map((r) => {
          const o = Object.assign({}, r, { category: b });
          delete o.id; delete o.created_at; return o;
        });
        if (news.length) {
          const ids = await this._insertRankItemsStrict(news);
          if (ids.length !== news.length) {
            if (ids.length) await this.deleteRankItemsByIds(ids);
            throw new Error("合并中止：新数据未完整写入（预期 " + news.length + " 条，实际 " + ids.length + " 条），原数据已保留。");
          }
          news.forEach((r) => exist.add(String(r.image_url || "")));
        }
        await this.deleteRankItemsByIds(list.map((r) => r.id));
        moved += news.length;
        if (list.length < 500) break;
      }
      /* 20261114L：批次台账删除不能「静默失败」。
         以前这里写死 select("id, source")：库里的 rank_batches 若还没有 source 列，
         这一条就是 400，而错误被忽略 → 条目迁走了、台账还在 →
         前台类目菜单照样有「工装」，用户看到的就是"合并不了"。
         现在：按批次表真实结构取列，失败必须报出来，并且删完再复查一遍。 */
      const bSrcOk = want ? await this.rankBatchSourceColumn() : false;
      const bCols = bSrcOk ? "id, source" : "id";
      const readBatches = async () => {
        const { data, error } = await _evClient().from("event_batches").select(bCols).eq("category", a);
        if (error) throw new Error(errHint(error, "读取待合并的批次失败"));
        let list = data || [];
        if (want && bSrcOk && bSrcOk !== undefined) {
          list = list.filter((x) => {
            const s = x && x.source ? String(x.source) : "";
            return want === "rank" ? (s === "" || s === "rank") : s === want;
          });
        }
        return list;
      };
      const bsx = await readBatches();
      let bDel = 0;
      for (const x of bsx) { try { await this.deleteRankBatch(x.id); bDel += 1; } catch (e) { /* 单条失败由下面的复查兜住 */ } }
      const left = await readBatches();
      this._lastCatMerge = { from: a, to: b, moved: moved, batches: bDel, left: left.length };
      if (left.length) {
        throw new Error("已把 " + moved + " 条并入「" + b + "」，但还有 " + left.length
          + " 个批次台账没删掉，所以前台仍会显示「" + a + "」。到「已上传记录」里删掉该类目的批次即可。");
      }
      return moved;
    },
    async countRankCategory(category, source) {
      const cat = String(category || "").trim();
      if (!cat) return null;
      const want = source ? String(source) : "";
      const srcOk = want ? await this.rankSourceColumn() : false;
      try {
        let q = _evClient().from("event_items").select("id", { count: "exact", head: true }).eq("category", cat);
        if (want && srcOk) q = this._srcCond(q, want);
        const res = await q;
        if (res && res.error) return null;
        return (res && typeof res.count === "number") ? res.count : null;
      } catch (e) { return null; }
    },
    async listRankCategoryUrls(category, source) {
      const cat = String(category || "").trim();
      const urls = [];
      if (!cat) return urls;
      const want = source ? String(source) : "";
      const srcOk = want ? await this.rankSourceColumn() : false;
      for (let page = 0; page < 100; page++) {
        let q = _evClient().from("event_items").select("image_url").eq("category", cat)
          .order("id", { ascending: true }).range(page * 1000, page * 1000 + 999);
        if (want && srcOk) q = this._srcCond(q, want);
        const { data, error } = await q;
        if (error) break;
        const rows = data || [];
        rows.forEach((r) => { if (r.image_url) urls.push(r.image_url); });
        if (rows.length < 1000) break;
      }
      return urls;
    },
    async rankSelfCheck(source) {
      /* 20261113C：自检也分域 —— 在趋势上升榜面板点自检，看到的就只有这一份数据 */
      const want = source ? String(source) : "";
      const srcOk = want ? await this.rankSourceColumn() : false;
      const hit = (r) => {
        if (!want || !srcOk) return true;
        const s = r && r.source ? String(r.source) : "";
        return want === "rank" ? (s === "" || s === "rank") : s === want;
      };
      const out = { items: 0, byType: {}, byPeriod: [], byCategory: [], sites: [], categories: [], periods: [], error: "" };
      try {
        let q = _evClient().from("event_items").select("id", { count: "exact", head: true });
        if (want && srcOk) q = this._srcCond(q, want);
        const { count } = await q;
        out.items = count || 0;
      } catch (e) { out.error = "读取条目总数失败"; }
      try {
        const agg = {};
        for (let page = 0; page < 60; page++) {
          const { data, error } = await _evClient().from("event_items")
            /* 写死列名有风险：目标库只要缺其中一列，整条查询会被拒，
               自检就统计不到期次分布（表现为「自检说 0 条」而实际有数据）。
               这里改取全字段 —— 自检是低频操作，多拉几列换来「一定读得到」。 */
            .select("*").order("id", { ascending: true })
            .range(page * 1000, page * 1000 + 999);
          if (error) break;
          const rows = data || [];
          rows.forEach((r) => {
            if (!hit(r)) return;
            const tp = r.period_type || "week";
            out.byType[tp] = (out.byType[tp] || 0) + 1;
            const pk = tp + "|" + (r.period_label || "");
            agg[pk] = agg[pk] || { period_type: tp, period_label: r.period_label || "", n: 0 };
            agg[pk].n += 1;
            if (r.category) out.byCategory[r.category] = (out.byCategory[r.category] || 0) + 1;
          });
          if (rows.length < 1000) break;
        }
        out.byPeriod = Object.values(agg).sort((a, b) => b.n - a.n).slice(0, 30);
      } catch (e) { /* 明细统计失败不影响总数 */ }
      try {
        const f = await this.rankFacetsBySource(want || "rank");
        out.sites = (f && f.sites) || [];
        out.categories = (f && f.categories) || [];
        out.periods = (f && f.periods) || [];
      } catch (e) { out.error = out.error || "前台筛选清单读取失败"; }
      return out;
    },
    async rankNoSiteCount(src) {
      const want = src ? String(src) : "";
      const srcOk = want ? await this.rankSourceColumn() : false;
      let total = 0, samples = [];
      const passes = [{ isNull: true }, { eq: "" }];
      for (const p of passes) {
        for (let page = 0; page < 200; page++) {
          let q = _evClient().from("event_items").select("id, period_label, category" + (srcOk ? ", source" : ""));
          q = p.isNull ? q.is("site", null) : q.eq("site", p.eq);
          if (srcOk) q = this._srcCond(q, want);
          const { data, error } = await q.order("id", { ascending: true }).range(page * 1000, page * 1000 + 999);
          if (error) throw new Error(errHint(error, "检查缺站点数据失败"));
          const rows = data || [];
          rows.forEach((r) => {
            total++;
            if (samples.length < 12) samples.push({ period: r.period_label || "", category: r.category || "" });
          });
          if (rows.length < 1000) break;
        }
      }
      /* 批次的站点也一并体检（前台筛选清单主要来自批次） */
      let batches = 0;
      try {
        const bSrcOk = want ? await this.rankBatchSourceColumn() : false;
        for (const p of passes) {
          let q = _evClient().from("event_batches").select("id" + (bSrcOk ? ", source" : ""));
          q = p.isNull ? q.is("site", null) : q.eq("site", p.eq);
          if (bSrcOk) q = this._srcCond(q, want);
          const { data } = await q;
          batches += (data || []).length;
        }
      } catch (e) { /* 批次仅展示用途 */ }
      return { items: total, batches, samples };
    },
    async assignRankSiteToNoSite(src, site) {
      const want = src ? String(src) : "";
      const val = String(site || "").trim();
      if (!val) throw new Error("请先填写要补的站点名称");
      const srcOk = want ? await this.rankSourceColumn() : false;
      let done = 0;
      const passes = [{ isNull: true }, { eq: "" }];
      for (const p of passes) {
        for (let round = 0; round < 300; round++) {
          let q = _evClient().from("event_items").select("id" + (srcOk ? ", source" : ""));
          q = p.isNull ? q.is("site", null) : q.eq("site", p.eq);
          if (srcOk) q = this._srcCond(q, want);
          const { data, error } = await q.order("id", { ascending: true }).limit(300);
          if (error) throw new Error(errHint(error, "读取待修数据失败"));
          const ids = (data || []).map((r) => r.id);
          if (!ids.length) break;
          const up = await _evClient().from("event_items").update({ site: val }).in("id", ids);
          if (up.error) throw new Error(errHint(up.error, "补站点失败"));
          done += ids.length;
          if (ids.length < 300) break;
        }
      }
      let batches = 0;
      try {
        const bSrcOk = want ? await this.rankBatchSourceColumn() : false;
        for (const p of passes) {
          let q = _evClient().from("event_batches").select("id" + (bSrcOk ? ", source" : ""));
          q = p.isNull ? q.is("site", null) : q.eq("site", p.eq);
          if (bSrcOk) q = this._srcCond(q, want);
          const { data } = await q;
          const ids = (data || []).map((r) => r.id);
          if (ids.length) {
            const up = await _evClient().from("event_batches").update({ site: val }).in("id", ids);
            if (!up.error) batches = ids.length;
          }
        }
      } catch (e) { /* 批次仅展示用途 */ }
      return { items: done, batches };
    },
    async deleteRankItemsByScope(o) {
      const periodType = (o && o.periodType) || "week";
      const periodLabel = (o && o.periodLabel) || "";
      const category = (o && o.category) || "";
      const sites = ((o && o.sites) || []).filter(v => v != null && String(v).trim() !== "");
      /* 20261113B：按数据域删除（撤销本次导入时不能连带清掉其它专区） */
      const src = (o && o.source) || "";
      const srcOk = src ? await this.rankSourceColumn() : true;
      /* 20261204G：撤销只清「同一尺码类型」的数据，别把另一套（标码/大码）一起撤掉 */
      const szWant = (o && o.sizeType) ? String(o.sizeType) : "";
      const szOk = szWant ? await this.rankSizeColumn() : false;
      /* 20261204G：大码 + 没有尺码列 → 拒绝执行，避免把标码数据撤销掉 */
      if (await this._sizeBlocked(szWant, "item")) {
        throw new Error("数据库还缺「尺码类型」列，无法区分标码/大码：请先在数据库执行 sql/patch_20261204A_size_type.sql 再撤销");
      }
      let removed = 0;
      for (let round = 0; round < 400; round++) {
        let q = _evClient().from("event_items").select("id")
          .eq("period_type", periodType).eq("period_label", periodLabel).eq("category", category);
        if (sites.length) q = q.in("site", sites);
        if (szWant && szOk) q = this._sizeCond(q, szWant);
        if (src && srcOk) q = this._srcCond(q, src);
        const { data, error } = await q.limit(500);
        if (error) throw new Error(error.message || "读取待撤销数据失败");
        const rows = (data || []).map(r => r.id).filter(v => v != null);
        if (!rows.length) break;
        const del = await _evClient().from("event_items").delete().in("id", rows);
        if (del.error) throw new Error(del.error.message || "撤销失败");
        removed += rows.length;
        if (rows.length < 500) break;
      }
      return removed;
    },
    async deleteRankItemsByIds(ids) {
      const list = (ids || []).filter(v => v != null);
      if (!list.length) return;
      for (let i = 0; i < list.length; i += 200) {
        const { error } = await _evClient().from("event_items").delete().in("id", list.slice(i, i + 200));
        if (error) throw new Error(error.message || "删除失败");
      }
    },
    async getRankGroups() {
      const { data, error } = await client
        .from("site_settings").select("frontend_dims").eq("id", 1).maybeSingle();
      if (error || !data || !data.frontend_dims) return [];
      const raw = data.frontend_dims.event_groups;
      if (!Array.isArray(raw)) return [];
      return raw.map((g) => ({
        name: String((g && g.name) || "").trim(),
        members: (Array.isArray(g && g.members) ? g.members : []).map((m) => String(m || "").trim()).filter(Boolean),
      })).filter((g) => g.name);
    },
    async setRankGroups(list) {
      const clean = (Array.isArray(list) ? list : []).map((g) => ({
        name: String((g && g.name) || "").trim(),
        members: (Array.isArray(g && g.members) ? g.members : []).map((m) => String(m || "").trim()).filter(Boolean),
      })).filter((g) => g.name);
      const { data, error } = await client
        .from("site_settings").select("frontend_dims").eq("id", 1).maybeSingle();
      if (error) throw new Error(error.message || "读取配置失败");
      const cur = Object.assign({}, (data && data.frontend_dims) || {});
      cur.event_groups = clean;   // 只改 rank_groups 这一个键，其余配置（各维度开关）原样保留
      const up = await client
        .from("site_settings").update({ frontend_dims: cur, updated_at: new Date().toISOString() }).eq("id", 1);
      if (up.error) throw new Error(up.error.message || "保存地区分组失败");
      return clean;
    },
    async getRankHidden() {
      const clean = (a) => (Array.isArray(a) ? a : []).map((x) => String(x || "").trim()).filter(Boolean);
      const { data, error } = await _evClient().from("site_settings").select("frontend_dims").eq("id", 1).maybeSingle();
      if (error || !data || !data.frontend_dims) return { sites: [], periods: [] };
      const raw = data.frontend_dims.event_hidden || {};
      return { sites: clean(raw.sites), periods: clean(raw.periods) };
    },
    async setRankHidden(patch) {
      const cur = await this.getRankHidden();
      const p = patch || {};
      const uniq = (a) => [...new Set((Array.isArray(a) ? a : []).map((x) => String(x || "").trim()).filter(Boolean))];
      const next = {
        sites: uniq(p.sites === undefined ? cur.sites : p.sites),
        periods: uniq(p.periods === undefined ? cur.periods : p.periods),
      };
      const { data, error } = await _evClient().from("site_settings").select("frontend_dims").eq("id", 1).maybeSingle();
      if (error) throw new Error(error.message || "读取配置失败");
      const dims = Object.assign({}, (data && data.frontend_dims) || {});
      dims.event_hidden = next;    // 只改这一个键，其余配置（维度开关 / 地区分组）原样保留
      const up = await client
        .from("site_settings").update({ frontend_dims: dims, updated_at: new Date().toISOString() }).eq("id", 1);
      if (up.error) throw new Error(up.error.message || "保存显隐设置失败");
      return next;
    },
    async listRankSites() {
      const sort = (rows) => (rows || []).slice().sort((a, b) => {
        const ao = a && a.sort_order != null ? Number(a.sort_order) : 0;
        const bo = b && b.sort_order != null ? Number(b.sort_order) : 0;
        if (ao !== bo) return ao - bo;
        return String((a && a.name) || "").localeCompare(String((b && b.name) || ""), "zh-CN");
      });
      try {
        const { data, error } = await _evClient().from("rank_sites").select("*");
        if (!error) return sort(data);
      } catch (e) { /* 落到下面的兜底 */ }
      const { data, error } = await _evClient().from("rank_sites").select("name");
      if (error) throw new Error(error.message || "读取站点失败");
      return sort(data);
    },

    /* ================= 20261129S：补齐「站点维护」与「表结构探测」 =================
       事故：营销节点榜后台点「新增站点」没反应，只在顶部报
       「SBX_EV.addRankSite is not a function」；同一批缺失还有删站点、站点改名、
       排序上移下移、标题列体检、批次 source 列探测。
       站点清单是全站共用（rank_sites），这三件事直接借用榜单域的实现； */
    async addRankSite(name) { return _sbShared().addRankSite(name); },
    async removeRankSite(name) { return _sbShared().removeRankSite(name); },
    async updateRankSiteById(id, patch) { return _sbShared().updateRankSiteById(id, patch); },

    /* 站点改名要搬数据：搬的是 event_items / event_batches（不是榜单表）。
       口径与榜单域一致：先复制成功、再删原数据；目标站点已有数据则拒绝执行，绝不静默合并。 */
    async renameRankSiteData(oldName, newName) {
      const from = String(oldName || "").trim(), to = String(newName || "").trim();
      if (!to || to === from) return 0;
      const exist = await this._countRankItems({ site: to });
      if (exist > 0) throw new Error("站点「" + to + "」已存在 " + exist + " 条数据，为避免覆盖丢失，未执行改名。请换一个名称，或先删除该站点的数据。");
      let moved = 0;
      for (let round = 0; round < 100; round++) {
        const rows = await this.listRankItems({ sites: [from], limit: 500 });
        if (!rows.length) break;
        const news = rows.map((r) => { const o = Object.assign({}, r, { site: to }); delete o.id; delete o.created_at; return o; });
        const ids = await this._insertRankItemsStrict(news);
        if (ids.length !== news.length) {
          if (ids.length) await this.deleteRankItemsByIds(ids);
          throw new Error("改名中止：新数据未完整写入（预期 " + news.length + " 条，实际 " + ids.length + " 条），原数据已保留。");
        }
        await this.deleteRankItemsByIds(rows.map((r) => r.id));
        moved += rows.length;
        if (rows.length < 500) break;
      }
      if (moved) this._lastSiteRenameCount = moved;
      try {
        const { data } = await _evClient().from("event_batches")
          .select("id, period_type, period_label, category, site, rows, skipped, source, node_date").eq("site", from);
        for (const b of (data || [])) {
          const payload = { period_type: b.period_type, period_label: b.period_label, category: b.category,
                            site: to, rows: b.rows, skipped: b.skipped };
          if (b.source !== undefined && b.source !== null) payload.source = b.source;
          if (b.node_date !== undefined && b.node_date !== null) payload.node_date = b.node_date;
          const { error: ie } = await _evClient().from("event_batches").insert(payload);
          if (ie) throw new Error(ie.message || "批次写入失败");
          await _evClient().from("event_batches").delete().eq("id", b.id);
        }
      } catch (e) { /* 批次仅作展示，失败忽略（条目已迁移成功） */ }
      return moved;
    },

    /* 下面三个是「按表算」的工具，继承来的版本写死 rank_*，必须在本域改成 event_*：
       不改的后果比报错更糟 —— 类目合并 / 期次改名会把节点数据悄悄写进榜单表。 */
    async _countRankItems(opt) {
      const o = opt || {};
      try {
        let q = _evClient().from("event_items").select("id", { count: "exact", head: true });
        if (o.site) q = q.eq("site", o.site);
        const ps = o.periods || [];
        if (ps.length === 1) q = q.eq("period_label", ps[0]);
        else if (ps.length > 1) q = q.in("period_label", ps);
        if (o.periodType) q = q.eq("period_type", o.periodType);
        const src = o.source || "";
        if (src && await this.rankSourceColumn()) q = this._srcCond(q, src);
        const { count, error } = await q;
        if (error) return 0;
        return count || 0;
      } catch (e) { return 0; }
    },
    async _insertRankItemsStrict(rows) {
      const list = (rows || []).filter(Boolean);
      const ids = [];
      for (let i = 0; i < list.length; i += 200) {
        const ins = await this._safeInsert("event_items", list.slice(i, i + 200), "id");
        if (ins.error) throw new Error(errHint(ins.error, "写入榜单数据失败"));
        (ins.data || []).forEach((d) => ids.push(d.id));
      }
      return ids;
    },
    /* source / title 列探测也各问各表：拿榜单表的结论去套节点表，缺列时会整条 400 */
    async rankSourceColumn() {
      if (this._srcColOk !== null && this._srcColOk !== undefined) return this._srcColOk;
      try {
        const { data } = await _evClient().from("event_items").select("*").limit(1);
        const row = (data && data[0]) || null;
        if (row) this._srcColOk = Object.prototype.hasOwnProperty.call(row, "source");
        else {
          const r2 = await _evClient().from("event_items").select("source").limit(1);
          this._srcColOk = !r2.error;
        }
      } catch (e) { this._srcColOk = false; }
      return this._srcColOk;
    },
    async rankBatchSourceColumn() {
      if (this._batchSrcColOk !== null && this._batchSrcColOk !== undefined) return this._batchSrcColOk;
      try {
        const { data, error } = await _evClient().from("event_batches").select("*").limit(1);
        if (error) { this._batchSrcColOk = false; return false; }
        const row = (data && data[0]) || null;
        if (row) this._batchSrcColOk = Object.prototype.hasOwnProperty.call(row, "source");
        else {
          const r2 = await _evClient().from("event_batches").select("source").limit(1);
          this._batchSrcColOk = !r2.error;
        }
      } catch (e) { this._batchSrcColOk = false; }
      return this._batchSrcColOk;
    },
    async probeRankTitleColumn() {
      try {
        const { error } = await _evClient().from("event_items").select("title").limit(1);
        if (!error) return { ok: true, missing: false, message: "" };
        const msg = String((error && error.message) || "");
        if (/title/i.test(msg) && /(column|does not exist|schema|字段|列)/i.test(msg)) {
          try { this._missMark("event_items", "title"); } catch (e) {}
          return { ok: false, missing: true, message: msg };
        }
        return { ok: false, missing: false, message: msg };
      } catch (e) { return { ok: false, missing: false, message: (e && e.message) || "" }; }
    },
});

/* 节点口径：不需要「期次写法展开」（那是周次才有的问题），
   节点名一律原样比对；这里显式覆盖，避免 2026双11 被展开成一堆月份写法。 */
window.SBX_EV.listEventItems = function (filter) {
  var f = Object.assign({}, filter || {});
  f.periodType = f.periodType || "event";
  return this.listRankItems.call(this, f);
};

/* 节点下拉要按日期排：台账里可选的 node_date 一并带出来 */
(function () {
  var raw = window.SBX_EV.rankFacetsBySource;
  /* 20261204G：sizeType（standard 标码 / plus 大码）——
     两个页签各拿一套「节点 / 类目 / 站点」，历史没标尺码的数据算标码。 */
  window.SBX_EV.eventFacets = async function (periodType, sizeType) {
    var out = await raw.call(this, "event", periodType || "event", sizeType);
    var dates = {};
    var szWant = sizeType ? String(sizeType) : "";
    var szOk = false;
    if (szWant) { try { szOk = await this.rankBatchSizeColumn(); } catch (e) { szOk = false; } }
    try {
      for (var page = 0; page < 20; page++) {
        var r = await _evClient().from("event_batches")
          .select("period_label,node_date" + (szOk ? ",size_type" : ""))
          .order("id", { ascending: true }).range(page * 1000, page * 1000 + 999);
        if (r.error) break;
        var rows = r.data || [];
        rows.forEach(function (b) {
          if (szWant && szOk) {
            var bsz = (b && b.size_type != null) ? String(b.size_type) : "";
            if (szWant === "plus" ? bsz !== "plus" : !(bsz === "" || bsz === "standard")) return;
          }
          var lb = String((b && b.period_label) || "").trim();
          var d = String((b && b.node_date) || "").trim();
          if (lb && d && !dates[lb]) dates[lb] = d;
        });
        if (rows.length < 1000) break;
      }
    } catch (e) { /* 读不到日期就按上传先后排 */ }
    out.periodDates = dates;
    return out;
  };
})();

/* 20261204G：把某一批上传记录改成「标码 / 大码」。
   历史数据默认就是标码，个别批次想归到大码时用这里改（只改台账标记，不动图片数据）。 */
window.SBX_EV.setEventBatchSize = async function (id, sizeType) {
  var bid = String(id || "").trim();
  if (!bid) throw new Error("缺少批次 ID");
  var v = (sizeType === "plus") ? "plus" : "standard";
  var ok = await this.rankBatchSizeColumn();
  if (!ok) throw new Error("数据库还缺 size_type 列，请先执行 sql/patch_20261204A_size_type.sql");
  await this.updateRankBatch(bid, { size_type: v });
  return v;
};

/* 节点排序：有日期的按日期，没日期的排在后面（按名称），保证「黑五」不会被排到「双11」前面 */
window.SBX_EV.sortNodes = function (labels, dates) {
  var d = dates || {};
  var wk = function (v) { return String(v || "").trim(); };
  return (labels || []).slice().sort(function (a, b) {
    var da = d[a], db = d[b];
    if (da && db && da !== db) return da < db ? -1 : 1;
    if (da && !db) return -1;
    if (!da && db) return 1;
    return wk(a).localeCompare(wk(b), "zh-CN");
  });
};
