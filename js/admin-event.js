/* ============================================================================
 * admin-event.js —— 后台「营销节点榜」工作台（20261129R）
 * 与趋势上升榜后台同构，唯一区别：期次换成「营销节点」（可自定义、可填节点日期用于排序）。
 * 数据写独立的 event_batches / event_items（sql/patch_20261129R_event_zone.sql），不碰榜单表。
 * 原头部说明（对榜单表的描述）保留在下面，便于对照两边行为是否一致：
 * ---------------------------------------------------------------------------
 * admin-rank.js —— 后台「站内趋势上升榜单」
 * 用 Excel 上传榜单数据（叶子类目名称 / 销量站点 / 首图url / 环比绝对值 / 环比比例），
 * 自动打三种标签（潜力机会 / 趋势爆款 / 周度激增），前台「趋势上升榜」专区做国家或周次对比。
 * 依赖：admin.js（sbToast / escHtml / escAttr）、SB（supabase.js）、XLSX（vendor）
 * 说明：本文件不产生全局重名（顶层只声明一个块级作用域内的变量与函数）。
 * ==========================================================================*/
/* 20261122Z：后台新增「站点修复…」——把站点为空的历史数据补成指定站点。 */
{
  const RANK_HOT_TOP = 20;      // 趋势爆款：环比绝对值上升的前 20 名
  const RANK_SURGE_PCT = 0.2;   // 周度激增：双重提升的前 20%
  /* 20261113C：本面板只写 / 只读「趋势上升榜」这一个数据域。
     以前这里有个「数据域」下拉，可以在趋势上升榜的导入区把数据写进上新节奏或标题组词台，
     界面和台账都混在一起，很容易导错地方。现在三个专区各有自己的后台入口，
     这里固定写 rank 域，台账、类目清理、期次归并、数据自检也只作用于本域。 */
  const SOURCE = "event";
  /* 20261129T：面板标题旁的版本徽标由这里写入 —— HTML 里留空，
     所以「徽标是空的」= 浏览器在用旧版 js（这是刚踩过的坑：包已更新，页面还是旧脚本）。 */
  const BUILD = "20261223A";

  let rankSites = [];     // [{id,name,sort_order}]
  let rankCats = [];      // 台账筛选 / 导出用的类目总清单（标码字典 + 大码池）
  let evCatList = [];     // 导入下拉当前尺码那一套（20261204G：标码=字典，大码=大码池）
  let rankParsed = null;  // { rows:[], headers:[], missing:[] }
  let rankPeriods = [];   // 由上传记录聚合：[{label,type,rows,batches}]
  let rankGroups = [];    // 地区分组：[{name, members:[站点名…]}]（如「欧洲」= 英国/德国/法国…）
  /* 20261113L · 上传归属
     规则：所有人的图都能看见；但删除 / 改期次 / 批量清理只能对自己传的那批做，超管不限。
     归属记在 site_settings.frontend_dims.upload_owners 里（按批次 ID），不改表结构、不用跑 SQL。
     模块没加载时按旧行为放行，避免一次脚本加载失败让整个面板不能操作。 */
  /* 20261115B · 长列表分页
     期次清单与已上传记录一行一条，期次越积越多会把整页拉得很长。
     这里给两个列表各一个分页 key，列表本身的排序 / 取数口径一点没动，只是少画几行。
     选中态按批次 ID 记在 rankBatchSel 里，翻页不会丢——「删除选中」能一次覆盖跨页选中的项。 */
  const PG_PERIODS = "rank.periods";
  const PG_BATCHES = "rank.batches";
  const rankBatchSel = new Set();
  let rankBatchIds = [];
  function pgSlices() { return (typeof window !== "undefined" && window.Pager) ? window.Pager : null; }
  let rankPeriodGate = {};   // "type|label" → 该期次是不是全归我（false = 有别人的，不能整期次动）
  function uoOk() { return !!(window.UO && typeof window.UO.canManage === "function"); }
  function uoReady() {
    if (!uoOk()) return Promise.resolve(false);
    return window.UO.ensure().then(function () { return true; }).catch(function () { return false; });
  }
  function batchCanRun(b) {
    if (!uoOk()) return true;
    if (window.UO.isSuper()) return true;
    if (!b || b.id == null) return true;
    return window.UO.canManage("b", b.id);
  }
  function batchOwner(b) {
    if (!uoOk() || !b || b.id == null) return "";
    return window.UO.label("b", b.id);
  }
  function batchOwnerHint(b) {
    if (!uoOk() || !b || b.id == null) return "";
    return window.UO.hint("b", b.id);
  }

  /* 20261116A：被更正过的上传日期（没有就空串，列表照旧不显示） */
  function batchDayText(b) {
    try {
      if (!uoOk() || !window.UO.dateOf || !b || b.id == null) return "";
      var v = window.UO.dateOf("b", b.id);
      return v ? " · 上传日 " + v : "";
    } catch (e) { return ""; }
  }

  /* 20261116A：更正上传日期（单批 / 多批走同一套）
     只影响后台「数据统计」里的日期 / 周次 / 月份：上传人、榜单条目、打标都不动。
     权限与其它改动一致：本人或超管；历史数据只有超管能改。 */
  async function backdateBatches(ids, tipText) {
    const list = (ids || []).map((x) => String(x)).filter(Boolean);
    if (!list.length) { sbToast("先勾选要改的批次", false); return false; }
    if (!uoOk() || !window.UO.setDate) { sbToast("上传归属模块没加载，请强刷后重试", false); return false; }
    const gate = window.UO.canManageList("b", list);
    if (!gate.ok.length) { sbToast(denyTip(list.length), false); return false; }
    if (gate.denied.length && !(await uiConfirm("选中 " + list.length + " 个批次，其中 " + gate.denied.length
      + " 个不是你上传的（或属于历史数据），会被跳过，只改你能改的 " + gate.ok.length + " 个。\n继续？"))) return false;
    const cur = window.UO.dateOf("b", gate.ok[0]) || "";
    const d0 = await window.UO.askDate((tipText || "把选中的 " + gate.ok.length + " 个批次的上传日期改为："), cur);
    if (d0 == null) return false;
    const d = String(d0).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { sbToast("日期格式不对，应为 年-月-日", false); return false; }
    const res = await window.UO.setDate("b", gate.ok, d);
    if (!res.ok.length) { sbToast("日期没写进去，请刷新后重试", false); return false; }
    try { if (window.UploadDash && window.UploadDash._reset) window.UploadDash._reset(); } catch (e) { /* 忽略 */ }
    await loadRankBatches();
    rankPreviewRefresh();
    sbToast("已把 " + res.ok.length + " 个批次的上传日期改为 " + d
      + (res.denied.length ? "，跳过 " + res.denied.length + " 个非本人批次" : ""), true);
    return true;
  }
  /* 被拦下的操作统一这样提示，说清「为什么不能动、该怎么办」 */
  function denyTip(n) {
    if (window.UO && window.UO.isSuper()) return "";
    return n > 1
      ? "其中 " + n + " 项不是你上传的（或属于历史数据），只有上传人本人或超级管理员可以改动，已跳过"
      : "这条不是你上传的（或属于历史数据），只有上传人本人或超级管理员可以改动";
  }
  const rankPv = { cat: "", site: "", period: "", mode: "h", size: "m", ssize: "standard" };
  /* 站点名归一：交给公共模块，认不出时原样返回（绝不瞎猜） */
  function siteNormResolve(v, list) {
    if (typeof window !== "undefined" && window.SiteNorm) return window.SiteNorm.resolve(v, list);
    return String(v == null ? "" : v).trim();
  }
  /* 前台显隐：哪些国家站点 / 周次在前台展示（空数组 = 全部展示）
     存于 site_settings.frontend_dims.rank_hidden，随现有配置列读写 */
  let rankHidden = { sites: [], periods: [] };

  const $ = (s) => document.querySelector(s);

  /* 期次排序键（与前台 rank.js 同一套口径：周次 < 月份 < 具体日期） */
  function admPeriodKey(p) {
    const s = String(p || "").trim();
    const ym = s.match(/(20\d{2})/);
    const year = ym ? parseInt(ym[1], 10) : 0;
    let m = s.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return parseInt(m[1], 10) * 10000 + 300 + parseInt(m[2], 10) * 100 + parseInt(m[3], 10);
    m = s.match(/[Ww]\s*(\d{1,2})/) || s.match(/第?\s*(\d{1,2})\s*周/);
    if (m) return year * 10000 + 100 + parseInt(m[1], 10);
    m = s.match(/(20\d{2})\D{0,3}(\d{1,2})\s*月?$/) || s.match(/^(\d{1,2})\s*月$/);
    if (m) return year * 10000 + 200 + parseInt(m[m.length - 1], 10);
    m = s.match(/^(\d{1,3})$/);
    if (m) return year * 10000 + 100 + parseInt(m[1], 10);
    return 990000 + (s.charCodeAt(0) || 0);
  }

  /* ---------- 表头识别 ---------- */
  function normHead(h) {
    return String(h == null ? "" : h).replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").toLowerCase();
  }
  /* 表头是不是「ID / 编号」这类标识列。
     踩过的坑：表里同时有「叶子类目」和「叶子类目ID」两列，而 ID 列排在前面，
     按"含叶子类目"去找会先命中 ID 列 → 把一串数字当成类目名称存进去，
     之后前台和导出表里显示的全是数字。 */
  function isIdHead(h) {
    var x = String(h == null ? "" : h).toLowerCase();
    return /id$/i.test(x) || /(^|[^a-z])id([^a-z]|$)/i.test(x) || x.indexOf("编号") >= 0 || x.indexOf("code") >= 0;
  }
  // 返回列索引映射；识别不到返回 null
  function mapHeaderRow(cells) {
    const hs = cells.map(normHead);
    const find = (test) => hs.findIndex(test);
    /* 20261113E：环比列的表头写法比想象中杂。
       除了「环比比例 / 环比绝对值」，还有「环比涨幅、增长率、较上期、升降幅、变化率、增量、差额」等。
       认不出来 → ratio/abs 全为 null → 前台一张涨跌标签都没有，只剩「新上榜」。 */
    const iAbs = find(h => h.indexOf("环比绝对值") >= 0 || h.indexOf("绝对值") >= 0 && h.indexOf("比例") < 0
      || h.indexOf("增量") >= 0 || h.indexOf("差额") >= 0 || h === "环比绝对值");
    const iRatio = find(h => h.indexOf("环比比例") >= 0 || h.indexOf("环比涨幅") >= 0 || h.indexOf("涨幅") >= 0
      || h.indexOf("增长率") >= 0 || h.indexOf("增幅") >= 0 || h.indexOf("升降幅") >= 0
      || h.indexOf("变化率") >= 0 || h.indexOf("较上期") >= 0 || h.indexOf("较上月") >= 0 || h.indexOf("较上周") >= 0
      || (h.indexOf("比例") >= 0 && h.indexOf("绝对值") < 0));
    const iSite = find(h => h.indexOf("销量站点") >= 0 || h.indexOf("站点") >= 0 || h === "国家" || h.indexOf("国家") === 0);
    const iUrl = find(h => (h.indexOf("首图") >= 0 && h.indexOf("url") >= 0) || h === "首图url" || h.indexOf("首图") >= 0);
    /* 标题列（20261112N）：组词台要吃 rank_items.title，但原先导入完全不读这一列，
       导致「榜单导进去了、组词台却是空的」。货品名称 / 商品名称 / 标题 都认。 */
    const iTitle = find(h => h.indexOf("货品名称") >= 0 || h.indexOf("商品名称") >= 0
      || h.indexOf("商品标题") >= 0 || h === "标题" || h.indexOf("货品标题") >= 0);
    const iLeaf = find(h => h.indexOf("叶子类目") >= 0 && !isIdHead(h));
    const iCat = find(h => h.indexOf("类目") >= 0 && h.indexOf("叶子") < 0 && !isIdHead(h));
    /* 期次列（一次导入多周用）：期次 / 周次 / 周期 / 周 */
    const iPeriod = find(h => h.indexOf("期次") >= 0 || h.indexOf("周次") >= 0
      || h.indexOf("周期") >= 0 || h === "周" || h === "week" || h === "period");
    if (iAbs < 0 && iRatio < 0 && iSite < 0 && iUrl < 0) return null;
    return { abs: iAbs, ratio: iRatio, site: iSite, url: iUrl,
             leaf: iLeaf >= 0 ? iLeaf : iCat, title: iTitle, period: iPeriod };
  }
  /* 表头行识别：在前几行里挑「识别到的列最多」的那一行。
     有些整理表在表头之上还有标题行、说明行，说明文字里常出现「环比比例」「环比绝对值」这些字样，
     逐行取「第一个像表头的行」会把说明行误判成表头 → 首图URL 列找不到 → 一行也读不出来。 */
  function scoreHeaderRow(m) {
    if (!m) return 0;
    return (m.abs >= 0 ? 1 : 0) + (m.ratio >= 0 ? 1 : 0) + (m.site >= 0 ? 1 : 0)
      + (m.url >= 0 ? 1 : 0) + (m.leaf >= 0 ? 1 : 0);
  }
  function pickHeaderRow(rows) {
    let best = null, first = null;
    for (let i = 0; i < Math.min(rows.length, 8); i++) {
      const m = mapHeaderRow(rows[i] || []);
      if (!m) continue;
      if (!first) first = { idx: i, map: m, score: scoreHeaderRow(m) };
      const s = scoreHeaderRow(m);
      if (s >= 2 && (!best || s > best.score)) best = { idx: i, map: m, score: s };
    }
    return best || first;   // 一行都不够 2 列时，退回老做法（取第一个像表头的行）
  }
  // 数值解析：兼容 "52220%"、"1,234.5"、数值型
  function toNum(v) {
    if (v == null) return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    let s = String(v).trim();
    if (!s) return null;
    s = s.replace(/,/g, "").replace(/%/g, "").replace(/[，]/g, "");
    if (!/^-?\d*\.?\d+$/.test(s)) return null;
    const n = parseFloat(s);
    return isFinite(n) ? n : null;
  }

  /* ---------- 标签与名次（按「站点 + 期次 + 类目」分池计算） ---------- */
  function computeFlags(rows) {
    const pools = {};
    rows.forEach(r => { const k = r.site || "__none__"; (pools[k] = pools[k] || []).push(r); });
    Object.keys(pools).forEach(k => {
      const pool = pools[k];
      // 名次：环比比例 / 环比绝对值 各自降序
      const byRatio = pool.filter(r => r.ratio != null).sort((a, b) => b.ratio - a.ratio);
      byRatio.forEach((r, i) => { r.rank_ratio = i + 1; });
      const byAbs = pool.filter(r => r.abs_delta != null).sort((a, b) => b.abs_delta - a.abs_delta);
      byAbs.forEach((r, i) => { r.rank_abs = i + 1; });
      // 潜力机会：环比比例上升的每一条
      pool.forEach(r => { r.flag_opportunity = r.ratio != null && r.ratio > 0; });
      // 趋势爆款：环比绝对值上升的 TOP20
      byAbs.filter(r => r.abs_delta > 0).slice(0, RANK_HOT_TOP).forEach(r => { r.flag_hot = true; });
      // 周度激增：双重提升（比例上升且绝对值上升）中按环比比例降序的前 20%
      const dual = byRatio.filter(r => r.ratio > 0 && r.abs_delta != null && r.abs_delta > 0);
      const n = dual.length ? Math.max(1, Math.round(dual.length * RANK_SURGE_PCT)) : 0;
      dual.slice(0, n).forEach(r => { r.flag_surge = true; });
    });
    return rows;
  }

  /* ---------- 站点清单 ---------- */
  /* ---------- 前台显隐（站点 / 周次） ---------- */
  async function loadRankHidden() {
    try { rankHidden = await SBX_EV.getRankHidden(); }
    catch (e) { rankHidden = { sites: [], periods: [] }; }
    rankHidden = { sites: rankHidden.sites || [], periods: rankHidden.periods || [] };
  }
  function rankHiddenOn(kind, name) {
    return (rankHidden[kind] || []).indexOf(name) >= 0;
  }
  async function toggleRankHidden(kind, name) {
    const arr = (rankHidden[kind] || []).slice();
    const i = arr.indexOf(name);
    if (i >= 0) arr.splice(i, 1); else arr.push(name);
    const patch = {}; patch[kind] = arr;
    try {
      rankHidden = await SBX_EV.setRankHidden(patch);
      if (kind === "sites") renderRankSites(); else renderRankPeriods();
      fillRankPvControls();
      rankPreviewRefresh();
      sbToast(i >= 0 ? "已恢复前台展示：" + name : "已在前台隐藏：" + name, true);
    } catch (e) { sbToast((e && e.message) || "保存失败", false); }
  }
  /* ---------- 图案印花款 · 前台展示开关（20261103B） ----------
     与「视觉专区 → 标签管理」里的是同一个配置项，任一处改完另一处下次打开就是新值，
     不会出现两个开关各说各的。 */
  let rankPrintVisible = true;
  async function loadRankPrintSwitch() {
    const box = $("#ev-pattern-print-switch");
    if (!box) return;
    try { rankPrintVisible = await SB.getPatternPrintVisible(); } catch (e) { rankPrintVisible = true; }
    renderRankPrintSwitch();
  }
  function renderRankPrintSwitch() {
    const box = $("#ev-pattern-print-switch");
    if (!box) return;
    const on = rankPrintVisible !== false;
    box.innerHTML = "";
    const row = document.createElement("div");
    row.className = "fds-row" + (on ? " on" : "");
    row.innerHTML = '<span class="fds-name">图案印花款</span>'
      + '<span class="fds-switch' + (on ? " on" : "") + '"><i></i></span>'
      + '<span class="fds-state">' + (on ? "展示" : "隐藏") + '</span>';
    row.title = on ? "前台展示含印花图案的款式 · 点击关闭" : "前台已隐藏含印花图案的款式 · 点击恢复";
    row.onclick = async () => {
      /* 20261114Y：图案印花款开关按打标结果过滤前台数据 → 仅超管可改
         （与图片管理页同一口径，管理员在这里也不应绕过） */
      if (typeof guardTagData === "function" &&
        !guardTagData("无权限：「图案印花款」前台展示开关只有超级管理员可设置")) return;
      const next = !(rankPrintVisible !== false);
      rankPrintVisible = next;
      renderRankPrintSwitch();
      try {
        await SB.setPatternPrintVisible(next);
        sbToast(next ? "已开启「图案印花款」前台展示" : "已关闭「图案印花款」前台展示：含印花图案的款不再出现在前台", true);
        rankPreviewRefresh();          /* 预览即前台所见，跟着刷新 */
      } catch (e) { sbToast((e && e.message) || "保存失败", false); }
    };
    box.appendChild(row);
    const note = $("#ev-pattern-print-note");
    if (note) {
      note.innerHTML = on
        ? "当前：含印花图案的款照常展示。"
        : '当前：<b>含印花图案的款在前台不展示</b> —— 榜单列表、体征卡、覆盖率与详细报告都不再计入这些款（库里数据不受影响）。';
    }
  }

  /* 眼睛图标：前台是否展示（点一下切换） */
  function rankEyeBtn(kind, name) {
    const on = !rankHiddenOn(kind, name);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rkadm-icon rkadm-icon--eye" + (on ? "" : " off");
    b.textContent = on ? "◉" : "◌";
    b.title = on ? "前台展示中 · 点击隐藏（前台不再出现，数据保留）" : "前台已隐藏 · 点击恢复展示";
    b.onclick = () => toggleRankHidden(kind, name);
    return b;
  }

  async function loadRankSites() {
    try { rankSites = await SBX_EV.listRankSites(); } catch (e) { rankSites = []; }
    renderRankSites();
    renderRankSiteDefaults();
    if (rankGroups.length) renderRankGroups();   // 站点增删后，地区分组的成员勾选面板同步刷新
  }
  function renderRankSites() {
    const box = $("#ev-site-list");
    if (!box) return;
    box.innerHTML = "";
    if (!rankSites.length) {
      box.innerHTML = '<div class="rkadm-empty">还没有站点。在上方输入框新增（例如：美国、墨西哥、德国）。</div>';
      return;
    }
    rankSites.forEach((s, idx) => {
      const row = document.createElement("div");
      row.className = "rkadm-row";

      const name = document.createElement("input");
      name.type = "text";
      name.className = "rkadm-name";
      name.value = s.name;
      name.title = "点一下即可改名（已有数据会一起改名）";
      name.addEventListener && name.addEventListener("focus", () => name.select());
      const commit = async () => {
        const v = (name.value || "").trim();
        if (!v || v === s.name) { name.value = s.name; return; }
        if (!(await uiConfirm("把站点「" + s.name + "」改名为「" + v + "」？\n该站点已上传的榜单数据会一起改名。"))) { name.value = s.name; return; }
        try {
          await SBX_EV.updateRankSiteById(s.id, { name: v });
          await SBX_EV.renameRankSiteData(s.name, v);
          /* 地区分组里若含旧站点名，一并改名，避免分组空掉 */
          if (rankGroups.some((g) => (g.members || []).indexOf(s.name) >= 0)) {
            rankGroups.forEach((g) => {
              const i = (g.members || []).indexOf(s.name);
              if (i >= 0) g.members[i] = v;
            });
            await SBX_EV.setRankGroups(rankGroups);
          }
          await loadRankSites();
          await loadRankBatches();
          rankPreviewRefresh();
          sbToast("已改名为「" + v + "」", true);
        } catch (e) { name.value = s.name; sbToast((e && e.message) || "改名失败", false); }
      };
      name.onblur = commit;
      name.onkeydown = (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); name.blur(); }
        if (ev.key === "Escape") { name.value = s.name; name.blur(); }
      };

      const move = async (dir) => {
        const t = rankSites[idx + dir];
        if (!t) return;
        try {
          await SBX_EV.updateRankSiteById(s.id, { sort_order: t.sort_order });
          await SBX_EV.updateRankSiteById(t.id, { sort_order: s.sort_order });
          await loadRankSites(); rankPreviewRefresh();
        } catch (e) { sbToast("排序失败", false); }
      };

      const up = document.createElement("button");
      up.type = "button"; up.className = "rkadm-icon"; up.textContent = "↑"; up.title = "上移";
      up.onclick = () => move(-1);
      const down = document.createElement("button");
      down.type = "button"; down.className = "rkadm-icon"; down.textContent = "↓"; down.title = "下移";
      down.onclick = () => move(1);
      const del = document.createElement("button");
      del.type = "button"; del.className = "rkadm-icon rkadm-icon--del"; del.textContent = "✕"; del.title = "删除站点";
      del.onclick = async () => {
        if (!(await uiConfirm("删除站点「" + s.name + "」？\n（已上传的榜单数据不受影响，仅从站点清单移除）"))) return;
        try { await SBX_EV.removeRankSite(s.name); await loadRankSites(); fillRankPvControls(); rankPreviewRefresh(); sbToast("已删除站点", true); }
        catch (e) { sbToast("删除失败", false); }
      };

      row.appendChild(name); row.appendChild(rankEyeBtn("sites", s.name)); row.appendChild(up); row.appendChild(down); row.appendChild(del);
      box.appendChild(row);
    });
  }

  /* ---------- 地区分组（把多个国家并成一个地区） ---------- */
  async function loadRankGroups() {
    try { rankGroups = await SBX_EV.getRankGroups(); } catch (e) { rankGroups = []; }
    renderRankGroups();
  }
  function saveRankGroups(msg) {
    return SBX_EV.setRankGroups(rankGroups).then(() => {
      renderRankGroups();
      fillRankPvControls();
      rankPreviewRefresh();
      if (msg) sbToast(msg, true);
    }).catch((e) => sbToast((e && e.message) || "保存地区分组失败", false));
  }
  function renderRankGroups() {
    const box = $("#ev-group-list");
    if (!box) return;
    box.innerHTML = "";
    if (!rankGroups.length) {
      box.innerHTML = '<div class="rkadm-empty">还没有地区。例如新增「欧洲」，再把英国 / 德国 / 法国等勾进去；前台就能按「欧洲」整区对比，也能只看其中一个国家。</div>';
      return;
    }
    rankGroups.forEach((g, gi) => {
      const wrap = document.createElement("div");
      wrap.className = "rkadm-group";

      const row = document.createElement("div");
      row.className = "rkadm-row";

      const name = document.createElement("input");
      name.type = "text";
      name.className = "rkadm-name";
      name.value = g.name;
      name.title = "点一下即可改地区名";
      name.onfocus = () => name.select();
      const commit = async () => {
        const v = (name.value || "").trim();
        if (!v || v === g.name) { name.value = g.name; return; }
        if (rankGroups.some((x, i) => i !== gi && x.name === v)) { name.value = g.name; sbToast("已有同名地区", false); return; }
        const old = g.name;
        if (!(await uiConfirm("把地区「" + old + "」改名为「" + v + "」？\n该地区下已选的国家不受影响。"))) { name.value = old; return; }
        rankGroups[gi].name = v;
        saveRankGroups("已改名为「" + v + "」");
      };
      name.onblur = commit;
      name.onkeydown = (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); name.blur(); }
        if (ev.key === "Escape") { name.value = g.name; name.blur(); }
      };

      const cnt = document.createElement("span");
      cnt.className = "rkadm-count";
      cnt.textContent = (g.members || []).length + " 国";

      const pick = document.createElement("button");
      pick.type = "button"; pick.className = "rkadm-icon"; pick.textContent = "☑";
      pick.title = "选择该地区包含哪些国家";
      const del = document.createElement("button");
      del.type = "button"; del.className = "rkadm-icon rkadm-icon--del"; del.textContent = "✕"; del.title = "删除地区";
      del.onclick = async () => {
        if (!(await uiConfirm("删除地区「" + g.name + "」？\n（仅删除这个分组，各国家的数据与站点清单都不受影响）"))) return;
        rankGroups.splice(gi, 1);
        await saveRankGroups("已删除地区");
      };

      row.appendChild(name); row.appendChild(cnt); row.appendChild(pick); row.appendChild(del);

      /* 成员勾选面板（默认收起，点 ☑ 展开） */
      const mem = document.createElement("div");
      mem.className = "rkadm-members";
      mem.style.display = "none";
      if (!rankSites.length) {
        mem.innerHTML = '<span class="hint">（先在上方添加国家站点）</span>';
      } else {
        rankSites.forEach((s) => {
          const l = document.createElement("label");
          l.className = "chk";
          l.innerHTML = '<input type="checkbox" value="' + escAttr(s.name) + '"> ' + escHtml(s.name);
          const cb = l.querySelector("input");
          cb.checked = (g.members || []).indexOf(s.name) >= 0;
          cb.addEventListener("change", () => {
            const m = rankGroups[gi].members || (rankGroups[gi].members = []);
            const i = m.indexOf(s.name);
            if (cb.checked) { if (i < 0) m.push(s.name); } else if (i >= 0) m.splice(i, 1);
            cnt.textContent = rankGroups[gi].members.length + " 国";
            saveRankGroups();
          });
          mem.appendChild(l);
        });
      }
      pick.onclick = () => { mem.style.display = mem.style.display === "none" ? "flex" : "none"; };

      wrap.appendChild(row);
      wrap.appendChild(mem);
      box.appendChild(wrap);
    });
  }


  /* 20261205A：站点勾选记在本地 —— 上传必须严格按后台选定的站点走。
     以前勾选只存在当前页面上：面板一重建（打开面板 / 加删站点）勾选就被清空，
     下一次上传悄悄退回「按表格销量站点列逐行取」，表里的 null 就成了一个新站点。
     现在：勾选一变就记住，重建时按记住的恢复（已被删掉的站点不恢复）。 */
  function evSiteMemo(v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem("sb.event.pickSites");
        if (!raw) return [];
        var arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.map(function (x) { return String(x); }) : [];
      }
      localStorage.setItem("sb.event.pickSites", JSON.stringify((v || []).map(function (x) { return String(x); })));
    } catch (e) { /* 隐私模式忽略 */ }
    return [];
  }

  function renderRankSiteDefaults() {
    const box = $("#ev-site-defaults");
    if (!box) return;
    box.innerHTML = "";
    if (!rankSites.length) {
      box.innerHTML = '<span class="hint">（先添加站点）</span>';
      return;
    }
    const picked = evSiteMemo();
    rankSites.forEach(s => {
      const l = document.createElement("label");
      l.className = "chk";
      l.innerHTML = '<input type="checkbox" value="' + escAttr(s.name) + '"> ' + escHtml(s.name);
      const cb = l.querySelector('input');
      if (cb) {
        if (picked.indexOf(String(s.name)) >= 0) cb.checked = true;
        cb.addEventListener("change", () => {
          const cur = Array.prototype.map.call(
            box.querySelectorAll('input[type="checkbox"]:checked'), c => c.value);
          evSiteMemo(cur);
          if (rankParsed) renderRankPreview();
        });
      }
      box.appendChild(l);
    });
  }

  /* ---------- 类目下拉（复用「类目管理」，可自定义添加） ---------- */
  /* 20261113P：类目选择记在本地。
     以前下拉一重建（打开面板、改「类目管理」、导完一次）就把已选的类目丢掉，
     下一个值是「请选择类目…」或别的类目，导进去的类目和用户以为的不是同一个。
     现在：换过就记住；重建时即使它不在「类目管理」里，也补回一个选项，绝不静默丢。 */
  /* 20261204G：类目下拉按尺码分家 ——
     标码 = 原来的「类目字典」categories（一个字不改）；
     大码 = 大码专属类目池（默认空，需要哪个点「自定义添加」加一个，只在大码里出现）。
     记忆的类目也按尺码分别存，切换尺码不会把另一套的类目塞进来。 */
  const RANK_CAT_KEY = "sb.rank.pickCat";
  function curSize() {
    return (document.querySelector('input[name="ev-size"]:checked') || {}).value === "plus" ? "plus" : "standard";
  }
  function rankCatMemo(v) {
    const key = RANK_CAT_KEY + "." + curSize();
    try {
      if (v === undefined) return localStorage.getItem(key) || "";
      localStorage.setItem(key, String(v || ""));
    } catch (e) { /* 隐私模式忽略 */ }
    return "";
  }

  async function loadRankCats() {
    const sz = curSize();
    /* rankCats = 台账筛选 / 导出用的总清单（标码字典 + 大码池，两套都列，筛选才找得到）；
       evCatList = 导入下拉专用，按当前尺码只给那一套（标码字典 / 大码池）。 */
    let dict = [];
    try { dict = await SB.listActiveCats(); } catch (e) { dict = []; }
    let plusCats = [];
    try { plusCats = await SB.listSizeCats("plus"); } catch (e) { plusCats = []; }
    const merged = dict.slice();
    plusCats.forEach((n) => { if (merged.indexOf(n) < 0) merged.push(n); });
    rankCats = merged;
    evCatList = (sz === "plus") ? plusCats : dict;

    const sel = $("#ev-cat");
    if (!sel) return;
    const keep = sel.value || rankCatMemo();
    const CATS = window.CAT_SEARCH;
    let favs = [];
    if (sz !== "plus") { try { favs = await SB.myFavCats(); } catch (e) { favs = []; } }
    const ordered = CATS ? CATS.sortCats(evCatList, favs) : evCatList.map(n => ({ name: n, fav: false }));
    if (sz === "plus") {
      /* 大码默认是空的：不给「请选择类目…」之外任何标码类目，避免误以为大码也有一整套 */
      sel.innerHTML = ordered.length
        ? '<option value="">大码类目（可留空，按表格类目列）…</option>' +
          ordered.map(o => '<option value="' + escAttr(o.name) + '">' + escHtml(o.name) + '</option>').join("")
        : '<option value="">大码暂无类目：可留空按表格类目列，或点「自定义添加」</option>';
    } else {
      sel.innerHTML = '<option value="">请选择类目…</option>' +
        ordered.map(o => '<option value="' + escAttr(o.name) + '">' + (o.fav ? "★ " : "") + escHtml(o.name) + '</option>').join("");
    }
    if (keep) {
      /* 记忆的类目若不在清单里（历史/临时类目），补一个选项，别把用户的已选清掉 */
      let has = false;
      for (const op of Array.from(sel.options)) if (op.value === keep) { has = true; break; }
      if (!has) {
        const op = document.createElement("option");
        op.value = keep; op.textContent = keep + "（历史类目）";
        sel.appendChild(op);
      }
      sel.value = keep;
    }
    /* 同一行给一句口径说明：让「为什么大码只有几个类目」一眼看明白 */
    const hint = $("#ev-cat-hint");
    if (hint) {
      hint.textContent = (sz === "plus")
        ? (ordered.length
            ? "大码类目单独一套（共 " + ordered.length + " 个），只在大码里出现，不影响标码"
            : "大码类目单独一套，默认是空的：需要哪个就点「自定义添加」加一个")
        : "标码类目沿用「标签管理 → 前台类目」那一套";
    }
    /* 「自定义添加」按钮：标码那套是改全站类目字典，仍只给超管；
       大码那套只影响大码自己的下拉，负责导入的人就能维护，不对非超管藏起来。 */
    const addBtn = $("#ev-cat-add");
    if (addBtn) {
      let sup = false;
      try { sup = (typeof window.isTagSuper === "function" && !!window.isTagSuper()) || (typeof window.isSuper === "function" && !!window.isSuper()); } catch (e) { sup = false; }
      addBtn.classList.toggle("hidden", sz !== "plus" && !sup);
      addBtn.textContent = (sz === "plus") ? "自定义添加（大码）" : "自定义添加";
      addBtn.title = (sz === "plus")
        ? "新增大码专属类目（只在大码里出现，可在同一处输入同名再确认来删除）"
        : "新增类目（改前台类目字典，仅超级管理员）";
    }
    // 类目很多时先搜再选；搜索只隐藏不匹配项，不动已选中的值
    if (CATS) {
      CATS.mountBox(sel, "cat-search-rank", sz === "plus" ? "搜索大码类目…" : "搜索类目…", (v) => { CATS.kw("rank", v); CATS.filterSelect(sel, v); });
      CATS.filterSelect(sel, CATS.kw("rank"));
    }
  }

  // 读取文件为 ArrayBuffer：优先标准 API，旧内核回退 FileReader
  function readFileBuf(f) {
    if (f && typeof f.arrayBuffer === "function") return f.arrayBuffer();
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(new Error("读取文件失败"));
      fr.readAsArrayBuffer(f);
    });
  }

  // 环比比例：优先按「显示值」解析；小数视为百分比单元格（格式信息缺失时）换算为百分数
  function toRatio(v) {
    const s = (v === null || v === undefined) ? "" : String(v).trim();
    const n = toNum(v);
    if (n === null) return null;
    if (s.indexOf("%") < 0 && Math.abs(n) > 0 && Math.abs(n) < 1) return Math.round(n * 10000) / 100;
    return n;
  }

  /* 取单元格里真正的图片链接。
     很多整理表把「首图URL」列做成了超链接：单元格显示的是「查看首图」这类文字，
     真正的网址藏在超链接里（或 =HYPERLINK("网址","查看首图") 公式里）。
     只读显示文字就只会拿到「查看首图」，整列变成同一个值 → 导入时被当成重复数据全部跳过。 */
  function pickUrlFromCell(cell) {
    if (!cell) return "";
    let t = "";
    if (cell.l) {
      t = (typeof cell.l === "string") ? cell.l : (cell.l.Target || cell.l.target || "");
    } else if (cell.hyperlink) {
      t = String(cell.hyperlink);
    }
    if (!t && cell.f) {
      const m = String(cell.f).match(/HYPERLINK\(\s*"([^"]+)"/i) || String(cell.f).match(/HYPERLINK\(\s*'([^']+)'/i);
      if (m) t = m[1];
    }
    t = String(t || "").trim();
    if (t && !/^(javascript|mailto|#)/i.test(t)) return t;
    const v = String(cell.w != null ? cell.w : (cell.v != null ? cell.v : "")).trim();
    return /^https?:\/\//i.test(v) ? v : "";
  }
  const URL_PLACEHOLDER = /^(查看首图|首图|点击查看|查看图片|查看|view|open|link|图片)$/i;

  /* ---------- 解析文件 ---------- */
  async function onRankFileChange() {
    /* 20261129C：换文件 = 新的一批，先把上一批的核对池状态清掉（新一批解析完会自动弹窗） */
    try { if (window.PrintFlag && window.PrintFlag.resetImportPool) window.PrintFlag.resetImportPool($("#ev-print-pool")); } catch (e) { /* 忽略 */ }
    rankParsed = null;
    const btn = $("#ev-import");
    if (btn) btn.disabled = true;
    const tip = $("#ev-file-tip");
    const box = $("#ev-preview");
    if (box) box.innerHTML = "";
    const f = $("#ev-file").files && $("#ev-file").files[0];
    if (!f) { if (tip) tip.textContent = ""; return; }
    if (tip) tip.textContent = "正在解析 " + f.name + " …";
    try {
      const buf = await readFileBuf(f);
      const wb = XLSX.read(buf, { type: "array" });
      /* 读取「所有能识别出表头的工作表」：
         一份工作簿常按周 / 按类目分成多个 sheet，原先只读第一个，
         结果是「一次导入」只能进一部分数据，其余 sheet 被静默丢掉。 */
      const rows = [];
      let noLink = 0, placeholderOnly = 0, resolvedFromLink = 0;
      const usedSheets = [];
      let firstHead = null;
      for (const sn of wb.SheetNames) {
        const ws = wb.Sheets[sn];
        if (!ws || !ws["!ref"]) continue;
        // raw:false → 取「显示值」，这样百分比格式的单元格拿到的是 "52220%" 而不是小数
        const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
        const head = pickHeaderRow(aoa);
        if (!head) continue;                       // 说明页 / 空页：没有表头就跳过
        usedSheets.push(sn);
        if (!firstHead) firstHead = aoa[head.idx] || [];
        const rng = XLSX.utils.decode_range(ws["!ref"] || "A1");
        for (let i = head.idx + 1; i < aoa.length; i++) {
          const c = aoa[i] || [];
          const ci = head.map.url;
          let url = "";
          if (ci >= 0) {
            const cell = ws[XLSX.utils.encode_cell({ r: rng.s.r + i, c: rng.s.c + ci })];
            url = pickUrlFromCell(cell);
            if (url) resolvedFromLink++;
            const shown = String(c[ci] || "").trim();
            if (!url && URL_PLACEHOLDER.test(shown)) placeholderOnly++;
          }
          if (!url) { noLink++; continue; }
          rows.push({
            title: String(head.map.title >= 0 ? (c[head.map.title] || "") : "").trim(),
            period: String(head.map.period >= 0 ? (c[head.map.period] || "") : "").trim(),
            leaf_category: String(head.map.leaf >= 0 ? (c[head.map.leaf] || "") : "").trim(),
            site: String(head.map.site >= 0 ? (c[head.map.site] || "") : "").trim(),
            image_url: url,
            abs_delta: toNum(head.map.abs >= 0 ? c[head.map.abs] : null),
            ratio: toRatio(head.map.ratio >= 0 ? c[head.map.ratio] : null),
            hasSiteCol: head.map.site >= 0,
          });
        }
      }
      if (!usedSheets.length) {
        if (tip) tip.textContent = "❌ 未识别到表头，请确认表格含：销量站点 / 首图url / 环比绝对值 / 环比比例";
        return;
      }
      /* 20261113D：站点名归一到后台「站点管理」里的正式名字。
         「美国站 / US / 美国(US) / 美国-全托管」都写成一个「美国」，
         否则前台按站点过滤时对不上号，数据在库里却一片空白。
         清单里根本没有的写法原样保留（不猜、不改），并在预览里点名。 */
      const siteList = (rankSites || []).map(s => s && s.name).filter(Boolean);
      let siteFixed = 0;
      const siteUnknown = {};
      rows.forEach(r => {
        if (!r.site) return;
        const before = r.site;
        const after = siteNormResolve(before, siteList);
        if (after !== before) { r.site = after; siteFixed++; }
        if (siteList.length && siteList.indexOf(after) < 0 && after) siteUnknown[after] = (siteUnknown[after] || 0) + 1;
      });

      // 同一张图重复出现 → 合并后只留一条（与入库去重口径一致），提前告知
      const urlSeen = {};
      rows.forEach(r => { urlSeen[r.image_url] = (urlSeen[r.image_url] || 0) + 1; });
      const dupUrls = Object.keys(urlSeen).filter(u => urlSeen[u] > 1).length;
      const missing = [];
      /* 表头映射改从 firstHead 重新算（多 sheet 时 head 是循环内变量，出了循环不可见） */
      const hm = mapHeaderRow(firstHead || []) || {};
      const hasCol = (k) => typeof hm[k] === "number" && hm[k] >= 0;
      if (!hasCol("title")) missing.push("货品名称（标题组词台需要，缺这一列时组词台没有词可用）");
      if (!hasCol("abs")) missing.push("环比绝对值");
      if (!hasCol("ratio")) missing.push("环比比例");
      if (!hasCol("site")) missing.push("销量站点（勾选上方站点即可）");
      if (!hasCol("leaf")) missing.push("叶子类目名称（一次导入多个类目时需要）");
      const distinctSites = Object.keys(rows.reduce((m, r) => (r.site && (m[r.site] = 1), m), {}));
      let siteWarn = distinctSites.length > 1
        ? "⚠️ 表格里出现了 " + distinctSites.length + " 个站点（" + distinctSites.slice(0, 6).join("、") + (distinctSites.length > 6 ? "…" : "") + "）。若这是合计表（如欧盟），请在上方勾选目标站点，导入时会统一归入该站点。"
        : "";
      if (siteFixed) {
        siteWarn += (siteWarn ? " " : "") + "站点名已自动归一 " + siteFixed + " 行（美国站 / US / 美国(US) 都会写成「美国」），否则前台按站点筛不到。";
      }
      const _unk = Object.keys(siteUnknown);
      if (_unk.length) {
        siteWarn += (siteWarn ? " " : "") + "⚠️ 这些站点名在后台「站点管理」里没有：" + _unk.slice(0, 6).join("、")
          + (_unk.length > 6 ? "…" : "") + "（共 " + _unk.length + " 个）。请到后台把名字改成一致的，或把清单补上，否则前台会当成另一个国家单独列一列。";
      }
      const urlWarn = (placeholderOnly > 0 && rows.length === 0)
        ? "❌ 「首图URL」列里放的是「查看首图」这类文字，没有真实网址（网址没有做成可点击的超链接）。请在表格里把该列改成纯网址（https://… 文本），或给单元格加上超链接后再上传。"
        : (noLink > 0
          ? "⚠️ 有 " + noLink + " 行没读到图片网址，已跳过（这些行的「首图URL」既不是网址、也没有超链接）。"
          : "");
      rankParsed = { rows, headers: firstHead || [], missing, siteWarn, urlWarn, dupUrls, resolvedFromLink,
        fileName: f.name, sheets: usedSheets };
      renderRankPreview();
    } catch (e) {
      if (tip) tip.textContent = "❌ 解析失败：请确认是有效的 Excel（.xlsx/.xls）文件";
    }
  }

  /* ---------- 导入异常的中文解释 ----------
     数据库的报错是英文的（Could not find the 'source' column of 'rank_batches'
     in the schema cache），直接甩给用户等于没说。这里翻成「发生了什么 + 怎么办」。 */
  function explainFail(msg) {
    const s = String(msg || "");
    if (/Could not find the ['"]?([A-Za-z0-9_]+)['"]? column|schema cache/i.test(s)) {
      const m = s.match(/Could not find the ['"]?([A-Za-z0-9_]+)['"]? column/i);
      const col = m ? m[1] : "";
      return "数据库结构还没更新（缺 " + (col || "新增") + " 列），已自动跳过该列重试；"
        + "这一组没写进去，前台不会变。请执行一次「补结构」脚本（或让管理员刷新数据库表结构）后再导";
    }
    if (/等待超时|timeout/i.test(s)) return "等待超时（可能已部分写入，请核对条数后再决定是否重导）";
    if (/Failed to fetch|NetworkError|network|网络/i.test(s)) return "网络中断（检查网络后重试）";
    if (/null value in column/i.test(s)) return "表里有必填字段是空的（原表格缺列）";
    if (/23505|duplicate key/i.test(s)) return "库里还留着旧的唯一约束，写入被拒（先做一次覆盖导入即可）";
    return s.slice(0, 140);
  }

  /* ---------- 本期次「其它类目」核对 ----------
     后台选「打底/压缩」导入时，覆盖只清「本期次 · 本次所选类目」，
     同期的旧类目（比如以前按表格类目导进来的「运动功能服」）一条都不会动，
     于是前台照样显示「运动功能服」—— 用户就会以为「我选的类目没生效」。
     这里把它摆到明面上，并给一个一次性清理入口（带二次确认）。 */
  async function showOtherCats(periodType, periods, keepCats, opt) {
    const o = opt || {};
    const boxId = o.boxId || "rank-cat-alert";
    const src = o.source || SOURCE;
    const box = document.getElementById(boxId);
    if (!box) return;
    box.style.display = "none";
    box.innerHTML = "";
    if (!periods || !periods.length) return;
    let list = [];
    try { list = await SBX_EV.listRankBatches(src); } catch (e) { return; }
    const map = {};
    (list || []).forEach((b) => {
      if (String(b.period_type || "week") !== String(periodType || "week")) return;
      const p = String(b.period_label || "");
      if (!p || periods.indexOf(p) < 0) return;
      const c = String(b.category || "");
      if (keepCats && keepCats[c]) return;
      const k = p + "\u0000" + c;
      if (!map[k]) map[k] = { period: p, category: c, sites: {}, rows: 0 };
      map[k].rows += (typeof b.rows === "number" ? b.rows : 0);
      String(b.site || "").split(",").map((s) => s.trim()).filter(Boolean)
        .forEach((s) => { map[k].sites[s] = 1; });
    });
    const items = Object.keys(map).map((k) => map[k]);
    if (!items.length) return;
    /* 条数按槽位精确数一遍（批次自带的 rows 只是上次写入时的数字） */
    for (const it of items) {
      try {
        const n = await SBX_EV.countRankSlot({
          periodType: periodType, periodLabel: it.period, category: it.category,
          sites: Object.keys(it.sites), source: src,
        });
        if (typeof n === "number") it.rows = n;
      } catch (e) { /* 用批次汇总值兜底 */ }
    }
    const keep = items.filter((it) => (it.rows || 0) > 0);
    if (!keep.length) return;
    const total = keep.reduce((a, b) => a + (b.rows || 0), 0);

    box.style.display = "";
    box.style.cssText = "display:block;margin:10px 0;padding:10px 12px;border:1px solid #f0b429;"
      + "background:#fffbe8;border-radius:8px;font-size:13px;line-height:1.7";
    const head = document.createElement("div");
    head.innerHTML = "⚠️ <b>这几个期次里还有「其它类目」的旧数据（合计 " + total + " 条）</b>"
      + "—— 覆盖只清「本次所选类目」，它们不会被删除，前台会照常显示：";
    box.appendChild(head);
    const listEl = document.createElement("div");
    listEl.style.cssText = "margin:6px 0 8px;color:#8a5a00";
    listEl.textContent = keep.slice(0, 12).map((it) => it.period + " · " + (it.category || "(未填类目)") + " · " + (it.rows || 0) + " 条").join("　|　")
      + (keep.length > 12 ? "　…共 " + keep.length + " 项" : "");
    box.appendChild(listEl);
    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap";
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn-ghost small";
    del.textContent = "删除这些其它类目（前台只剩本次类目）";
    del.onclick = async () => {
      const names = keep.slice(0, 8).map((it) => it.period + " · " + (it.category || "(未填类目)")).join("\n");
      /* 20261113P：这个动作会真删数据，必须点确认；删之前提醒可先用「导出打标表」留底 */
      if (typeof uiConfirm === "function") {
        const ok = await uiConfirm("删除下列「其它类目」的全部条目和上传记录？\n\n"
          + names + (keep.length > 8 ? "\n…共 " + keep.length + " 项" : "")
          + "\n\n共 " + total + " 条，只影响本专区、只影响这些期次；删了不会自动回来。\n"
          + "（打标标签按图片地址另存，删条目不会丢标签；要留底请先「导出打标表」）");
        if (!ok) return;
      }
      del.disabled = true;
      let n = 0, bad = 0;
      for (const it of keep) {
        try {
          const r = await SBX_EV.deleteRankPeriodCategory({
            periodType: periodType, periodLabel: it.period,
            category: it.category, source: src,
          });
          n += (r && r.items) || 0;
        } catch (e) { bad += 1; }
        head.innerHTML = "正在清理其它类目… 已删 " + n + " 条" + (bad ? " · 失败 " + bad + " 项" : "");
      }
      try { if (typeof o.onDone === "function") await o.onDone(); else { await loadRankBatches(); rankPreviewRefresh(); } } catch (e) { /* 刷新失败不影响结果 */ }
      box.style.display = "none";
      box.innerHTML = "";
      sbToast("已删除其它类目 " + n + " 条" + (bad ? "，失败 " + bad + " 项" : "") + "。刷新前台即可只看到本次导入的类目。", bad === 0);
    };
    const keepBtn = document.createElement("button");
    keepBtn.type = "button";
    keepBtn.className = "btn-ghost small";
    keepBtn.textContent = "保留（知道了）";
    keepBtn.onclick = () => { box.style.display = "none"; box.innerHTML = ""; };
    bar.appendChild(del);
    bar.appendChild(keepBtn);
    box.appendChild(bar);
  }

  /* 节点榜自己的核对入口（不能挂 RankOtherCatsCheck：那是「上新节奏 / 标题组词台」
     复用趋势上升榜那份的全局名，节点榜脚本后加载会把榜单那份顶掉）。 */
  try { window.EventOtherCatsCheck = showOtherCats; } catch (e) { /* 忽略 */ }

  function renderRankPreview() {
    const tip = $("#ev-file-tip");
    const box = $("#ev-preview");
    if (!rankParsed) { if (box) box.innerHTML = ""; return; }
    const rows = rankParsed.rows;
    const withAbs = rows.filter(r => r.abs_delta != null).length;
    const withRatio = rows.filter(r => r.ratio != null).length;
    const upRatio = rows.filter(r => r.ratio != null && r.ratio > 0).length;
    const upAbs = rows.filter(r => r.abs_delta != null && r.abs_delta > 0).length;
    const dual = rows.filter(r => r.ratio > 0 && r.abs_delta > 0).length;
    const surgeN = dual ? Math.max(1, Math.round(dual * RANK_SURGE_PCT)) : 0;
    /* 表里同时带「期次」「叶子类目名称」时，可以一次导入多周多类目：
       预览里先算清楚会拆成几组，避免导完才发现类目对不上。 */
    const catSet = {}, perSet = {};
    rows.forEach(r => {
      if (r.leaf_category) catSet[r.leaf_category] = 1;
      if (r.period) perSet[r.period] = 1;
    });
    const nCats = Object.keys(catSet).length;
    const nPers = Object.keys(perSet).length;
    /* 界面选没选类目，说法完全不一样：选了就全部归到那一个类目，
       没选才会按表格里的类目各建一批（这也是类目菜单变多的唯一原因）。 */
    const pickedCat = ($("#ev-cat").value || "").trim();
    let groupNote = "";
    if (pickedCat) {
      groupNote = "全部归入类目「" + pickedCat + "」"
        + (nPers > 1 ? "，按期次拆成 " + nPers + " 批" : "")
        + (nCats > 1 ? "（表格里的 " + nCats + " 个类目只作为叶子类目记录，不会新建类目）" : "");
    } else if (nPers > 1) {
      groupNote = "未选类目 → 全部归入「其他」，按期次拆成 " + nPers + " 批"
        + "（表格里的 " + (nCats || 0) + " 个类目只存为叶子类目，不会出现在类目菜单）";
    } else if (nCats > 1) {
      groupNote = "未选类目 → 全部归入「其他」"
        + "（表格里的 " + nCats + " 个类目只存为叶子类目，不会出现在类目菜单；想归到某个正式类目，请先在上方选好类目）";
    }
    /* 期次取值的来源必须写在脸上：上方那个日历是「表格没带期次列」时的兜底，
       表格自带期次时日历可以留空。不写清楚，用户会以为必须先挑一周才能导。 */
    const perList = Object.keys(perSet);
    const _npv = (v) => (typeof normPeriodLabel === "function" ? normPeriodLabel(v) : String(v == null ? "" : v).trim());
    const perNorm = perList.map(_npv).filter((v, i, a) => v && a.indexOf(v) === i);
    const periodPicked = ($("#ev-period-label").value || "").trim();
    const periodNote = perList.length
      ? "表格自带期次：" + perNorm.slice(0, 6).join("、")
        + (perNorm.length > 6 ? " ……（共 " + perNorm.length + " 个）" : "")
        + (periodPicked ? "；你在上方选了「" + periodPicked + "」，以所选为准" : " —— 上方日历可以留空，导入时统一记作「W46」这种写法")
      : "";
    /* 20261113P：把「这次到底写进哪个类目」写成一条不可忽略的硬信息。
       以前类目只在正文里一句「全部归入类目 X」，改类目时预览不会刷新，
       用户以为选了 A，实际写进 B —— 前台自然显示 B。 */
    const slotBox = $("#ev-slot-echo");
    if (slotBox) {
      const _pt = (document.querySelector('input[name="ev-period"]:checked') || {}).value || "week";
      const _pl = ($("#ev-period-label").value || "").trim();
      const _md = (document.querySelector('input[name="ev-mode"]:checked') || {}).value || "replace";
      const _st = [...document.querySelectorAll('#ev-site-defaults input[type="checkbox"]:checked')].map(c => c.value);
      const _cat = pickedCat || "其他";
      const _per = _pl || (perNorm.length === 1 ? "表格自带「" + perNorm[0] + "」" : perNorm.length ? "表格自带的 " + perNorm.length + " 个期次" : "未定（请选期次）");
      slotBox.innerHTML = "本次写入 → 期次 <b>" + escHtml(_per) + "</b> · 类目 <b style=\"color:#0a7\">"
        + escHtml(_cat) + "</b>" + (pickedCat ? "" : "（<b>你没选类目</b>，将归入「其他」）")
        + " · 站点 <b>" + escHtml(_st.length ? _st.join("、") : "按表格站点列") + "</b>"
        + " · 方式 <b>" + (_md === "replace" ? "覆盖（先清本期次本类目旧数据）" : "追加（只补新图）") + "</b>"
        + " · " + rows.length + " 行";
      slotBox.style.cssText = "margin:8px 0;padding:8px 10px;border-radius:6px;font-size:13px;line-height:1.7;"
        + "background:" + (pickedCat ? "#f2fbf5" : "#fffbe8") + ";border:1px solid " + (pickedCat ? "#b7e3c6" : "#f0b429");
    }
    if (tip) tip.textContent = "✅ 已识别 " + rankParsed.fileName + "：共 " + rows.length + " 行"
      + (groupNote ? " · " + groupNote : "")
      + (periodNote ? " · " + periodNote : "");
    if (box) {
      box.innerHTML =
        '<div class="rank-kv">' +
        '<span>有效数据行：<b>' + rows.length + '</b></span>' +
        '<span>含环比比例：<b>' + withRatio + '</b></span>' +
        '<span>含环比绝对值：<b>' + withAbs + '</b></span>' +
        '</div>' +
        '<div class="rank-kv">' +
        '<span>潜力机会（环比比例上升）：<b>' + upRatio + '</b></span>' +
        '<span>趋势爆款（绝对值上升 TOP' + RANK_HOT_TOP + '）：<b>' + Math.min(upAbs, RANK_HOT_TOP) + '</b></span>' +
        '<span>周度激增（双重提升前 ' + Math.round(RANK_SURGE_PCT * 100) + '%）：<b>' + surgeN + '</b></span>' +
        '</div>' +
        (withRatio === 0 ? '<div class="hint rank-warn">⚠️ 整批没有读到「环比比例」列：前台只会显示「新上榜」，显示不出「环比上升 / 环比下降」。请确认表头里有「环比比例」（也认「环比涨幅 / 涨幅 / 增长率 / 较上月」这类写法）后重新导入。</div>' : '') +
        (rankParsed.missing.length ? '<div class="hint rank-warn">未识别到列：' + escHtml(rankParsed.missing.join("、")) + '</div>' : '') +
        (rankParsed.urlWarn ? '<div class="hint rank-warn">' + escHtml(rankParsed.urlWarn) + '</div>' : '') +
        (rankParsed.dupUrls ? '<div class="hint rank-warn">表格里有 ' + rankParsed.dupUrls + ' 张图重复出现，同一个地区下会合并为一条（保留环比更强的那条）。</div>' : '') +
        (rankParsed.siteWarn ? '<div class="hint rank-warn">' + escHtml(rankParsed.siteWarn) + '</div>' : '') +
        (groupNote ? '<div class="hint"><b>' + groupNote + '</b> —— 表格自带「期次」列时，上方日历可以留空；<b>类目只认上方所选</b>，表格里的类目只作为叶子类目记录，不会新增菜类目。</div>' : '') +
        (periodNote ? '<div class="hint"><b>' + escHtml(periodNote) + '</b>。期次统一成「W45」这种写法：45周、第45周 视为同一期，前台不会出现两个按钮，查询时各种写法一起匹配；表格里的期次只作兜底，<b>不会覆盖上方所选</b>。</div>' : '') +
        '<div class="hint">站点归属：<b>' + (document.querySelectorAll('#ev-site-defaults input[type="checkbox"]:checked').length ? "以「国家站点」勾选的为准 —— 整张表都算这个地区，表格里的「销量站点」列不生效" : "未勾选站点 → 按表格「销量站点」列逐行取（合计表请务必先勾选，如欧盟）") + '</b>；标签按「站点 + 期次 + 类目」分池计算（每个国家各自排名）。</div>';
    }
    const btn = $("#ev-import");
    if (btn) btn.disabled = rows.length === 0;

    /* 20261129A：导入预览 · 印花核对池。
       以前「隐藏印花款」只能靠打标结果自动判定，没打标的判不出来、打错的也改不动；
       这里在导入前就能把印花款圈出来（标记按图片地址存，导入后一直生效）。
       20261129A-02：不再铺在表单下方（会把页面拉得很长、导入按钮被推到屏幕外），
       改为只留一个按钮，点它弹窗打开；弹窗尺寸自适应屏幕，图格随宽度重排。 */
    try {
      if (window.PrintFlag && typeof window.PrintFlag.bindImportPool === "function") {
        window.PrintFlag.bindImportPool({
          host: $("#ev-print-pool"),
          button: $("#ev-print-open"),
          tip: $("#ev-print-tip"),
          rows: rows,
          autoOpen: true,           /* 20261129C：解析完自动弹出印花核对窗 */
          categoryOverride: pickedCat || "",
          per: 120
        });
      }
    } catch (e) { /* 核对池异常不影响导入本身 */ }
  }

  /* ---------- 营销节点名（自定义，可带年份）+ 节点日期（排序用） ---------- */
  /* 节点榜不按周/月切，节点名完全由人写：黑五、2026黑五、双11、2026圣诞…
     规则只有三条：不能空、不能是纯空白、同一节点名再次导入视为同一节点（覆盖/追加口径不变）。 */
  function evNodeName() {
    const el = $("#ev-node-name");
    return el ? String(el.value || "").replace(/\s+/g, " ").trim() : "";
  }
  function evNodeDate() {
    const el = $("#ev-node-date");
    const v = el ? String(el.value || "").trim() : "";
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
  }
  function syncRankPeriodLabel() {
    const lab = $("#ev-period-label");
    const name = evNodeName();
    if (lab) lab.value = name;
    const hint = $("#ev-node-hint");
    if (hint) {
      const d = evNodeDate();
      hint.textContent = !name ? "节点名必填" : (d ? "按 " + d + " 排序" : "按上传先后排序");
    }
    return name;
  }
  /* 历史节点名做成候选（datalist）：上次导过「2026黑五」，这次输 2 就能带出来，少写错。 */
  function fillEvNodeOptions() {
    const dl = $("#ev-node-options");
    if (!dl) return;
    const seen = {};
    (rankPeriods || []).forEach((p) => {
      const lb = String((p && p.label) || "").trim();
      if (!lb || seen[lb]) return;
      seen[lb] = 1;
    });
    dl.innerHTML = Object.keys(seen).sort().map((v) => '<option value="' + escAttr(v) + '"></option>').join("");
  }
  function initRankPeriodPickers() {
    const nEl = $("#ev-node-name"), dEl = $("#ev-node-date");
    if (nEl && nEl.addEventListener) nEl.addEventListener("input", syncRankPeriodLabel);
    if (dEl && dEl.addEventListener) dEl.addEventListener("change", syncRankPeriodLabel);
    syncRankPeriodLabel();
    fillEvNodeOptions();
  }

  /* ---------- 导入 ---------- */
  /* 计算「本次上传要写入的行」：站点归属展开 + 表内同一张图合并。
     纯函数（不碰页面、不发请求），便于拿真实表格做验证。
       - 勾选了站点（useMine）→ 每一行都归入勾选的站点，忽略表格里「销量站点」列的值
       - 未勾选 → 按表格里每行自带的「销量站点」取值
       - 同一站点内同一张图重复出现 → 只保留一条（mergedInFile 记录合并掉的条数） */
  function buildRankImportRows(rows, opt) {
    const o = opt || {};
    const periodType = o.periodType || "week";
    const periodLabel = o.periodLabel || "";
    const category = o.category || "";
    const sites = o.sites || [];
    const useMine = !!o.useMine && sites.length > 0;
    const out = [];
    const tableSites = {};
    let noSite = 0;
    (rows || []).forEach(r => {
      const targets = useMine ? sites : (r.site ? [r.site] : []);
      if (!targets.length) { noSite++; return; }
      if (useMine && r.site && sites.indexOf(r.site) < 0) tableSites[r.site] = 1;
      targets.forEach(s => {
        out.push({
          period_type: periodType,
          period_label: periodLabel,
          category: category,
          site: s,
          leaf_category: r.leaf_category,
          image_url: r.image_url,
          title: r.title || "",
          ratio: r.ratio,
          abs_delta: r.abs_delta,
        });
      });
    });
    const seen = {};
    const list = [];
    let mergedInFile = 0;
    out.forEach(r => {
      const k = r.site + "\u0000" + r.image_url;
      if (seen[k]) { mergedInFile++; return; }
      seen[k] = 1;
      list.push(r);
    });
    return {
      rows: list,
      mergedInFile: mergedInFile,
      noSite: noSite,
      tableSites: tableSites,
      slotSites: Object.keys(list.reduce((m, r) => (m[r.site] = 1, m), {})),
    };
  }

  /* 追加导入用：剔除库里已存在的图，只补新的 */
  function filterNotExisting(rows, existingUrls) {
    const has = {};
    (existingUrls || []).forEach(u => { if (u) has[u] = 1; });
    const list = [];
    let skipped = 0;
    (rows || []).forEach(r => { if (has[r.image_url]) { skipped++; return; } list.push(r); });
    return { rows: list, skipped: skipped };
  }

  /* 一次导入多期次 / 多类目：按「期次 + 类目」把行分组，每组各建一个上传批次。
     以前只能「一个批次 = 一个期次 + 一个类目」，所以一周 200 个类目要传 200 次；
     现在表里带「期次」「叶子类目名称」列，一次上传就能全部分好组。
     组内仍然走原来的口径（覆盖 / 追加、站点归属、同图合并），行为一致。 */
  /* 类目名归一：表格里的「叶子类目名称」常是平台全路径
     （服装、鞋靴和珠宝饰品，男士时尚，…，男士休闲运动套装），
     直接建类目会把后台菜单撑爆。统一清洗成标准类目名。 */
  /* 20261114G：类目名不做任何改写。后台选什么，写进库就是什么、前台就显示什么。
     以前这里会过一遍关键词归并表，正式类目名也可能被改写（「打底压缩」→「运动功能服」）。 */
  function normCat(x) {
    return String(x == null ? "" : x).replace(/\s+/g, " ").trim();
  }

  function groupRankRows(rows, opt) {
    const o = opt || {};
    const periodType = o.periodType || "week";
    const defPeriod = String(o.periodLabel || "").trim();
    /* 20261114G：界面所选类目原样使用，不再过 normalize。
       以前 normalize 会按关键词改写正式类目名（「打底压缩」命中「压缩」→「运动功能服」），
       于是后台明明选的是打底压缩，前台却显示运动功能服。 */
    const defCat = String(o.category == null ? "" : o.category).replace(/\s+/g, " ").trim();
    const useMine = !!o.useMine && (o.sites || []).length > 0;
    const groups = new Map();
    let noSite = 0, noCat = 0, noPeriod = 0, tableCatOverrode = 0;
    (rows || []).forEach(r => {
      /* 期次只认后台选择的期次：以前是「表格自带 || 界面所选」，
         表格里带着 第41周…W45，界面选了也白选，于是前台期次列表里冒出两种写法。
         现在界面填了就用界面，没填才用表格，并且统一成「W46」这种写法。 */
      const _np = (v) => (typeof normPeriodLabel === "function" ? normPeriodLabel(v) : String(v == null ? "" : v).trim());
      const period = _np(defPeriod) || _np(r.period);
      /* 类目归属：界面选了类目，就一律归到所选类目 —— 这一点必须优先于表格。
         以前是表格里的「叶子类目名称」优先，于是「后台明明选了类目」也没用，
         每张表里的几十个类目照样各建一批，后台类目菜单被越堆越多。
         表里的类目原文仍会存进条目的「叶子类目」字段，只是不再用来新建类目。 */
      /* 类目只来自后台选择：
         表格里的「叶子类目名称」绝不进类目 —— 否则每导一张表，平台原始类目
         （几十上百个长名字、纯数字 ID）都会变成前台菜单项，菜单越堆越多。
         原文仍写进条目的 leaf_category 便于追溯，只是不再用来建类目。
         后台一个都没选时，统一归到「其他」，绝不拿表格的值顶替。 */
      const cat = defCat || "其他";
      if (!defCat) noCat++;
      if (!period) noPeriod++;
      if (!period) return;
      if (r.leaf_category && !defCat) tableCatOverrode++;
      const targets = useMine ? o.sites : (r.site ? [r.site] : []);
      if (!targets.length) { noSite++; return; }
      const key = period + "\u0000" + cat;
      let g = groups.get(key);
      if (!g) { g = { period: period, category: cat, rows: [], siteSet: {} }; groups.set(key, g); }
      targets.forEach(site => {
        g.rows.push({
          period_type: periodType, period_label: period, category: cat, site: site,
          leaf_category: r.leaf_category, image_url: r.image_url, title: r.title || "",
          ratio: r.ratio, abs_delta: r.abs_delta, source: o.source || "rank",
        });
        g.siteSet[site] = 1;
      });
    });
    const list = Array.from(groups.values());
    list.forEach(g => { g.slotSites = Object.keys(g.siteSet); });
    return { groups: list, noSite: noSite, noCat: noCat, noPeriod: noPeriod, tableCatOverrode: tableCatOverrode };
  }

  async function doRankImport() {
    if (!rankParsed || !rankParsed.rows.length) { sbToast("请先上传并解析 Excel", false); return; }
    /* 节点榜只有一个口径：event。节点名取输入框（不用日历推周次）。 */
    const periodType = "event";
    const periodLabel = evNodeName();
    const nodeDate = evNodeDate();
    if (!periodLabel) { sbToast("请先填写营销节点名，例如「2026黑五」", false); return; }
    const category = ($("#ev-cat").value || "").trim();
    const defaults = [...document.querySelectorAll('#ev-site-defaults input[type="checkbox"]:checked')].map(c => c.value);

    /* 安全网：整批网址全都一样，说明「首图URL」列里的不是真网址（例如整列都写着「查看首图」）。 */
    const uniqUrl = Object.keys(rankParsed.rows.reduce((m, r) => (m[r.image_url] = 1, m), {})).length;
    if (rankParsed.rows.length > 1 && uniqUrl === 1) {
      sbToast("「首图URL」列里 200 行都是同一个内容（不是图片网址），无法导入。请把该列改成真实网址文本、或给单元格加超链接后再上传。", false);
      return;
    }

    const useMine = defaults.length > 0;
    const gf = groupRankRows(rankParsed.rows, {
      periodType: periodType, periodLabel: periodLabel, category: category, sites: defaults, useMine: useMine, source: SOURCE,
    });
    if (!gf.groups.length) {
      if (gf.noCat) sbToast("表格没有「叶子类目」列，且未选择类目 —— 请选一个类目，或让表格带上类目列", false);
      else if (gf.noPeriod) sbToast("请先填写营销节点名（例如「2026黑五」）", false);
      else if (gf.noSite) sbToast("表格没有「销量站点」列，且未选择默认站点", false);
      else sbToast("没有可导入的有效行", false);
      return;
    }

    const mode = (document.querySelector('input[name="ev-mode"]:checked') || {}).value === "append" ? "append" : "replace";
    /* 20261204G：这批数据属于「标码」还是「大码」——前台左侧两个按钮就是按它分家。
       默认标码；历史数据都算标码，所以老表直接导入不受影响。 */
    const sizeType = (document.querySelector('input[name="ev-size"]:checked') || {}).value === "plus" ? "plus" : "standard";
    /* 20261113C：数据域固定为趋势上升榜（本面板只管自己）。
       要导「上新节奏」请到它的面板，要导「标题组词台」请到它的面板 —— 各自的台账、清理互不影响。 */
    const btn = $("#ev-import");
    if (btn) { btn.disabled = true; btn.textContent = "导入中…"; }
    const multi = gf.groups.length > 1;
    try {
      let inserted = 0, clearedItems = 0, skippedExisting = 0, mergedInFile = 0;
      let done = 0;
      const failed = [];
      /* 回撤用：本次动过的槽位 + 覆盖前读到的旧数据（留底） */
      const undoGroups = [];
      const backupRows = [];
      let backupFail = false;
      const periodSet = {}, catSet = {};

      /* 串行导入在「一周上百个类目」时等于几百次串行网络往返，界面只显示「导入中…」
         一直不动，用户会以为卡死。改成固定并发的小池子，并把进度打到按钮上。 */
      const TOTAL = gf.groups.length;
      const CONC = 4;
      const GROUP_TIMEOUT_MS = 90000;
      let cursor = 0;
      if (btn && TOTAL > 4) btn.textContent = "导入中 0/" + TOTAL;
      if (TOTAL > 4) {
        sbToast("共 " + TOTAL + " 组，正在导入（每批同时进行 4 组）。按钮上会显示进度，导完前请不要关闭页面。", true);
      }
      const runGroup = async (g) => {
        try {
          const seen = {};
          const list = [];
          let merged = 0;
          g.rows.forEach(r => {
            const k = r.site + "\u0000" + r.image_url;
            if (seen[k]) { merged++; return; }
            seen[k] = 1; list.push(r);
          });
          computeFlags(list);

          const slot = { periodType: periodType, periodLabel: g.period, category: g.category, sites: g.slotSites, source: SOURCE, sizeType: sizeType };
          let cleared = { items: 0, batches: 0 };
          let skipped = 0;
          let rows = list;
          if (mode === "replace") {
            /* 先留底再清空：读不到旧数据时宁可不留底也要继续，
               但会标记出来，导入完成后明确提示「这次没有留底」。 */
            try {
              const old = await SBX_EV.listRankItems({
                periodType: periodType, periods: [g.period], category: g.category,
                sites: g.slotSites, max: 60000, source: SOURCE, sizeType: sizeType,
              });
              for (const r of (old || [])) backupRows.push(r);
            } catch (e) { backupFail = true; }
            cleared = await SBX_EV.clearRankSlot(slot);
          } else {
            const exist = await SBX_EV.listRankSlotUrls(slot);
            const f = filterNotExisting(list, exist);
            rows = f.rows;
            skipped = f.skipped;
          }
          const batchSite = useMine ? defaults.join(",") : g.slotSites.join(",");
          const batchId = await SBX_EV.createRankBatch({ periodType: periodType, periodLabel: g.period, category: g.category, site: batchSite, source: SOURCE, sizeType: sizeType, node_date: nodeDate || null });
          const payload = rows.map(r => {
            const o = Object.assign({}, r, { batch_id: batchId, source: SOURCE, size_type: sizeType });
            o.flag_opportunity = !!r.flag_opportunity;
            o.flag_hot = !!r.flag_hot;
            o.flag_surge = !!r.flag_surge;
            o.rank_ratio = r.rank_ratio || null;
            o.rank_abs = r.rank_abs || null;
            return o;
          });
          const res = payload.length ? await SBX_EV.insertRankItems(payload) : { inserted: 0 };
          const ins = (res && res.inserted) || 0;
          try { await SBX_EV.updateRankBatch(batchId, { rows: ins, skipped: skipped + merged }); } catch (e) { /* 统计失败不影响数据 */ }

          inserted += ins;
          clearedItems += (cleared && cleared.items) || 0;
          skippedExisting += skipped;
          mergedInFile += merged;
          done++;
          periodSet[g.period] = 1;
          catSet[g.category] = 1;
          if (ins > 0) undoGroups.push({ period: g.period, category: g.category, sites: g.slotSites, source: SOURCE, sizeType: sizeType, batchId: batchId });
          if (payload.length > 0 && ins === 0) failed.push(g.period + " · " + g.category + "：0 条写入（一条都没进库）");
        } catch (e) {
          failed.push(g.period + " · " + g.category + "：" + explainFail((e && e.message) || "失败"));
        }
      };
      /* 光靠按钮文字不够显眼（按钮在很下面，用户视线往往停在页面上方），
         这里再挂一条常驻进度：每秒刷新一次「已运行 / 完成组数 / 已写入条数」，
         即使某一组很慢，也能看到秒数在动，不会误以为卡死。 */
      const t0 = Date.now();
      let progEl = null;
      try {
        progEl = document.getElementById("rank-import-progress");
        if (!progEl && btn && btn.parentNode) {
          progEl = document.createElement("div");
          progEl.id = "rank-import-progress";
          progEl.className = "hint rank-progress";
          btn.parentNode.insertBefore(progEl, btn);
        }
      } catch (e) { progEl = null; }
      const paintBar = () => {
        if (!progEl) return;
        const sec = Math.max(0, Math.round((Date.now() - t0) / 1000));
        progEl.textContent = "⏳ 导入中 · 已运行 " + sec + " 秒 · 已完成 " + done + "/" + TOTAL
          + " 组 · 已写入 " + inserted + " 条" + (failed.length ? " · 失败 " + failed.length + " 组" : "");
      };
      paintBar();
      const ticker = setInterval(paintBar, 1000);
      try { window.__eventImportTicker = ticker; } catch (e) { /* 忽略 */ }

      const paintProgress = () => {
        if (!btn) return;
        btn.textContent = TOTAL > 4
          ? ("导入中 " + done + "/" + TOTAL + "（已写入 " + inserted + " 条）")
          : "导入中…";
      };
      await Promise.all(Array.from({ length: Math.min(CONC, TOTAL) }, async () => {
        for (;;) {
          const i = cursor++;
          if (i >= TOTAL) return;
          const g = gf.groups[i];
          /* 单组卡住也要有个上限：超时记为失败，继续下一组，不至于整批永远转。
             超时的组可能已经在服务端写入，所以文案要说明「可能已部分写入」。 */
          await Promise.race([
            runGroup(g),
            new Promise(resolve => setTimeout(() => {
              failed.push(g.period + " · " + g.category + "：" + explainFail("等待超时（可能已部分写入，请核对条数）"));
              resolve();
            }, GROUP_TIMEOUT_MS)),
          ]);
          paintProgress();
          paintBar();
        }
      }));
      clearInterval(ticker);
      try { window.__eventImportTicker = null; } catch (e) { /* 忽略 */ }
      if (progEl) { progEl.textContent = "✅ " + TOTAL + " 组已处理完 · 共 " + Math.round((Date.now() - t0) / 1000) + " 秒"; }

      /* 20261113P：导完立刻核对「这几个期次里还有哪些其它类目」。
         覆盖只清本次所选类目，同期别的类目（旧数据）会留在前台，
         以前没有任何提示，看起来就像「我选的类目没生效」。 */
      try {
        const keepMap = {};
        gf.groups.forEach((g) => { keepMap[g.category] = 1; });
        const periodsTried = Array.from(new Set(gf.groups.map((g) => g.period)));
        await showOtherCats(periodType, periodsTried, keepMap, { boxId: "ev-cat-alert", source: SOURCE });
      } catch (e) { /* 核对失败不影响导入结果提示 */ }

      const nPeriod = Object.keys(periodSet).length;
      const nCat = Object.keys(catSet).length;
      const head = multi
        ? "已按时段与类目拆成 " + gf.groups.length + " 组（期次 " + nPeriod + " 个 · 类目 " + nCat + " 个）导入："
        : "导入完成：";
      let msg;
      if (inserted === 0 && failed.length) {
        /* 全部失败时不再拼「写入「」类目，写入 0 条」这种看不懂的半句 */
        msg = head + "一条都没写进库 —— " + failed.length + " 组全部失败";
      } else {
        msg = head
          + "写入「" + Object.keys(catSet).map((c) => c || "其他").join("、") + "」类目 "
          + (useMine ? "（站点 " + defaults.join("、") + "）" : "（按表格站点列归入）")
          + "，写入 " + inserted + " 条";
      }
      if (mode === "replace" && clearedItems > 0) msg += "（已替换旧数据 " + clearedItems + " 条）";
      if (mode === "append" && skippedExisting > 0) msg += "（库里已存在 " + skippedExisting + " 条未重复写入）";
      if (mergedInFile > 0) msg += "（表内同图重复 " + mergedInFile + " 次，已合并）";
      if (failed.length) msg += " · 失败 " + failed.length + " 组：" + failed.slice(0, 3).join("；") + (failed.length > 3 ? "…" : "");
      sbToast(msg, failed.length === 0 && inserted > 0);

      /* 记录下一次可撤销的导入，并在有旧数据时自动下载留底表 */
      if (undoGroups.length) {
        const info = {
          at: Date.now(), periodType: periodType, inserted: inserted,
          groups: undoGroups, backupRows: backupRows.length, mode: mode,
        };
        setRankUndoInfo(info);
        renderRankUndo();
        if (backupRows.length) {
          try {
            const saved = exportRankBackup(backupRows, info);
            if (saved) {
              sbToast("导入前原有 " + backupRows.length + " 条数据已留底：已下载「榜单原数据留底」表。"
                + "若要还原，把这张表原样导回来即可；也可以先点「撤销本次导入」。", true);
            }
          } catch (e) {
            sbToast("留底表生成失败，但数据已记录，可点「撤销本次导入」回退。", false);
          }
        } else if (backupFail) {
          sbToast("提示：这次覆盖前未能读到旧数据，没有生成留底表。若发现数据不对，请立刻点「撤销本次导入」并停止继续导入。", false);
        }
      }

      /* 20261113L：登记上传归属（按批次 ID）。写失败不影响导入本身，
         下次打开面板时该批次会显示「历史数据」，只有超管能改 —— 宁可收紧也不误放。 */
      try {
        const bids = undoGroups.map((g) => g.batchId).filter((v) => v != null);
        if (bids.length && uoOk()) await window.UO.claim("b", bids);
      } catch (e) { /* 忽略：归属登记失败不阻断导入结果提示 */ }

      rankParsed = null;
      $("#ev-file").value = "";
      $("#ev-file-tip").textContent = "";
      $("#ev-preview").innerHTML = "";
      /* 20261129A：导入完成，核对池一并清空（标记已经按图片地址存下了，不用留在这里）
         20261129A-02：连弹窗与入口按钮一起收起来，回到干净的导入表单。 */
      try {
        if (window.PrintFlag && typeof window.PrintFlag.resetImportPool === "function") {
          window.PrintFlag.resetImportPool($("#ev-print-pool"));
        }
      } catch (e) { /* 忽略 */ }
      await loadRankBatches();
    } catch (e) {
      sbToast("导入失败：" + ((e && e.message) || "请重试"), false);
    } finally {
      /* 异常路径也要停掉进度计时器，否则文字会一直跳 */
      try { if (window.__eventImportTicker) { clearInterval(window.__eventImportTicker); window.__eventImportTicker = null; } } catch (e) { /* 忽略 */ }
      if (btn) { btn.disabled = false; btn.textContent = "导入榜单"; }
    }
  }

  /* ---------- 已上传记录：条数口径 ----------
     条数一律按「期次 + 类目 + 站点」这个槽位向数据库精确计数。
     不采用「一次性把全表拉回来自己在浏览器里数」的做法：接口单次返回有上限，
     榜单数据一多就被截断，于是上传记录显示的条数会凭空变少（几个/几十个），
     而前台是按槽位分次查的、看到的是完整的 200 条 —— 两边就会对不上。
     精确计数失败时退回批次自带条数，绝不当成 0。 */
  /* ---------- 回撤：导入前自动留底 + 一键撤销 ----------
     用户担心的场景：一次批量导入（一次可能几百组）中途失败或把类目/站点认错，
     旧数据已经被「覆盖」清掉，就再也找不回来。
     两道保护：
       ① 覆盖前先把该槽位的原有数据整份读出来，导入结束自动下载成「留底表」；
          留底表的列与导入表完全一致，原样再导入一遍即可还原。
       ② 「撤销本次导入」按钮：把本次写入的槽位整体清空，回到导入前的空状态，
          再导留底表即可回到原样。撤销不碰其它期次与类目。 */
  const RANK_UNDO_KEY = "sb.rank.lastImport";

  function rankUndoInfo() {
    try { return JSON.parse(localStorage.getItem(RANK_UNDO_KEY) || "null"); } catch (e) { return null; }
  }
  function setRankUndoInfo(o) {
    try {
      if (o) localStorage.setItem(RANK_UNDO_KEY, JSON.stringify(o));
      else localStorage.removeItem(RANK_UNDO_KEY);
    } catch (e) { /* 无痕模式等不可写时忽略 */ }
  }
  function rankUndoText(info) {
    if (!info) return "";
    let when = "";
    try {
      const t = new Date(info.at);
      const p2 = (n) => String(n).padStart(2, "0");
      when = (t.getMonth() + 1) + "-" + t.getDate() + " " + p2(t.getHours()) + ":" + p2(t.getMinutes());
    } catch (e) { when = ""; }
    return "最近一次导入：" + (when ? when + " · " : "")
      + (info.groups || []).length + " 组 · 写入 " + info.inserted + " 条"
      + (info.backupRows > 0
        ? " · 原数据 " + info.backupRows + " 条已随留底表下载"
        : " · 这些槽位导入前没有数据");
  }
  function renderRankUndo() {
    const btn = $("#ev-undo"), tip = $("#ev-undo-tip");
    const info = rankUndoInfo();
    if (btn) {
      if (info && (info.groups || []).length) {
        btn.style.display = "";
        btn.textContent = "撤销本次导入（" + info.inserted + " 条）";
      } else {
        btn.style.display = "none";
      }
    }
    if (tip) tip.textContent = info ? rankUndoText(info) : "";
  }

  /* 把导入前读到的旧数据写成与导入表同结构的表格，供还原时原样导入 */
  function exportRankBackup(rows, info) {
    if (!window.XLSX) return false;
    const header = ["期次", "叶子类目名称", "销量站点", "首图url", "货品名称", "环比比例", "环比绝对值"];
    const body = (rows || []).map((r) => [
      r.period_label || "", r.category || "", r.site || "", r.image_url || "", r.title || "",
      (r.rank_ratio === null || r.rank_ratio === undefined || r.rank_ratio === "") ? "" : (String(r.rank_ratio) + "%"),
      (r.rank_abs === null || r.rank_abs === undefined) ? "" : r.rank_abs,
    ]);
    const ws = XLSX.utils.aoa_to_sheet([header].concat(body));
    const note = XLSX.utils.aoa_to_sheet([
      ["导入前留底（原样可再导入）"],
      [""],
      ["用途", "这张表是「本次导入之前」库里的原有数据，覆盖前的快照。"],
      ["还原方法", "到「趋势上升榜」导入区，用这张表按原样导入：期次与类目列已带，站点一个都不勾，模式选覆盖。"],
      ["导入时间", info && info.at ? new Date(info.at).toLocaleString() : new Date().toLocaleString()],
      ["本次写入", info ? info.inserted : ""],
      ["留底条数", body.length],
      ["涉及槽位", (info && info.groups ? info.groups.map((g) => g.period + " · " + g.category).join("；") : "")],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "原数据");
    XLSX.utils.book_append_sheet(wb, note, "说明");
    const d = new Date();
    const stamp = "" + d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0")
      + "_" + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0");
    XLSX.writeFile(wb, "榜单原数据留底_" + stamp + ".xlsx");
    return true;
  }

  async function doRankUndo() {
    const info = rankUndoInfo();
    const groups = (info && info.groups) || [];
    if (!groups.length) { sbToast("没有可撤销的导入记录", false); return; }
    const ask = "撤销这次导入？\n\n"
      + "将清空本次写入的 " + info.inserted + " 条（" + groups.length + " 组）。"
      + (info.backupRows > 0
        ? "\n\n导入前的原数据已留底在那份「榜单原数据留底」表里 —— 撤销后把那张表原样导入，就能还原。"
        : "\n\n这些槽位导入前本来就没有数据，撤销后即为空。")
      + "\n\n不会影响其它期次与类目。";
    /* 只用站内确认弹窗：原生 confirm 会被浏览器拦成「阻止此页面创建更多对话框」，
       并且在部分环境里直接返回 false，看起来就像按钮点了没反应。 */
    if (typeof uiConfirm !== "function") {
      sbToast("确认弹窗未加载，请强刷页面后重试（未做任何删除）", false);
      return;
    }
    let ok = false;
    try { ok = await uiConfirm(ask); } catch (e) { ok = false; }
    if (!ok) return;

    const btn = $("#ev-undo");
    if (btn) { btn.disabled = true; btn.textContent = "撤销中…"; }
    try {
      let removed = 0;
      const failed = [];
      for (const g of groups) {
        try {
          const n = await SBX_EV.deleteRankItemsByScope({
            periodType: info.periodType || "week",
            periodLabel: g.period, category: g.category, sites: g.sites || [],
            /* 只清本次那个域的数据，别把另两个专区的同槽位数据一起清掉 */
            source: g.source || info.source || "",
            /* 20261204G：同一槽位下「标码 / 大码」是两套数据，撤销只清本次这一套 */
            sizeType: g.sizeType || "",
          });
          removed += n;
        } catch (e) {
          failed.push(g.period + " · " + g.category);
        }
      }
      if (window.DataSync) { try { window.DataSync.bump("rank"); } catch (e) { /* 忽略 */ } }
      setRankUndoInfo(null);
      renderRankUndo();
      try { await loadRankBatches(); } catch (e) { /* 列表刷新失败不影响撤销结果 */ }
      const msg = "已撤销：清空 " + removed + " 条"
        + (failed.length ? " · " + failed.length + " 组失败（" + failed.slice(0, 3).join("；") + "）" : "")
        + (removed > 0 ? " · 如需还原，导入留底表即可" : "");
      sbToast(msg, failed.length === 0);
    } catch (e) {
      sbToast("撤销失败：" + ((e && e.message) || "请重试"), false);
    } finally {
      if (btn) btn.disabled = false;
      renderRankUndo();
    }
  }

  function batchSites(b) {
    return String((b && b.site) || "").split(",").map(s => s.trim()).filter(Boolean);
  }
  function batchSlotKey(b) {
    /* 20261204G：同一个「节点 · 类目 · 站点」下，标码和大码是两套数据，条数不能合并算 */
    return [(b && b.period_type) || "week", (b && b.period_label) || "", (b && b.category) || "",
      batchSites(b).slice().sort().join("|"), (b && b.size_type) === "plus" ? "plus" : "standard"].join("\u0001");
  }
  function batchPeriodKey(b) {
    return ((b && b.period_type) || "week") + "\u0001" + ((b && b.period_label) || "");
  }
  /* 限并发执行：串行发几百个计数请求会让「已上传记录」一直转圈 */
  async function rankPool(tasks, size) {
    const list = tasks || [];
    const out = new Array(list.length);
    let idx = 0;
    const worker = async () => {
      while (idx < list.length) {
        const i = idx++;
        try { out[i] = await list[i](); } catch (e) { out[i] = null; }
      }
    };
    const n = Math.max(1, Math.min(size || 6, list.length || 1));
    await Promise.all(Array.from({ length: n }, worker));
    return out;
  }

  /* 算出「每个槽位」与「每个期次」的真实条数（去重后各查一次，避免重复请求）
     注意：必须并发。类目多时（一次批量导入能建出两百多个槽位）串行等于把
     几百次往返排成一列，界面上就是一直「正在加载…」。 */
  async function computeRankCounts(list, opt) {
    /* 20261113C：条数必须按域统计 —— 否则同名期次 + 类目 + 站点在另一个专区也有数据时，
       这里的「条数」会把别的专区的数据算进来。 */
    const countFn = (opt && opt.countFn) || ((o) => SBX_EV.countRankSlot(Object.assign({}, o, { source: SOURCE })));
    const bySlot = {}, byPeriod = {};
    const slotSeen = new Map(), periodSeen = new Map();
    (list || []).forEach((b) => {
      const sk = batchSlotKey(b);
      if (!slotSeen.has(sk)) slotSeen.set(sk, {
        periodType: b.period_type || "week", periodLabel: b.period_label || "",
        category: b.category || "", sites: batchSites(b),
        sizeType: (b && b.size_type) === "plus" ? "plus" : "standard",
      });
      const pk = batchPeriodKey(b);
      if (!periodSeen.has(pk)) periodSeen.set(pk, {
        periodType: b.period_type || "week", periodLabel: b.period_label || "",
        category: "", sites: [],
      });
    });
    const tasks = [];
    /* 槽位太多时（批量导入能建出两百多个）改用量级兜底：期次仍然精确查，
       槽位沿用上传记录里的条数（界面标 ≈）。否则光计数就要发两百多次请求。 */
    const slotBudget = 80;
    const doSlot = slotSeen.size <= slotBudget;
    if (doSlot) slotSeen.forEach((o, k) => tasks.push(async () => {
      let n = null;
      try { n = await countFn(o); } catch (e) { n = null; }
      bySlot[k] = (typeof n === "number" && isFinite(n)) ? n : null;
    }));
    periodSeen.forEach((o, k) => tasks.push(async () => {
      let n = null;
      try { n = await countFn(o); } catch (e) { n = null; }
      byPeriod[k] = (typeof n === "number" && isFinite(n)) ? n : null;
    }));
    await rankPool(tasks, 8);
    return { bySlot: bySlot, byPeriod: byPeriod };
  }

  /* ---------- 已上传记录 ---------- */
  let rankTitleWarned = false;
  /* 缺 title 列时接口会刷 400、标题写不进去 —— 这里主动查一次并说清楚 */
  async function checkRankTitleColumn(box) {
    if (!box || rankTitleWarned) return;
    let r = null;
    try { r = await SBX_EV.probeRankTitleColumn(); } catch (e) { r = null; }
    if (!r || r.ok || !r.missing) return;
    rankTitleWarned = true;
    const tip = document.createElement("div");
    tip.className = "rkadm-warn";
    tip.innerHTML = "⚠️ 榜单表缺少「标题」列：导入时标题写不进去，标题组词台会一直没词。"
      + "处理办法——在数据库 rank_items 表里新增一列 <b>title</b>（text，可空），刷新本页后重新导入。"
      + "控制台里那些 400 就是这条缺列报出来的。";
    const host = box.parentNode;
    if (host) host.insertBefore(tip, box);
  }

  /* 勾选删除：一次批量导入会建出上百个批次，逐条删太慢 */
  function ensureBatchToolbar(box) {
    const host = box && box.parentNode;
    if (!host) return null;
    let bar = host.querySelector("#ev-batch-toolbar");
    if (bar) return bar;
    bar = document.createElement("div");
    bar.id = "rank-batch-toolbar";
    bar.className = "rank-batch-toolbar";
    const selAll = document.createElement("button");
    selAll.type = "button"; selAll.className = "btn-ghost small"; selAll.textContent = "全选";
    const delSel = document.createElement("button");
    delSel.type = "button"; delSel.className = "btn-ghost small"; delSel.textContent = "删除选中（0）";
    delSel.disabled = true;
    /* 20261116A：勾选后批量更正上传日期（只影响后台数据统计的日期/周次/月份） */
    const dateSel = document.createElement("button");
    dateSel.type = "button"; dateSel.className = "btn-ghost small"; dateSel.textContent = "改上传日期（0）";
    dateSel.title = "给勾选的批次更正上传日期；只影响数据统计，不动榜单数据";
    dateSel.disabled = true;
    const catBtn = document.createElement("button");
    catBtn.type = "button"; catBtn.className = "btn-ghost small"; catBtn.textContent = "类目清理…";
    const perBtn = document.createElement("button");
    perBtn.type = "button"; perBtn.className = "btn-ghost small"; perBtn.textContent = "期次归并…";
    const chkBtn = document.createElement("button");
    chkBtn.type = "button"; chkBtn.className = "btn-ghost small"; chkBtn.textContent = "数据自检…";
    /* 20261122Z：站点修复。库里有图、前台却没有「国家站点」可点（页面空白）时，
       用这里把「站点为空」的历史数据批量补成一个站点。只补空值，不动已有站点。 */
    const siteFixBtn = document.createElement("button");
    siteFixBtn.type = "button"; siteFixBtn.className = "btn-ghost small"; siteFixBtn.textContent = "站点修复…";
    siteFixBtn.title = "把站点为空的历史榜单数据补成指定站点（只补空值，不改已有站点）";
    /* 20261113L：本功能上线前导入的批次没有上传人，默认只有超管能改。
       超管可以一键把这些「历史数据」认领到自己名下，之后就能像自己传的一样管理。
       非超管看不到这个按钮（看了也用不了，认领走的是超管权限）。 */
    const adoptBtn = document.createElement("button");
    adoptBtn.type = "button"; adoptBtn.className = "btn-ghost small"; adoptBtn.textContent = "认领历史数据";
    adoptBtn.title = "把没有上传人记录的历史批次记到你的名下，之后由你管理";
    bar.appendChild(selAll); bar.appendChild(delSel); bar.appendChild(dateSel); bar.appendChild(catBtn); bar.appendChild(perBtn); bar.appendChild(chkBtn); bar.appendChild(siteFixBtn);
    if (uoOk() && window.UO.isSuper()) bar.appendChild(adoptBtn);
    host.insertBefore(bar, box);

    /* 20261115B：列表已分页，选中的批次可能不在当前页 —— 选中态由列表侧（bar._picked）统一给，
       拿不到时才退回「只看当前页 DOM」的老做法。 */
    const picked = () => (typeof bar._picked === "function" ? bar._picked()
      : Array.from(box.querySelectorAll(".rank-batch-pick:checked")).map((el) => el.value));
    const pickable = () => (typeof bar._pickable === "function" ? bar._pickable()
      : Array.from(box.querySelectorAll(".rank-batch-pick")).filter((el) => !el.disabled).map((el) => String(el.value)));
    const refresh = () => {
      const ids = picked();
      const n = ids.length;
      delSel.textContent = "删除选中（" + n + "）";
      delSel.disabled = n === 0;
      dateSel.textContent = "改上传日期" + (n ? "（" + n + "）" : "（0）");
      dateSel.disabled = n === 0;
      const can = pickable();
      selAll.disabled = !can.length;
      if (!can.length) { selAll.textContent = "全选"; return; }
      const allOn = can.every((id) => ids.indexOf(id) >= 0);
      selAll.textContent = allOn ? "取消全选" : "全选";
    };
    bar._refresh = refresh;
    /* 导入看起来成功、前台却看不到数据时，先跑这个：说清「库里有多少条」和「前台筛选读到什么」 */
    chkBtn.onclick = async () => {
      if (chkBtn.disabled) return;
      chkBtn.disabled = true;
      chkBtn.textContent = "自检中…";
      try {
        const r = await SBX_EV.rankSelfCheck(SOURCE);
        const L = [];
        L.push("【库里】榜单条目 " + (r.items || 0) + " 条");
        const types = Object.keys(r.byType || {});
        if (types.length) L.push("　　按类型：" + types.map((k) => (k === "month" ? "月度" : "周度") + " " + r.byType[k] + " 条").join("、"));
        if ((r.byPeriod || []).length) L.push("　　期次：" + r.byPeriod.slice(0, 6).map((p) => (p.period_label || "(空)") + " " + p.n + " 条").join("、"));
        L.push("");
        L.push("【前台能筛选到的】期次 " + (r.periods || []).length + " 个 · 类目 " + (r.categories || []).length + " 个 · 站点 " + (r.sites || []).length + " 个");
        if ((r.periods || []).length) L.push("　　期次：" + r.periods.slice(0, 6).join("、"));
        if ((r.categories || []).length) L.push("　　类目：" + r.categories.slice(0, 6).join("、"));
        L.push("");
        if (!r.items) {
          L.push("结论：库里一条都没有，导入没真正写进去。请重导一次，并看导入结束时列出的失败组。");
        } else if (!(r.periods || []).length) {
          L.push("结论：条目在，但前台筛选清单是空的 —— 前台读不到。请重新导一次（会重建汇总），或联系我处理。");
        } else {
          L.push("结论：数据与前台筛选都正常。若前台页面仍空白，多半是页面上的类目/期次/站点筛选没选对，或还没强刷。");
        }
        if (r.error) L.push("（附带提示：" + r.error + "）");
        await uiAlert(L.join("\n"), { title: "榜单数据自检" });
      } catch (e) {
        sbToast("自检失败：" + ((e && e.message) || "请重试"), false);
      } finally {
        chkBtn.disabled = false;
        chkBtn.textContent = "数据自检…";
      }
    };
    siteFixBtn.onclick = async () => {
      if (siteFixBtn.disabled) return;
      siteFixBtn.disabled = true;
      siteFixBtn.textContent = "体检中…";
      try {
        const r = await SBX_EV.rankNoSiteCount(SOURCE);
        if (!r.items && !r.batches) {
          sbToast("没有缺站点的数据，站点清单为空是别的原因（可先点「数据自检…」）", true);
          return;
        }
        /* 默认站点：优先用后台站点清单的第一个，其次让用户自己填 */
        let def = "";
        try { const ss = await SBX_EV.listRankSites(); def = (ss && ss[0] && ss[0].name) || ""; } catch (e) { def = ""; }
        const sample = (r.samples || []).slice(0, 6).map((x) => (x.period || "?") + " · " + (x.category || "?")).join("\n");
        const tip = "发现 " + r.items + " 条榜单数据、 " + r.batches + " 个上传批次的「站点」是空的（所以前台选不到国家站点、整页没有图）。\n"
          + (sample ? ("例如：\n" + sample + "\n\n") : "")
          + "这些数据实际属于哪个国家站点？填一个名字（如 美国，多个用逗号分隔会不生效，一次只能补一个）：";
        const site = String((await uiPrompt(tip, def)) || "").trim();
        if (!site) { sbToast("已取消，什么都没改", true); return; }
        if (!(await uiConfirm("把上面 " + r.items + " 条数据与 " + r.batches + " 个批次的空站点补成「" + site + "」？\n只补空值，已有站点的数据一条都不动。"))) {
          sbToast("已取消，什么都没改", true); return;
        }
        siteFixBtn.textContent = "修复中…";
        const res = await SBX_EV.assignRankSiteToNoSite(SOURCE, site);
        await loadRankBatches();
        if (window.DataSync) { try { window.DataSync.bump(SOURCE || "rank"); } catch (e) { /* 忽略 */ } }
        await uiAlert("已补站点 " + res.items + " 条（批次 " + res.batches + " 个）。\n前台强刷后应能看到「" + site + "」这个国家站点与对应图片。",
          { title: "站点修复完成" });
      } catch (e) {
        sbToast("站点修复失败：" + ((e && e.message) || "请重试"), false);
      } finally {
        siteFixBtn.disabled = false;
        siteFixBtn.textContent = "站点修复…";
      }
    };
    selAll.onclick = () => {
      /* 20261113L：只勾「自己能改的」，别人的批次不给勾上，避免批量删除时才发现删不掉
         20261115B：列表分页后，全选覆盖所有页（不是只勾当前页），所以勾完要重画当前页 */
      const can = pickable();
      if (!can.length) return;
      const ids = picked();
      const allOn = can.every((id) => ids.indexOf(id) >= 0);
      if (allOn) { can.forEach((id) => { if (typeof bar._toggle === "function") bar._toggle(id, false); }); }
      else { can.forEach((id) => { if (typeof bar._toggle === "function") bar._toggle(id, true); }); }
      if (typeof bar._redraw === "function") bar._redraw();
      else Array.from(box.querySelectorAll(".rank-batch-pick")).forEach((el) => { if (!el.disabled) el.checked = !allOn; });
      refresh();
    };
    dateSel.onclick = async () => {
      const ids = picked();
      if (!ids.length) return;
      dateSel.disabled = true;
      try { await backdateBatches(ids); }
      finally { refresh(); }
    };
    delSel.onclick = async () => {
      const ids = picked();
      if (!ids.length) return;
      /* 20261113L：勾选里只要混进别人的批次，先挑出来告警，不静默跳过 */
      const gate = (window.UO && typeof window.UO.canManageList === "function")
        ? window.UO.canManageList("b", ids) : { ok: ids, denied: [] };
      const mine = gate.ok;
      if (!mine.length) { sbToast(denyTip(ids.length), false); return; }
      if (gate.denied.length && !(await uiConfirm("选中 " + ids.length + " 个批次，其中 " + gate.denied.length
        + " 个不是你上传的（或属于历史数据），这些会被跳过，只删你自己上传的 " + mine.length + " 个。\n继续？"))) return;
      if (!(await uiConfirm("删除选中的 " + mine.length + " 个批次，并清空它们所在槽位（期次+类目+站点）的全部榜单条目？\n若同一槽位还有别的批次，那些数据也会一起被清掉。图片标签不受影响。\n删掉后不会自动回来。"))) return;
      delSel.disabled = true;
      let done = 0, bad = 0;
      for (const id of mine) {
        try { await SBX_EV.deleteRankBatch(id); done += 1; } catch (e) { bad += 1; }
        delSel.textContent = "删除中 " + (done + bad) + "/" + mine.length;
      }
      /* 批次删掉了，归属记录一并清掉，避免归属表越积越大 */
      try { if (window.UO) await window.UO.forget("b", mine); } catch (e) { /* 忽略 */ }
      if (window.DataSync) { try { window.DataSync.bump("rank"); } catch (e) { /* 忽略 */ } }
      await loadRankBatches(); rankPreviewRefresh();
      sbToast("已删除 " + done + " 个批次" + (bad ? "，失败 " + bad + " 个" : "")
        + (gate.denied.length ? "，跳过 " + gate.denied.length + " 个非本人批次" : ""), bad === 0);
    };
    /* 20261113L：类目清理 / 期次归并是跨批次、跨上传人的整片改动，
       一旦执行会动到别人传的数据，所以只对超级管理员开放 */
    const notSuper = !(window.UO && window.UO.isSuper && window.UO.isSuper());
    if (notSuper) {
      [catBtn, perBtn].forEach((btn) => {
        btn.disabled = true;
        btn.title = "类目清理 / 期次归并会改动全站同名类目与期次（含别人上传的数据），仅超级管理员可用";
      });
    }
    catBtn.onclick = () => { if (catBtn.disabled) return; openRankCategoryTools(bar); };
    perBtn.onclick = () => { if (perBtn.disabled) return; openRankPeriodTools(bar); };
    adoptBtn.onclick = async () => {
      if (adoptBtn.disabled) return;
      const ids = Array.from(box.querySelectorAll(".rank-batch-pick"))
        .map((el) => el.value)
        .filter((id) => window.UO.label ? window.UO.label("b", id) === "历史数据" : false);
      if (!ids.length) { sbToast("没有需要认领的历史批次（都已有上传人）", true); return; }
      if (!(await uiConfirm("把当前 " + ids.length + " 个没有上传人记录的批次记到你名下？\n认领后其他管理员仍然看得到，但只有你和超管能改动。"))) return;
      adoptBtn.disabled = true;
      try {
        await window.UO.claim("b", ids);
        await loadRankBatches();
        sbToast("已认领 " + ids.length + " 个批次", true);
      } catch (e) { sbToast("认领失败，请重试", false); }
      finally { adoptBtn.disabled = false; }
    };
    return bar;
  }

  /* 期次归并：库里同一周可能同时存在 W45 / 45周 / 第45周 几种写法。
     后台明明选了期次，前台却冒出好几个周次按钮 —— 根源就在这里。
     合并做法：先把数据复制到标准名并核对条数，成功后才删旧名字，不会丢行。 */
  async function openRankPeriodTools(bar) {
    let panel = document.getElementById("rank-period-tools");
    if (panel && panel.dataset.open === "1") { panel.dataset.open = "0"; panel.innerHTML = ""; return; }
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "rank-period-tools";
      panel.className = "rank-cat-tools";
      bar.parentNode.insertBefore(panel, bar.nextSibling);
    }
    panel.dataset.open = "1";
    panel.innerHTML = '<div class="hint">正在读取期次…</div>';
    let r = null;
    try { r = await SBX_EV.rankSelfCheck(SOURCE); } catch (e) { r = null; }
    const list = (r && r.byPeriod) || [];
    if (!list.length) { panel.innerHTML = '<div class="hint">库里还没有期次数据。</div>'; return; }
    const npl = (v) => (typeof normPeriodLabel === "function" ? normPeriodLabel(v) : String(v == null ? "" : v).trim());
    const groups = {};
    list.forEach((p) => {
      const k = npl(p.period_label);
      (groups[k] = groups[k] || { target: k, items: [] }).items.push(p);
    });
    const keys = Object.keys(groups).sort();
    const dup = keys.filter((k) => groups[k].items.length > 1);
    panel.innerHTML = '<div class="hint">共 ' + list.length + ' 个期次写法'
      + (dup.length ? '，其中 <b>' + dup.length + '</b> 个期次有不止一种写法（例如 W45 与 第45周）。合并后前台只保留一个按钮，数据不会丢。'
                    : '，命名已统一。')
      + '</div>'
      + keys.map((k) => {
        const g = groups[k];
        const total = g.items.reduce((a, x) => a + x.n, 0);
        const mixed = g.items.length > 1;
        return '<div class="rank-cat-row">'
          + '<span class="rank-cat-name">' + escHtml(k) + '</span>'
          + '<span class="rank-cat-meta">' + g.items.map((x) => escHtml(x.period_label || "(空)") + " " + x.n + " 条").join("、") + ' · 共 ' + total + ' 条</span>'
          + (mixed
            ? '<button type="button" class="btn-ghost small" data-per-merge="' + escHtml(k) + '">合并为「' + escHtml(k) + '」</button>'
            : '<span class="rank-cat-ok">已是标准写法</span>')
          + '</div>';
      }).join("");

    Array.prototype.forEach.call(panel.querySelectorAll("[data-per-merge]"), (btn) => {
      btn.onclick = async () => {
        const target = btn.getAttribute("data-per-merge");
        const g = groups[target];
        const todo = g.items.filter((x) => x.period_label !== target);
        if (!todo.length) return;
        if (!(await uiConfirm("把以下写法合并到「" + target + "」？\n"
          + todo.map((x) => "· " + (x.period_label || "(空)") + "（" + x.n + " 条）").join("\n")
          + "\n\n做法：先把数据复制到新名字并核对条数，成功后才删除原名字，不会丢数据。图片标签按图片地址关联，不受影响。"))) return;
        btn.disabled = true;
        let done = 0, bad = 0, moved = 0;
        for (const x of todo) {
          try {
            const n = await SBX_EV.updateRankPeriodData(x.period_label, x.period_type || "week", target, x.period_type || "week", SOURCE);
            moved += (Number(n) || 0);
            done += 1;
          } catch (e) { bad += 1; }
          btn.textContent = "合并中 " + (done + bad) + "/" + todo.length;
        }
        await loadRankBatches(); rankPreviewRefresh();
        sbToast("已合并 " + done + " 个写法" + (moved ? "，迁移 " + moved + " 条" : "") + (bad ? "，失败 " + bad + " 个" : ""), bad === 0);
        panel.dataset.open = "0"; panel.innerHTML = "";
      };
    });
  }

  /* 类目清理：一次导入按表格里的类目名建批次，很容易冒出「POLO / Polo 衫 / T 恤 / T恤」这类重复 */
  async function openRankCategoryTools(bar) {
    let panel = document.getElementById("rank-cat-tools");
    if (panel && panel.dataset.open === "1") { panel.dataset.open = "0"; panel.innerHTML = ""; return; }
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "rank-cat-tools";
      panel.className = "rank-cat-tools";
      bar.parentNode.insertBefore(panel, bar.nextSibling);
    }
    panel.dataset.open = "1";
    panel.innerHTML = '<div class="hint">正在读取类目…</div>';
    let cats = [];
    try { cats = await SBX_EV.listRankCategories(SOURCE); } catch (e) { cats = null; }
    if (!cats) { panel.innerHTML = '<div class="hint">类目读取失败，请重试。</div>'; return; }
    if (!cats.length) { panel.innerHTML = '<div class="hint">还没有类目。</div>'; return; }
    /* 20261114L：台账里的 rows 大量是 0（导入时没回填），面板上就全是「约 0 条」，
       看着像没有数据、也没法判断合并到底成了没有。这里按条目表真实清点。
       最多清点 60 个类目（并发 6），再多就退回台账估算，避免把面板拖慢。 */
    const trueCnt = {};
    const todo = cats.slice(0, 60).filter((c) => c && c.category);
    for (let i = 0; i < todo.length; i += 6) {
      await Promise.all(todo.slice(i, i + 6).map(async (c) => {
        let n = null;
        try { n = await SBX_EV.countRankCategory(c.category, SOURCE); } catch (e) { n = null; }
        if (typeof n === "number" && isFinite(n)) trueCnt[c.category] = n;
      }));
    }
    const cntOf = (c) => (trueCnt[c.category] != null ? trueCnt[c.category] : (c.rows || 0));
    const cntApprox = (c) => trueCnt[c.category] == null;
    let bSrcOk = true;
    try { bSrcOk = await SBX_EV.rankBatchSourceColumn(); } catch (e) { bSrcOk = true; }
    panel.innerHTML = '<div class="hint">共 ' + cats.length + ' 个类目。可疑重复（同音/大小写/空格/全半角不同）可直接合并，多余的整类删除。'
      + '<br><b>这里的删除 / 合并只作用于本专区（趋势上升榜）。上新节奏、标题组词台有同名类目也不会被动到 —— 要清它们请到各自的面板。</b></div>'
      + (bSrcOk ? '' : '<div class="rkadm-warn">⚠️ 数据库的 <b>rank_batches</b> 表还没有 <b>source</b> 列：'
        + '「趋势上升榜 / 上新节奏 / 标题组词台」三份数据目前无法在批次层面区分，'
        + '合并 / 删除同名类目时会把同名类目一起处理。执行一次补结构脚本（<b>patch_20261113B_rank_source.sql</b>）即可恢复正常隔离。</div>');

    /* 批量清理：一次导入可能带进几十上百个类目，逐个点不现实 */
    const cbar = document.createElement("div");
    cbar.className = "rank-cat-bar";
    const cAll = document.createElement("button");
    cAll.type = "button"; cAll.className = "btn-ghost small"; cAll.textContent = "全选";
    const cNum = document.createElement("button");
    cNum.type = "button"; cNum.className = "btn-ghost small"; cNum.textContent = "只选数字类目";
    const cDel = document.createElement("button");
    cDel.type = "button"; cDel.className = "btn-ghost small danger"; cDel.textContent = "删除选中";
    /* 勾选多个 → 一次并入同一个目标类目（清理「POLO / Polo 衫 / POLO衫」这类重复时不必逐个点） */
    const cMerge = document.createElement("button");
    cMerge.type = "button"; cMerge.className = "btn-ghost small"; cMerge.textContent = "合并选中…";
    /* 一堆「服装、鞋靴和珠宝饰品，…，男士休闲运动套装」这类长路径名，逐个改名不现实，
       按词典一次性归并到标准类目 */
    const cNorm = document.createElement("button");
    cNorm.type = "button"; cNorm.className = "btn-ghost small";
    const cNote = document.createElement("span");
    cNote.className = "rank-cat-meta";
    /* 20261114I · 弹窗组件一旦不可用，这两个按钮以前会「静默失败」——点了不弹框、不报错。
       现在统一走 guard：弹窗取不到就退回浏览器原生弹窗；处理中出错一定给出提示。 */
    const guard = (label, fn) => async () => {
      try { await fn(); }
      catch (e) {
        const m = (e && e.message) ? e.message : String(e || "未知错误");
        try { sbToast(label + "失败：" + m, false); }
        catch (e2) { try { window.alert(label + "失败：" + m); } catch (e3) {} } /* native-fallback */
      }
    };
    const askText = async (msg, def) => {
      if (typeof uiPrompt === "function") { try { return await uiPrompt(msg, def); } catch (e) {} }
      try { return window.prompt(msg, def == null ? "" : def); } catch (e) { return null; } /* native-fallback */
    };
    const askYes = async (msg) => {
      if (typeof uiConfirm === "function") { try { return await uiConfirm(msg); } catch (e) {} }
      try { return window.confirm(msg); } catch (e) { return false; } /* native-fallback */
    };
    const pickedCats = () => Array.from(panel.querySelectorAll(".rank-cat-pick:checked")).map((x) => x.dataset.cat);
    const refreshCbar = () => {
      const n = pickedCats().length;
      cDel.textContent = "删除选中" + (n ? "（" + n + "）" : "");
      cDel.disabled = n === 0;
      cMerge.textContent = "合并选中" + (n ? "（" + n + "）" : "") + "…";
      cMerge.disabled = n === 0;
      const allOn = panel.querySelectorAll(".rank-cat-pick").length === n && n > 0;
      cAll.textContent = allOn ? "取消全选" : "全选";
    };
    cAll.onclick = () => {
      const allOn = cAll.textContent === "取消全选";
      panel.querySelectorAll(".rank-cat-pick").forEach((x) => { x.checked = !allOn; });
      refreshCbar();
    };
    cNum.onclick = () => {
      panel.querySelectorAll(".rank-cat-pick").forEach((x) => { x.checked = /^\d+$/.test(x.dataset.cat); });
      refreshCbar();
    };
    cMerge.onclick = guard("合并", async () => {
      const picked = pickedCats();
      if (!picked.length) return;
      const preview = picked.slice(0, 8).map((c) => "· " + (c || "(未填类目)")).join("\n") + (picked.length > 8 ? "\n…" : "");
      const seed = picked.length === 1 ? picked[0] : "";
      const v = (await askText("把选中的 " + picked.length + " 个类目并入哪个类目？\n填目标类目名（不存在会新建）：\n\n" + preview, seed) || "").trim();
      if (!v) return;
      const srcs = picked.filter((c) => c !== v);
      if (!srcs.length) { sbToast("目标类目就是被选中的类目本身，无需合并", false); return; }
      if (!(await askYes("确认把这 " + srcs.length + " 个类目并入「" + v + "」？\n重复的图会自动跳过，源类目随后删除。"))) return;
      cMerge.disabled = true;
      let done = 0, bad = 0, rows = 0;
      for (const c of srcs) {
        try { rows += await SBX_EV.renameRankCategory(c, v, SOURCE); done += 1; }
        catch (e) { bad += 1; }
        cNote.textContent = "合并中 " + (done + bad) + "/" + srcs.length + " · 已迁移 " + rows + " 条";
      }
      await loadRankBatches(); rankPreviewRefresh();
      sbToast("已合并 " + done + " 个类目到「" + v + "」（迁移 " + rows + " 条）" + (bad ? "，失败 " + bad + " 个" : ""), bad === 0);
      panel.dataset.open = "0"; openRankCategoryTools(bar);
    });
    cDel.onclick = guard("删除", async () => {
      const cats_ = pickedCats();
      if (!cats_.length) return;
      if (!(await askYes("删除选中的 " + cats_.length + " 个类目？\n这些类目在【趋势上升榜】所有期次下的全部条目都会被删掉，其它专区不受影响；删了不会自动回来。"))) return;
      cDel.disabled = true;
      let done = 0, bad = 0, rows = 0;
      for (const c of cats_) {
        try { const r = await SBX_EV.deleteRankCategory(c, SOURCE); rows += (r && r.items) || 0; done += 1; }
        catch (e) { bad += 1; }
        cNote.textContent = "清理中 " + (done + bad) + "/" + cats_.length + " · 已删 " + rows + " 条";
      }
      if (window.DataSync) { try { window.DataSync.bump("rank"); } catch (e) { /* 忽略 */ } }
      await loadRankBatches(); rankPreviewRefresh();
      sbToast("已删除 " + done + " 个类目（" + rows + " 条）" + (bad ? "，失败 " + bad + " 个" : ""), bad === 0);
      openRankCategoryTools(bar);
    });
    const fixable = () => cats.filter((c) => {
      const raw = String(c.category || "").trim();
      return raw && typeof window !== "undefined" && window.RankCatNorm
        && window.RankCatNorm.normalize(raw) !== raw;
    });
    const refreshNorm = () => {
      const n = fixable().length;
      cNorm.textContent = "按标准名归并" + (n ? "（" + n + "）" : "");
      cNorm.disabled = n === 0;
    };
    cNorm.onclick = guard("按标准名归并", async () => {
      const list = fixable();
      if (!list.length) return;
      const preview = list.slice(0, 6).map((c) => "「" + String(c.category).slice(0, 24) + "」→「" + window.RankCatNorm.normalize(c.category) + "」").join("\n");
      if (!(await askYes("把 " + list.length + " 个类目按标准名归并？\n\n" + preview + (list.length > 6 ? "\n…" : "") + "\n\n重复的图会自动跳过，源类目随后删除。"))) return;
      cNorm.disabled = true;
      let done = 0, bad = 0, rows = 0;
      for (const c of list) {
        const target = window.RankCatNorm.normalize(c.category);
        try { rows += await SBX_EV.renameRankCategory(c.category, target, SOURCE); done += 1; }
        catch (e) { bad += 1; }
        cNote.textContent = "归并中 " + (done + bad) + "/" + list.length + " · 已迁移 " + rows + " 条";
      }
      await loadRankBatches(); rankPreviewRefresh();
      sbToast("已归并 " + done + " 个类目（迁移 " + rows + " 条）" + (bad ? "，失败 " + bad + " 个" : ""), bad === 0);
      panel.dataset.open = "0"; openRankCategoryTools(bar);
    });
    cbar.appendChild(cAll); cbar.appendChild(cNum); cbar.appendChild(cNorm); cbar.appendChild(cMerge); cbar.appendChild(cDel); cbar.appendChild(cNote);
    panel.appendChild(cbar);
    refreshNorm();

    cats.forEach((c) => {
      const row = document.createElement("div");
      row.className = "rank-cat-row";
      const pick = document.createElement("input");
      pick.type = "checkbox"; pick.className = "rank-cat-pick";
      pick.dataset.cat = c.category || "";
      pick.onchange = refreshCbar;
      row.appendChild(pick);
      const name = document.createElement("span");
      name.className = "rank-cat-name";
      name.textContent = c.category || "(未填类目)";
      const meta = document.createElement("span");
      meta.className = "rank-cat-meta";
      meta.textContent = (c.batches || 0) + " 批 · " + (cntApprox(c) ? "约 " : "") + cntOf(c) + " 条 · " + c.periods + " 个期次" + (c.batches ? "" : " · 无台账");
      const merge = document.createElement("button");
      merge.type = "button"; merge.className = "btn-ghost small"; merge.textContent = "合并到…";
      merge.onclick = guard("合并", async () => {
        const v = (await askText("把「" + (c.category || "(未填类目)") + "」的全部条目并入哪个类目？\n填目标类目名（不存在会新建）：", c.category) || "").trim();
        if (!v) return;
        if (v === c.category) { sbToast("目标类目和源类目是同一个，没有需要合并的内容", false); return; }
        if (!(await askYes("确认把「" + c.category + "」并入「" + v + "」？\n重复的图会自动跳过，源类目随后删除。"))) return;
        try {
          const n = await SBX_EV.renameRankCategory(c.category, v, SOURCE);
          await loadRankBatches(); rankPreviewRefresh();
          sbToast("已并入「" + v + "」（迁移 " + n + " 条）", true);
          panel.dataset.open = "0"; openRankCategoryTools(bar);
        } catch (e) { sbToast((e && e.message) || "合并失败", false); }
      });
      const wipe = document.createElement("button");
      wipe.type = "button"; wipe.className = "btn-ghost small"; wipe.textContent = "整类删除";
      wipe.onclick = guard("删除", async () => {
        if (!(await askYes("删除类目「" + (c.category || "(未填类目)") + "」的全部数据？\n含 " + c.batches + " 个批次、" + (cntApprox(c) ? "约 " : "") + cntOf(c) + " 条，所有期次都会删。"))) return;
        try {
      if (window.DataSync) { try { window.DataSync.bump("rank"); } catch (e) { /* 忽略 */ } }
          const r = await SBX_EV.deleteRankCategory(c.category, SOURCE);
          await loadRankBatches(); rankPreviewRefresh();
          sbToast("已删除该类目（" + r.items + " 条 / " + r.batches + " 批）", true);
          panel.dataset.open = "0"; openRankCategoryTools(bar);
        } catch (e) { sbToast((e && e.message) || "删除失败", false); }
      });
      row.appendChild(name); row.appendChild(meta); row.appendChild(merge); row.appendChild(wipe);
      panel.appendChild(row);
    });
    refreshCbar();
  }

  async function loadRankBatches() {
    const box = $("#ev-batch-list");
    let list = [];
    /* 先取归属表：批次行里要显示「上传人」，也要据它决定哪些行可操作 */
    await uoReady();
    /* 20261113C：只读本域台账（趋势上升榜），上新节奏 / 标题组词台的批次不会出现在这里 */
    try { list = await SBX_EV.listRankBatches(SOURCE); } catch (e) { list = []; }

    const counts = await computeRankCounts(list);
    const fallback = (b) => (typeof b.rows === "number" ? b.rows : 0);
    /* 条数：精确计数优先；拿不到才退回批次自带条数（标 ≈，不装作准确） */
    const cntOf = (b) => {
      const v = counts.bySlot[batchSlotKey(b)];
      return (v == null) ? fallback(b) : v;
    };
    const cntApprox = (b) => (counts.bySlot[batchSlotKey(b)] == null);

    // 聚合出「期次」清单（用于期次管理）
    const map = {};
    list.forEach((b) => {
      const k = b.period_type + "|" + b.period_label;
      if (!map[k]) map[k] = { label: b.period_label, type: b.period_type, rows: 0, batches: 0, approx: false };
      map[k].batches += 1;
    });
    Object.keys(map).forEach((k) => {
      const p = map[k];
      const exact = counts.byPeriod[batchPeriodKey({ period_type: p.type, period_label: p.label })];
      if (exact == null) {
        p.rows = list.filter(b => b.period_type === p.type && b.period_label === p.label).reduce((s, b) => s + cntOf(b), 0);
        p.approx = true;
      } else { p.rows = exact; }
    });
    rankPeriods = Object.keys(map).map((k) => map[k]).sort((a, b) => admPeriodKey(a.label) - admPeriodKey(b.label));
    /* 期次级门槛：只有该期次下每一批都归我（或我是超管），才允许整期次改名 / 切频次 / 删除 */
    rankPeriodGate = {};
    list.forEach((b) => {
      const k = b.period_type + "|" + b.period_label;
      if (rankPeriodGate[k] === undefined) rankPeriodGate[k] = true;
      if (!batchCanRun(b)) rankPeriodGate[k] = false;
    });
    renderRankPeriods();
    fillExportPeriods();
    fillRankPvControls();
    loadRankPrintSwitch();          /* 图案印花款开关：每次进面板按库里最新值渲染 */

    if (!box) return;
    checkRankTitleColumn(box);
    if (!list.length) {
      box.innerHTML = '<div class="rkadm-empty">还没有上传记录。若类目仍存在，点上方「类目清理…」查看并删除。</div>';
      /* 20261115B：清空后不能留着上一次的选中态，否则「删除选中」会指向已经不存在的批次 */
      rankBatchIds = [];
      rankBatchSel.clear();
      const tb = document.getElementById("rank-batch-toolbar") || ensureBatchToolbar(box);
      if (tb) {
        tb.style.display = "";
        tb._picked = () => [];
        tb._pickable = () => [];
        if (tb._refresh) tb._refresh();
      }
      return;
    }
    const bar = ensureBatchToolbar(box);
    if (bar) bar.style.display = "";
    /* 20261115B：批次越积越多，改成按页画。
       选中态存在 rankBatchSel 里（按批次 ID），翻页不丢；数据刷新时把已经不存在的 ID 清掉。 */
    rankBatchIds = list.map((b) => String(b.id));
    const alive = new Set(rankBatchIds);
    Array.from(rankBatchSel).forEach((id) => { if (!alive.has(id)) rankBatchSel.delete(id); });
    let drawRows = () => {};
    const redrawBatches = () => drawRows();
    const pickableIds = list.filter((b) => batchCanRun(b)).map((b) => String(b.id));
    if (bar) {
      bar._picked = () => rankBatchIds.filter((id) => rankBatchSel.has(id));
      bar._pickable = () => pickableIds;
      bar._toggle = (id, on) => { if (on) rankBatchSel.add(String(id)); else rankBatchSel.delete(String(id)); };
      bar._redraw = redrawBatches;
    }
    const drawBatches = () => {
    const Pg = pgSlices();
    const pg = Pg ? Pg.slice(list, PG_BATCHES)
      : { items: list, page: 1, pages: 1, size: 0, total: list.length, from: 1, to: list.length };
    box.innerHTML = "";
    pg.items.forEach((b) => {
      const row = document.createElement("div");
      row.className = "rank-batch-row";
      const can = batchCanRun(b);          /* 20261113L：只有上传人本人 / 超管能改这一批 */

      const pick = document.createElement("input");
      pick.type = "checkbox"; pick.className = "rank-batch-pick"; pick.value = b.id;
      pick.disabled = !can;
      pick.checked = rankBatchSel.has(String(b.id));
      pick.title = can ? "" : denyTip(1);
      pick.onchange = () => {
        if (pick.checked) rankBatchSel.add(String(b.id)); else rankBatchSel.delete(String(b.id));
        if (bar && bar._refresh) bar._refresh();
      };

      const main = document.createElement("span");
      main.className = "rank-batch-main";
      if (!can) main.classList.add("is-readonly");
      /* 20261113B：标出这批属于哪个专区，避免三个域的数据看到一起以为是串了 */
      const srcName = b.source === "rhythm" ? "上新节奏"
        : (b.source === "title" ? "标题组词台" : (b.source === "event" ? "营销节点榜" : "趋势上升榜"));
      /* 20261204G：这一批是标码还是大码，台账里直接标出来 */
      const szTag = (b.size_type === "plus") ? "【大码】" : "【标码】";
      main.textContent = "【" + srcName + "】" + szTag + (b.period_type === "month" ? "月度 " : "周度 ") + b.period_label + " · " + (b.category || "未填类目") + (b.site ? " · 站点 " + b.site : "") + " · " + (cntApprox(b) ? "≈" : "") + cntOf(b) + " 条" + (b.skipped ? "（跳过 " + b.skipped + "）" : "") + batchDayText(b);
      /* 20261113L：这一批是谁传的，一眼能看到；不是自己传的会写明「只有上传人可改」 */
      const own = document.createElement("span");
      own.className = "rank-batch-owner" + (can ? "" : " is-other");
      own.textContent = " · 上传人 " + (batchOwner(b) || "历史数据") + (can ? "" : "（不可改动）");
      own.title = batchOwnerHint(b);
      main.appendChild(own);

      const act = document.createElement("span");
      act.className = "rkadm-row-act";

      /* 20261116A：这一批的上传日期（只影响数据统计） */
      const dtBtn = document.createElement("button");
      dtBtn.type = "button"; dtBtn.className = "btn-ghost small"; dtBtn.textContent = "改上传日期";
      dtBtn.disabled = !can; dtBtn.title = can ? "只改后台数据统计里的日期，不动榜单数据" : denyTip(1);
      dtBtn.onclick = () => { if (!can) { sbToast(denyTip(1), false); return; } backdateBatches([b.id]); };

      const ren = document.createElement("button");
      ren.type = "button"; ren.className = "btn-ghost small"; ren.textContent = "改期次名";
      ren.disabled = !can; ren.title = can ? "" : denyTip(1);
      ren.onclick = async () => {
        const v = (await uiPrompt("该批次所属期次改名（会同步该期次全部数据）：", b.period_label) || "").trim();
        if (!v || v === b.period_label) return;
        if (!(await uiConfirm("把期次「" + b.period_label + "」改名为「" + v + "」？\n该期次全部数据会一起改名。"))) return;
        try {
          const mv = await SBX_EV.updateRankPeriodData(b.period_label, b.period_type, v, b.period_type, SOURCE);
          await loadRankBatches(); rankPreviewRefresh();
          sbToast("期次已改名为「" + v + "」（迁移 " + mv + " 条）", true);
        } catch (e) { sbToast((e && e.message) || "改名失败", false); }
      };

      const del = document.createElement("button");
      del.type = "button"; del.className = "btn-ghost small rank-batch-del"; del.textContent = "删除";
      del.disabled = !can; del.title = can ? "" : denyTip(1);
      del.onclick = async () => {
        if (!can) { sbToast(denyTip(1), false); return; }
        if (!(await uiConfirm("删除该批次「" + b.period_label + " · " + b.category + "」及其全部条目？"))) return;
        try { await SBX_EV.deleteRankBatch(b.id);
      if (window.DataSync) { try { window.DataSync.bump("rank"); } catch (e) { /* 忽略 */ } }
          await loadRankBatches(); rankPreviewRefresh(); sbToast("已删除该批次", true); }
        catch (e) { sbToast("删除失败", false); }
      };

      /* 20261204G：把这一批改成「大码 / 标码」（只改台账标记，不动图片数据） */
      const szBtn = document.createElement("button");
      szBtn.type = "button"; szBtn.className = "btn-ghost small";
      szBtn.textContent = (b.size_type === "plus") ? "改为标码" : "改为大码";
      szBtn.disabled = !can;
      szBtn.title = can ? "只改这一批的尺码归类：前台左侧「标码 / 大码」按钮按它分开显示" : denyTip(1);
      szBtn.onclick = async () => {
        if (!can) { sbToast(denyTip(1), false); return; }
        const to = (b.size_type === "plus") ? "standard" : "plus";
        const toName = to === "plus" ? "大码" : "标码";
        if (!(await uiConfirm("把这一批「" + b.period_label + " · " + b.category + "」改成「" + toName + "」？\n前台左侧的「标码 / 大码」按钮会按新的归类显示，图片数据不动。"))) return;
        try {
          await SBX_EV.setEventBatchSize(b.id, to);
          await loadRankBatches(); rankPreviewRefresh();
          sbToast("已改为" + toName, true);
        } catch (e) { sbToast((e && e.message) || "修改失败", false); }
      };

      act.appendChild(szBtn); act.appendChild(dtBtn); act.appendChild(ren); act.appendChild(del);
      row.appendChild(pick); row.appendChild(main); row.appendChild(act);
      box.appendChild(row);
    });
    const pager = Pg ? Pg.node(PG_BATCHES, pg, redrawBatches, box) : null;
    if (pager) box.appendChild(pager);
    };
    drawRows = drawBatches;
    drawBatches();
    if (bar && bar._refresh) bar._refresh();
  }

  /* ---------- 期次 / 周度频次管理 ---------- */
  function renderRankPeriods() {
    const box = $("#ev-period-list");
    if (!box) return;
    box.innerHTML = "";
    if (!rankPeriods.length) {
      box.innerHTML = '<div class="rkadm-empty">还没有期次。上传榜单表格后会自动生成（如 W41）。</div>';
      return;
    }
    /* 20261115B：期次多了只画当前页，页脚给出页码与「每页条数」 */
    const Pg = pgSlices();
    const pg = Pg ? Pg.slice(rankPeriods, PG_PERIODS)
      : { items: rankPeriods, page: 1, pages: 1, size: 0, total: rankPeriods.length, from: 1, to: rankPeriods.length };
    pg.items.forEach((p) => {
      const row = document.createElement("div");
      row.className = "rkadm-row";
      /* 20261113L：整期次改名 / 切频次 / 删除会动到该期次下所有人的数据，
         只有「这个期次的每一批都是我传的」或超管才放开 */
      const gate = rankPeriodGate[p.type + "|" + p.label] !== false;

      const type = document.createElement("button");
      type.type = "button";
      type.className = "rkadm-badge";
      type.textContent = p.type === "month" ? "月度" : "周度";
      type.title = gate ? "点击切换：周度 ↔ 月度" : "该期次里有别人上传的数据，只有上传人或超级管理员可切换";
      type.disabled = !gate;
      type.onclick = async () => {
        if (!gate) { sbToast("该期次里有别人上传的数据，不能整期次切换频次", false); return; }
        const nt = p.type === "month" ? "week" : "month";
        if (!(await uiConfirm("把期次「" + p.label + "」的频次改为「" + (nt === "month" ? "月度" : "周度") + "」？\n该期次全部数据会一起切换。"))) return;
        try {
          await SBX_EV.updateRankPeriodData(p.label, p.type, p.label, nt, SOURCE);
          await loadRankBatches(); rankPreviewRefresh();
          sbToast("频次已切换", true);
        } catch (e) { sbToast((e && e.message) || "切换失败", false); }
      };

      const name = document.createElement("input");
      name.type = "text";
      name.className = "rkadm-name";
      name.value = p.label;
      name.title = gate ? "点一下即可改名（该期次全部数据一起改名）"
        : "该期次里有别人上传的数据，只有上传人或超级管理员可改名";
      name.readOnly = !gate;
      if (!gate) name.classList.add("is-readonly");
      name.addEventListener && name.addEventListener("focus", () => name.select());
      let renaming = false, committed = false;
      const commit = async () => {
        if (!gate) { name.value = p.label; return; }
        const v = (name.value || "").trim();
        if (!v || v === p.label) { name.value = p.label; return; }
        if (renaming || committed) return;
        if (!(await uiConfirm("把期次「" + p.label + "」改名为「" + v + "」？\n该期次已上传的全部数据（" + p.rows + " 条）会一起改名。"))) { name.value = p.label; return; }
        renaming = true;
        try {
          const mv = await SBX_EV.updateRankPeriodData(p.label, p.type, v, p.type, SOURCE);
          committed = true;
          await loadRankBatches(); rankPreviewRefresh();
          sbToast("期次已改名为「" + v + "」（迁移 " + mv + " 条）", true);
        } catch (e) { name.value = p.label; sbToast((e && e.message) || "改名失败", false); }
        finally { renaming = false; }
      };
      name.onblur = commit;
      name.onkeydown = (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); name.blur(); }
        if (ev.key === "Escape") { name.value = p.label; committed = true; name.blur(); committed = false; }
      };

      const cnt = document.createElement("span");
      cnt.className = "rkadm-count";
      cnt.textContent = p.rows + " 条 · " + p.batches + " 批";

      const del = document.createElement("button");
      del.type = "button"; del.className = "rkadm-icon rkadm-icon--del"; del.textContent = "✕";
      del.title = gate ? "删除整个期次" : "该期次里有别人上传的数据，只有上传人或超级管理员可删除";
      del.disabled = !gate;
      del.onclick = async () => {
        if (!gate) { sbToast("该期次里有别人上传的数据，不能整期次删除", false); return; }
        if (!(await uiConfirm("删除整个期次「" + p.label + "」及其全部数据（" + p.rows + " 条）？此操作不可恢复。"))) return;
        try { await SBX_EV.deleteRankPeriod(p.label, p.type, SOURCE);
      if (window.DataSync) { try { window.DataSync.bump("rank"); } catch (e) { /* 忽略 */ } }
          await loadRankBatches(); rankPreviewRefresh(); sbToast("已删除该期次", true); }
        catch (e) { sbToast((e && e.message) || "删除失败", false); }
      };

      row.appendChild(type); row.appendChild(name); row.appendChild(rankEyeBtn("periods", p.label)); row.appendChild(cnt); row.appendChild(del);
      box.appendChild(row);
    });
    /* 页脚：翻页 / 改每页条数后重画这一块（只重画列表，不重新取数） */
    const pager = Pg ? Pg.node(PG_PERIODS, pg, () => renderRankPeriods(), box) : null;
    if (pager) box.appendChild(pager);
  }

  /* ---------- 实时预览（所见即所得） ---------- */
  function rankPreviewUrl() {
    const q = [];
    if (rankPv.cat) q.push("cat=" + encodeURIComponent(rankPv.cat));
    if (rankPv.site && rankPv.site.indexOf("g:") === 0) q.push("group=" + encodeURIComponent(rankPv.site.slice(2)));
    else if (rankPv.site) q.push("sites=" + encodeURIComponent(rankPv.site));
    if (rankPv.period) q.push("periods=" + encodeURIComponent(rankPv.period));
    q.push("mode=" + rankPv.mode);
    q.push("size=" + rankPv.size);
    /* 20261204G：预览也要能看大码（前台按 st 参数进来直接落在对应页签） */
    q.push("st=" + (rankPv.ssize === "plus" ? "plus" : "standard"));
    /* 20261204G：本面板是营销节点榜，预览页必须是 event.html（原来错写成 rank.html，
       一按「刷新 / 全屏」预览就跳到趋势上升榜去了） */
    return "event.html?" + q.join("&");
  }
  function rankPreviewRefresh() {
    const f = $("#evadm-pv-frame");
    const hint = $("#evadm-pv-hint");
    if (!f) return;
    f.src = rankPreviewUrl();
    if (hint) hint.textContent = "正在预览：" + (rankPv.cat || "全部类目") + " · " + ((rankPv.site || "").replace(/^g:/, "地区 · ") || "全部站点") + " · " + (rankPv.period || "最新期次") + " · " + (rankPv.mode === "v" ? "纵向时间对比" : (rankPv.mode === "c" ? "横向类目对比" : "横向国家对比"));
  }
  /* 导出用的期次下拉（20261109H）：按周导出，只查这一期 —— 数据量小、也不吃读取上限。
     只列周度期次，月度期次归「上新节奏」面板导。 */
  function fillExportPeriods() {
    const sel = document.querySelector("#ev-export-period");
    if (!sel) return;
    const keep = sel.value;
    const weeks = (rankPeriods || [])
      .filter((p) => p && ((p.type || "week") === "week") && p.label)
      .map((p) => String(p.label))
      .sort((a, b) => admPeriodKey(b) - admPeriodKey(a));
    sel.innerHTML = '<option value="">全部期次</option>' +
      weeks.map((w) => '<option value="' + escAttr(w) + '">' + escHtml(w) + '</option>').join("");
    if (keep && weeks.indexOf(keep) >= 0) sel.value = keep;
  }

  function fillRankPvControls() {
    const mk = (sel, list, cur, allLabel) => {
      if (!sel) return;
      const keep = cur || sel.value;
      sel.innerHTML = '<option value="">' + allLabel + '</option>' + list.map((v) => '<option value="' + escAttr(v) + '">' + escHtml(v) + '</option>').join("");
      if (keep && list.indexOf(keep) >= 0) sel.value = keep; else sel.value = "";
      return sel.value;
    };
    rankPv.cat = mk($("#evadm-pv-cat"), rankCats, rankPv.cat, "全部类目") || "";
    /* 已在前台隐藏的站点 / 周次不进预览下拉：预览即前台所见 */
    const pvSites = rankSites.map((s) => s.name).filter((n) => !rankHiddenOn("sites", n));
    const pvPeriods = rankPeriods.map((p) => p.label).filter((n) => !rankHiddenOn("periods", n));
    rankPv.site = mk($("#evadm-pv-site"), pvSites, rankPv.site, "全部站点") || "";
    /* 地区分组也进预览下拉：选「地区 · 欧洲」= 整区对比 */
    const siteSel = $("#evadm-pv-site");
    if (siteSel) {
      const keep = rankPv.site || siteSel.value;
      if (rankGroups.filter((g) => g.name).length) {
        let html = '<option value="">全部站点</option>';
        rankGroups.filter((g) => g.name).forEach((g) => { html += '<option value="g:' + escAttr(g.name) + '">地区 · ' + escHtml(g.name) + '</option>'; });
        pvSites.forEach((n) => { html += '<option value="' + escAttr(n) + '">' + escHtml(n) + '</option>'; });
        siteSel.innerHTML = html;
        siteSel.value = (keep && Array.prototype.some.call(siteSel.options, (o) => o.value === keep)) ? keep : "";
        rankPv.site = siteSel.value;
      }
    }
    rankPv.period = mk($("#evadm-pv-period"), pvPeriods, rankPv.period, "自动（最新）") || "";
    if (!rankPv.period && pvPeriods.length) rankPv.period = pvPeriods[0];
    const ps = $("#evadm-pv-period");
    if (ps && rankPv.period) ps.value = rankPv.period;
  }

  /* ---------- 面板进入 ---------- */  /* ---------- 面板进入 ---------- */
  async function enterRankPanel() {
    initRankPeriodPickers();
    await Promise.all([loadRankHidden(), loadRankSites(), loadRankCats(), loadRankBatches(), loadRankGroups(), loadRankPrintSwitch()]);
    /* 打标相关（20261027J）：导出范围里的类目下拉 + 批次台账 */
    const ecat = $("#ev-export-cat");
    if (ecat) {
      const keep = ecat.value;
      ecat.innerHTML = '<option value="">全部类目</option>' +
        rankCats.map((n) => '<option value="' + escAttr(n) + '">' + escHtml(n) + '</option>').join("");
      if (keep && rankCats.indexOf(keep) >= 0) ecat.value = keep;
    }
    /* 导出下拉增强：补上「叶子类目」一组，并给每个类目标上图数；
       同时渲染类目分布表。取不到就保留上面用配置表铺的基础选项，不影响导出。 */
    /* 导出 / 打标两个模块是「双专区共用」的：先把它们切到本专区（event），
       否则会读到趋势上升榜的数据或找不到元素。 */
    if (window.RankExport && window.RankExport.loadCats) {
      try { if (window.RankExport.useDomain) window.RankExport.useDomain("ev-"); } catch (e) { /* 忽略 */ }
      try { await window.RankExport.loadCats(); } catch (e) { /* 忽略 */ }
    }
    if (window.RankTagBatches) {
      try { if (window.RankTagBatches.useDomain) window.RankTagBatches.useDomain("ev-"); } catch (e) { /* 忽略 */ }
      window.RankTagBatches.load();
    }
    if (!rankPv.cat && rankCats.length) rankPv.cat = rankCats[0];
    if (!rankPv.site && rankSites.length) rankPv.site = rankSites[0].name;
    fillRankPvControls();
    rankPreviewRefresh();
  }

  /* ---------- 事件绑定（script 顺序保证本文件在 admin.js 之后加载） ---------- */
  function bindRankPanel() {
    if (!$("#event-card")) return;
    const _vb = $("#ev-build");
    if (_vb) _vb.textContent = "v" + BUILD;

    const siteAdd = $("#ev-site-add");
    if (siteAdd) siteAdd.onclick = async () => {
      const v = ($("#ev-site-new").value || "").trim();
      if (!v) { sbToast("请输入站点名", false); return; }
      try {
        await SBX_EV.addRankSite(v);
        $("#ev-site-new").value = "";
        await loadRankSites(); await loadRankBatches(); rankPreviewRefresh();
        sbToast("已添加站点「" + v + "」", true);
      } catch (e) { sbToast((e && e.message) || "添加失败", false); }
    };
    const siteNew = $("#ev-site-new");
    if (siteNew) siteNew.onkeydown = (ev) => { if (ev.key === "Enter" && siteAdd) siteAdd.click(); };

    const groupAdd = $("#ev-group-add");
    if (groupAdd) groupAdd.onclick = async () => {
      const inp = $("#ev-group-new");
      const v = ((inp && inp.value) || "").trim();
      if (!v) { sbToast("请输入地区名", false); return; }
      if (rankGroups.some((g) => g.name === v)) { sbToast("已有同名地区", false); return; }
      rankGroups.push({ name: v, members: [] });
      if (inp) inp.value = "";
      await saveRankGroups("已添加地区「" + v + "」，点 ☑ 勾选包含哪些国家");
    };
    const groupNew = $("#ev-group-new");
    if (groupNew) groupNew.onkeydown = (ev) => { if (ev.key === "Enter" && groupAdd) groupAdd.click(); };

    /* 20261113P：换类目要立刻反映到「本次写入」那一条上。
       以前改类目不刷新预览，界面上写的还是改之前的类目，很容易「以为选了 A、其实写的是 B」。 */
    const catSel = $("#ev-cat");
    if (catSel) {
      const onCatChange = () => { rankCatMemo(catSel.value || ""); if (rankParsed) renderRankPreview(); };
      catSel.addEventListener("change", onCatChange);
      catSel.addEventListener("input", onCatChange);
    }

    const catAdd = $("#ev-cat-add");
    if (catAdd) catAdd.onclick = async () => {
      const sz = curSize();
      /* 20261204G：大码有自己的类目池 —— 加进来的只在大码出现，不动标码字典。
         大码池里的类目想删掉：再输入一次同名并确认即可（面板上没有多余按钮）。 */
      if (sz === "plus") {
        const v = (await uiPrompt("输入新的大码类目名称（只在大码里出现，不影响标码）；\n要删掉某个大码类目，就输入它已存在的名字再确认。") || "").trim();
        if (!v) return;
        let exist = false;
        try { exist = (await SB.listSizeCats("plus")).indexOf(v) >= 0; } catch (e) { exist = false; }
        if (exist) {
          const yes = (typeof uiConfirm === "function")
            ? await uiConfirm("大码类目「" + v + "」已经存在，要从大码类目列表里删掉吗？（已导入的大码数据不会被删）")
            : true;
          if (!yes) return;
          try {
            await SB.removeSizeCat("plus", v);
            await loadRankCats();
            sbToast("已从大码类目里移除「" + v + "」（已导入的数据不受影响）", true);
          } catch (e) { sbToast((e && e.message) || "删除失败", false); }
          return;
        }
        try {
          await SB.addSizeCat("plus", v);
          await loadRankCats();
          const sel0 = $("#ev-cat");
          if (sel0) { sel0.value = v; rankCatMemo(v); if (rankParsed) renderRankPreview(); }
          sbToast("已新增大码类目「" + v + "」（只在大码里出现，标码不受影响）", true);
        } catch (e) { sbToast((e && e.message) || "新增失败", false); }
        return;
      }
      const v = (await uiPrompt("输入新类目名称（将同步到「标签管理 → 前台类目」）：") || "").trim();
      if (!(typeof window.isTagSuper === "function" && window.isTagSuper())) {
        sbToast("无权限：新增类目只有超级管理员可操作", false);
        return;
      }

      if (!v) return;
      try {
        await SB.addCategory(v);
        await loadRankCats(); fillRankPvControls();
        const sel = $("#ev-cat");
        if (sel) { sel.value = v; rankCatMemo(v); if (rankParsed) renderRankPreview(); }
        sbToast("已新增类目「" + v + "」", true);
      } catch (e) { sbToast((e && e.message) || "新增类目失败", false); }
    };

    /* 20261204G：切换「标码 / 大码」= 换一套类目池。
       切过去先把旧选择清掉（两套类目不通用），预览跟着重算，免得「以为选了 A、其实写的是 B」。 */
    document.querySelectorAll('input[name="ev-size"]').forEach((r) => {
      if (r.getAttribute("data-bound") === "1") return;
      r.setAttribute("data-bound", "1");
      r.addEventListener("change", async () => {
        const sel = $("#ev-cat");
        if (sel) sel.value = "";
        rankCatMemo("");
        await loadRankCats();
        const btn = $("#ev-cat-add");
        if (btn) btn.title = (curSize() === "plus") ? "新增大码专属类目（只在大码里出现）" : "新增类目（改前台类目字典，仅超级管理员）";
        if (rankParsed) renderRankPreview();
      });
    });

    const file = $("#ev-file");
    if (file) file.onchange = onRankFileChange;
    const undoBtn = $("#ev-undo");
    if (undoBtn) undoBtn.onclick = doRankUndo;
    renderRankUndo();

    const imp = $("#ev-import");
    if (imp) imp.onclick = doRankImport;

    // 预览参数
    const bindPv = (sel, key) => {
      const el = $(sel);
      if (!el) return;
      el.onchange = () => { rankPv[key] = el.value; rankPreviewRefresh(); };
    };
    bindPv("#evadm-pv-cat", "cat");
    bindPv("#evadm-pv-site", "site");
    bindPv("#evadm-pv-period", "period");
    bindPv("#evadm-pv-mode", "mode");
    bindPv("#evadm-pv-size", "size");
    bindPv("#evadm-pv-ssize", "ssize");

    const reload = $("#evadm-pv-reload");
    if (reload) reload.onclick = () => rankPreviewRefresh();
    const full = $("#evadm-pv-full");
    if (full) full.onclick = () => { const f = $("#evadm-pv-frame"); if (f && f.requestFullscreen) f.requestFullscreen(); };
    const openFront = $("#evadm-open-front");
    if (openFront) openFront.onclick = () => window.open(rankPreviewUrl(), "_blank");
    const refresh = $("#evadm-refresh");
    if (refresh) refresh.onclick = async () => { await enterRankPanel(); sbToast("已刷新", true); };
  }

  /* 注意：本文件与 admin-rank.js 同页加载，**不能**把 enterRankPanel / doRankImport
     这类名字再挂到 window 上（会把趋势上升榜面板的函数顶掉）。
     统一挂在自己的命名空间 window.EventAdmin。 */
  window.EventAdmin = {
    enter: enterRankPanel,
    bind: bindRankPanel,
    loadBatches: loadRankBatches,
    loadSites: loadRankSites,
    loadCats: loadRankCats,
    doImport: doRankImport,
    onFileChange: onRankFileChange,
    preview: rankPreviewRefresh,
    nodeName: evNodeName,
    nodeDate: evNodeDate,
    RankParse: {
      SOURCE: SOURCE,
      pickHeaderRow: pickHeaderRow,
      mapHeaderRow: mapHeaderRow,
      pickUrlFromCell: pickUrlFromCell,
      normCat: normCat,
      groupRankRows: groupRankRows,
      filterNotExisting: filterNotExisting,
      computeFlags: computeFlags,
      toNum: toNum,
      toRatio: toRatio,
    },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindRankPanel);
  else bindRankPanel();
}
