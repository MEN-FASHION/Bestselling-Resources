/* ============================================================
 * TREND BANK · 后台管理（perm）
 * 说明：本文件由原单文件 admin.js 按面板拆分而来。
 *  - 共享状态在文件顶部声明（全局作用域，跨文件可见）
 *  - 函数定义在文件内 IIFE 中，末尾通过 Object.assign(window, {...}) 暴露给其它模块
 * ============================================================ */

/* ---------- 共享状态 ---------- */
// ================= 权限管理（超管）面板 =================
/* 20261116A · 本轮图片侧改动：图片服务新增「同名文件自动找回」与 /diag/img 现场诊断，
   地址过期的图会在体检里被归为「可一键修复」（改正记录里的存储地址，不必重传）。
   权限管理本身就是排查传图问题的地方，这里留一处版本标记，便于核对上线是否到位。 */
let permUsers = [];

/* ---------- 版本标记（20261129Z） ----------
   本项目 js / css 是按 ?v=xxx 做「一年不变」的强缓存，所以「文件替换了但页面还跑旧脚本」
   是这类后台问题最常见的原因。这里把脚本自己的版本号直接画在「前台导出权限」标题上，
   顺便读一下自己被引用的 ?v= —— 两个数字对不上，就说明 admin.html 没跟着更新。
   没有这行字 = 浏览器跑的还是老脚本（老脚本里没有这段代码）。 */
const PERM_BUILD = "20261223E";
const PERM_SRC_VER = (function () {
  try {
    const s = (document.currentScript && document.currentScript.src) || "";
    const m = s.match(/[?&]v=([^&]+)/);
    return m ? m[1] : "";
  } catch (e) { return ""; }
})();

// 用户级可见专区的可选项（与全局「前台访问设置」的专区集合一致）
// 可勾选的专区（内置若干 + 超管在「专区管理」新增的）；随 ZONE_DEFS 动态同步
let PERM_ZONES = [
  { key: "marketing", label: "营销日历" },
  { key: "visual", label: "视觉专区" },
  { key: "trend", label: "趋势专区" },
  { key: "recruit", label: "招品回品" },
  { key: "bestseller", label: "BESTSELLER" },
  { key: "fav", label: "我的收藏" },
  { key: "notice", label: "公告" },
  { key: "rank", label: "趋势上升榜" },
  { key: "event", label: "营销节点榜" },
  { key: "rhythm", label: "上新节奏" },
  { key: "movement", label: "品牌动向" },
  { key: "pinterest", label: "P 专区" },
  { key: "shein", label: "S 专区" },
  { key: "tiktok", label: "T 专区" },
  { key: "compare", label: "渠道对比" },
  { key: "merge", label: "渠道合并对比" },
];

// 与 admin.js 的 ZONE_DEFS（含后台新增专区）保持同步
// 20261124A：渠道合并对比（merge）改为「独立授权」——单独勾选、单独关闭，
// 关掉它不会影响「渠道对比」与 P / S / T 各渠道专区（以前它是派生视图，
// 想关一个人的合并页只能连带把渠道对比一起关掉，反过来也做不到）。
const PERM_DERIVED_ZONES = {};
function syncPermZones() {
  const defs = window.ZONE_DEFS;
  if (Array.isArray(defs) && defs.length) {
    PERM_ZONES = defs.filter(z => z && !PERM_DERIVED_ZONES[z.key])
      .map(z => ({ key: z.key, label: z.label || z.key }));
    /* 合并对比要独立授权，但它没有自己的后台面板，所以不在 ZONE_DEFS 里；
       这里固定补一项（已有则不重复），位置紧跟「渠道对比」。 */
    if (!PERM_ZONES.some(z => z.key === "merge")) {
      const item = { key: "merge", label: "渠道合并对比" };
      const at = PERM_ZONES.findIndex(z => z.key === "compare");
      if (at >= 0) PERM_ZONES.splice(at + 1, 0, item);
      else PERM_ZONES.push(item);
    }
  }
}

// 前台可导出的专区（与 js/view-export.js 里的 LABELS 一一对应）
// 只有真正实现了「按当前所见导出」的专区才出现在这里 —— 没实现的不要放进勾选框，
// 否则超管勾了却在前台找不到按钮，又是一次「后台配了、前台不生效」。
const PERM_EXPORT_ZONES = [
  { key: "rank", label: "趋势上升榜" },
  /* 20261129Z：营销节点榜（event.html）早已接入导出（view-export.js 的 LABELS /
     TEXT_KEEP_ZONES 里都有 event，页面也调了 VX.boot("event")），唯独这张勾选清单
     漏登记 —— 结果超管在后台找不到这个专区，前台永远不给按钮。补上即可。 */
  { key: "event", label: "营销节点榜" },
  { key: "rhythm", label: "上新节奏" },
  { key: "pinterest", label: "P 专区" },
  { key: "shein", label: "S 专区" },
  { key: "tiktok", label: "T 专区" },
  { key: "compare", label: "渠道对比" },
  { key: "merge", label: "渠道合并对比" },
  { key: "movement", label: "品牌动向" },
  { key: "visual", label: "视觉专区" },
];

/* 20261205B：前台导出「选项级」权限 —— 逐专区勾选该管理员能用哪些导出选项。
   key 与 js/view-export.js 的 EXPORT_OPTS 一一对应。
   没配过的专区 = 全部选项默认可用（老数据兼容）；全不勾时存哨兵 ["__none__"]，
   表示本专区一个导出选项都不给（不能存空数组，否则会被当成「没限制」）。 */
const EXPORT_OPTIONS = [
  { key: "html", label: "单页网页" },
  { key: "poster", label: "高清海报" },
  { key: "pack", label: "导出形态（内嵌单文件 / 网页+图片分包）" },
  { key: "split", label: "多周导出（并列 / 每周单独）" },
  { key: "rep", label: "带对比分析" },
];
const EXPORT_OPT_NONE = "__none__";

// 跟随全局 = 显示全局 frontend_zone_visibility 中可见的专区；供权限表「已授权专区」列直接列出
let permGlobalZones = [];

// 用户标签预设选项（超管可直接在权限表里为用户选择标签，便于区分用户类别）
const PERM_TAG_OPTIONS = ["招商", "测试", "内部", "商家"];

const NONE_TAG = "__none__";

// 「前台可见专区」全部取消时写入的哨兵值。
// 用空数组表示"从没配过"（跟随全局），用 [ZONE_NONE] 表示"明确全部关闭"，两者不能混为一谈。
const ZONE_NONE = "__none__";

// 仅用于"按标签筛选"里的"无标签"筛选值
let permTagFilter = "";

// ============ 用户编辑弹窗（点「编辑」就地编辑，不滚到下方编辑区） ============
let permEditUid = null;

// 当前弹窗编辑的用户 user_id
let permEditAllCats = [];

// 弹窗类目池
let permEditZones = [];

// 弹窗已勾专区
let permEditCats = [];
(function () {

/* 登录地点单元格：先用本地缓存/内网判断直接出结果，
   未缓存的先显示占位，稍后由 IPGeo 异步补上（不阻塞表格渲染）。 */
function locCellHtml(ip) {
  const g = window.IPGeo;
  if (!g) return '<span class="hint">—</span>';
  const r = g.peek(ip);
  if (r.state === "cached") return escHtml(r.text);
  if (r.state === "private") return '<span class="hint">内网地址</span>';
  if (r.state === "off") return '<span class="hint">未启用</span>';
  if (!String(ip || "").trim()) return '<span class="hint">—</span>';
  return '<span class="hint perm-loc-wait">查询中…</span>';
}

/* 表格渲染完成后，把「查询中」的格子逐个补上真实地点 */
function fillLocations(rows) {
  const g = window.IPGeo;
  if (!g || !g.enabled) return;
  const ips = (rows || []).map(r => r.ip).filter(Boolean);
  g.resolveMany(ips, (ip, text) => {
    document.querySelectorAll('.perm-td-loc[data-ip="' + (window.CSS && CSS.escape ? CSS.escape(ip) : ip) + '"]').forEach((td) => {
      const wait = td.querySelector('.perm-loc-wait');
      if (!wait) return;                       // 已经有结果，不覆盖
      td.innerHTML = escHtml(text || "");
      if (!text) td.innerHTML = '<span class="hint">—</span>';
    });
  });
}

function permRoleLabel(r) {
    return r === "super_admin" ? "超级管理员" : r === "admin" ? "管理员" : "访客";
  }

// 表格/筛选的标签候选集合：预设 + 当前表里已出现的所有用户标签（去重，避免覆盖自定义值后丢失）
  function permTagChoices(users) {
    const set = new Set(PERM_TAG_OPTIONS);
    (users || []).forEach(u => { if (u && u.user_tag) set.add(u.user_tag); });
    return [...set];
  }

// 生成标签下拉的 <option>
  function permTagOptionsHtml(users, current, allowNoneFilter) {
    let html = '<option value="">无标签</option>';
    permTagChoices(users).forEach(t => {
      const sel = (t === current) ? " selected" : "";
      html += '<option value="' + escAttr(t) + '"' + sel + ">" + escHtml(t) + "</option>";
    });
    return html;
  }

async function loadPermPanel() {
    try { await reloadZoneDefs(); } catch (e) { /* 忽略 */ }
    syncPermZones();
    try { permUsers = await SB.listAdminUsers(); } catch (e) { permUsers = []; }
    // 读取全局可见专区，未单独配置（manage_zones 为空）的用户则按全局展开列出可见专区
    try {
      const gz = await SB.getFrontendZoneVisibility().catch(() => ({}));
      permGlobalZones = PERM_ZONES.filter(z => gz[z.key] !== false).map(z => z.key);
    } catch (e) {
      permGlobalZones = PERM_ZONES.map(z => z.key);
    }
    // 合并每个用户最近一次登录的设备与 IP（安全设置）
    if (permUsers.length) {
      try {
        const logs = await SB.lastLoginLogs().catch(() => []);
        const logMap = {};
        (logs || []).forEach(l => { if (l && l.user_id) logMap[l.user_id] = l; });
        permUsers.forEach(u => {
          const log = logMap[u.user_id];
          u.device = (log && log.device) || "";
          u.ip = (log && log.ip) || "";
          u.last_login_at = (log && log.login_at) || "";
        });
      } catch (e) { /* 忽略登录记录读取失败，仅展示不到 */ }
    }
    renderPermTable(permUsers);
    refreshBatchZoneOptions();
    await loadDefaultPerms();
    await renderZoneDefsBox();
  }

// 新用户默认权限设置：加载当前默认角色 + 默认可见专区到配置区
  async function loadDefaultPerms() {
    const roleSel = $("#dperm-role");
    if (!roleSel) return;
    let def = { role: "visitor", frontZones: [], manageZones: [] };
    try { def = await SB.getDefaultPerms().catch(() => ({ role: "visitor", frontZones: [], manageZones: [] })); } catch (e) {}
    roleSel.value = def.role || "visitor";
    renderDefaultZones(def.frontZones || [], "#dperm-zones");
    renderDefaultZones(def.manageZones || [], "#dperm-manage-zones");
  }

function renderDefaultZones(checked, containerId) {
    const box = $(containerId || "#dperm-zones");
    if (!box) return;
    box.innerHTML = "";
    const set = new Set((checked || []));
    PERM_ZONES.forEach(z => {
      const lab = document.createElement("label");
      lab.className = "perm-zone-item";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.value = z.key; cb.checked = set.has(z.key);
      lab.appendChild(cb); lab.appendChild(document.createTextNode(z.label));
      box.appendChild(lab);
    });
  }

function bindDefaultPerms() {
    const save = $("#dperm-save");
    if (!save) return;
    save.onclick = async () => {
      const role = $("#dperm-role")?.value || "visitor";
      const frontZones = [...document.querySelectorAll("#dperm-zones input:checked")].map(i => i.value);
      const manageZones = [...document.querySelectorAll("#dperm-manage-zones input:checked")].map(i => i.value);
      try {
        await SB.setDefaultPerms(role, frontZones, manageZones);
        sbToast("新用户默认权限已保存，之后新注册用户生效");
        await loadDefaultPerms();
      } catch (e) { sbToast("保存失败：" + (e.message || ""), false); }
    };
  }

// 用户权限分配表：总览所有用户角色与权限内容
  async function renderPermTable(users) {
    const body = $("#perm-table-body");
    if (!body) return;
    // 按「标签」筛选：all=全部，__none__=仅无标签，其它=仅该标签
    const shown = permTagFilter === "" ? users : (permTagFilter === NONE_TAG ? users.filter(u => !(u.user_tag && u.user_tag.trim())) : users.filter(u => u.user_tag === permTagFilter));
    permShownIds = shown.map(u => u.user_id);
    if (!users.length) { body.innerHTML = '<tr><td colspan="12" class="hint">暂无用户</td></tr>'; renderPermPager(0); updateBatchCount(); return; }
    if (!shown.length) { body.innerHTML = '<tr><td colspan="12" class="hint">没有符合当前「按标签筛选」条件的用户</td></tr>'; renderPermPager(0); updateBatchCount(); return; }
    body.innerHTML = "";
    // ── 分页：用户多了以后不再从表格顶部一路拉到底 ──
    // 只渲染当前页；「全选」作用于当前筛选结果的全部用户（不受分页影响），批量维护语义不变。
    const pageCount = Math.max(1, Math.ceil(shown.length / permPageSize));
    if (permPage > pageCount) permPage = pageCount;
    if (permPage < 1) permPage = 1;
    const pageRows = shown.slice((permPage - 1) * permPageSize, permPage * permPageSize);
    // 预取每个用户的类目授权，用于总览摘要（仅当前页的行，减少请求）
    const catCounts = {};
    await Promise.all(pageRows.map(async (u) => {
      try {
        const perms = await SB.listUserPermissions(u.user_id).catch(() => []);
        catCounts[u.user_id] = perms.length;
      } catch (e) { catCounts[u.user_id] = 0; }
    }));
    pageRows.forEach(u => {
      const tr = document.createElement("tr");
      tr.dataset.uid = u.user_id;          // 批量维护：按行定位该用户
      // 勾选框（批量维护入口）：勾中的用户可批量打标签 / 改角色 / 加减专区
      const ckOn = permBatchSel.has(u.user_id) ? " checked" : "";
      const frontZonesRaw = Array.isArray(u.frontend_zones) ? u.frontend_zones : [];
      const manageZones = Array.isArray(u.manage_zones) ? u.manage_zones : [];
      // 「前台可见专区」= 单独配置的 frontend_zones；未配置则跟随全局，直接展开列出全局可见专区
      // 注意：空数组既可能是「从没配过」，也可能是「明确全部取消」——两者语义相反。
      // 明确取消的情况在保存时写入哨兵 ZONE_NONE，这里要区分开，否则全部取消后会又显示成全局全部。
      const frontConfigured = frontZonesRaw.length > 0;
      const frontZones = frontZonesRaw.filter(z => z !== ZONE_NONE);
      const frontZoneKeys = frontConfigured ? frontZones : permGlobalZones;
      const frontZoneTxt = frontZoneKeys.length ? frontZoneKeys.map(z => {
        const zz = PERM_ZONES.find(x => x.key === z);
        return zz ? zz.label : z;
      }).join("、") : (frontConfigured ? "无（已全部关闭）" : "无");
      // 「后台管理专区」= 单独配置的 manage_zones；未配置则为「无后台权限」
      const manageZoneTxt = manageZones.length ? manageZones.map(z => {
        const zz = PERM_ZONES.find(x => x.key === z);
        return zz ? zz.label : z;
      }).join("、") : "无（仅前台）";
      const devTxt = u.device ? escHtml(u.device) : '<span class="hint">未记录</span>';
      const ipTxt = u.ip ? escHtml(u.ip) : '<span class="hint">未记录</span>';
      // 标签列：直接以下拉选择，切换即保存到该用户（无需点编辑区保存）
      const tagSel = '<select class="perm-tag-select" data-uid="' + u.user_id + '">' + permTagOptionsHtml(users, u.user_tag || "") + "</select>";
      // 备注列：自由文本说明（如新用户名/来源/用途）
      const noteTxt = u.user_note ? escHtml(u.user_note) : '<span class="hint">未填写</span>';
      tr.innerHTML =
        '<td class="perm-th-check"><input type="checkbox" class="perm-ck" data-uid="' + u.user_id + '"' + ckOn + '></td>' +
        '<td class="perm-td-user">' + escHtml(u.email || "") + '</td>' +
        '<td class="perm-td-role">' + permRoleLabel(u.role) + '</td>' +
        '<td class="perm-td-tag">' + tagSel + '</td>' +
        '<td class="perm-td-note"><span class="perm-note-edit" data-uid="' + u.user_id + '" title="点击编辑备注">' + noteTxt + '</span></td>' +
        '<td class="perm-td-cats">' + (catCounts[u.user_id] ? catCounts[u.user_id] + " 个类目" : "无") + '</td>' +
        '<td class="perm-td-zones">' + escHtml(frontZoneTxt) + '</td>' +
        '<td class="perm-td-zones">' + escHtml(manageZoneTxt) + '</td>' +
        '<td class="perm-td-device">' + devTxt + '</td>' +
        '<td class="perm-td-ip">' + ipTxt + '</td>' +
        '<td class="perm-td-loc" data-ip="' + escAttr(u.ip || "") + '">' + locCellHtml(u.ip) + '</td>' +
        '<td class="perm-td-ops">' +
          '<button class="btn-ghost small" type="button" data-act="edit" data-uid="' + u.user_id + '">编辑</button>' +
          '<button class="btn-ghost small" type="button" data-act="del" data-uid="' + u.user_id + '" data-email="' + escAttr(u.email || "") + '" style="margin-left:6px;color:var(--danger,#c25e5a)">删除</button>' +
        '</td>';
      const editBtn = tr.querySelector('button[data-act="edit"]');
      editBtn.onclick = () => openPermEditModal(u);
      const delBtn = tr.querySelector('button[data-act="del"]');
      if (delBtn) delBtn.onclick = () => confirmDeletePermUser(u);
      const tagSelect = tr.querySelector(".perm-tag-select");
      tagSelect.onchange = async () => {
        const v = tagSelect.value;
        try {
          await SB.setUserTag(u.user_id, v);
          // 只更新数据与编辑区、筛选候选，绝不整表重建，保持滚动位置不跳
          u.user_tag = v;
          sbToast("已为用户标签设为「" + (v || "无") + "」");
          syncPermTagEditor();
          syncPermTagFilter();
        } catch (e) { sbToast("标签保存失败：" + (e.message || ""), false); }
      };
      // 备注列：点击就地编辑（点击 → 输入框 → 失焦保存，就地更新，不重建整表）
      const noteSpan = tr.querySelector(".perm-note-edit");
      if (noteSpan) noteSpan.onclick = () => {
        const td = noteSpan.parentElement;
        const oldNote = u.user_note || "";
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "input";
        inp.maxLength = 120;
        inp.value = oldNote;
        inp.placeholder = "填写说明（如新用户名/来源/用途），可留空";
        td.innerHTML = "";
        td.appendChild(inp);
        inp.focus();
        inp.select();
        let done = false;
        const commit = async (save) => {
          if (done) return;
          done = true;
          if (save) {
            const v = inp.value.trim();
            if (v !== oldNote) {
              try {
                await SB.setUserNote(u.user_id, v);
                u.user_note = v;
                sbToast("已更新备注");
              } catch (e) { sbToast("备注保存失败：" + (e.message || ""), false); }
            }
          }
          td.innerHTML = u.user_note ? escHtml(u.user_note) : '<span class="hint">未填写</span>';
          // 恢复为可点击 span，重新绑定
          const span = document.createElement("span");
          span.className = "perm-note-edit";
          span.title = "点击编辑备注";
          span.innerHTML = u.user_note ? escHtml(u.user_note) : '<span class="hint">未填写</span>';
          span.onclick = noteSpan.onclick;
          td.innerHTML = "";
          td.appendChild(span);
        };
        inp.onblur = () => commit(true);
        inp.onkeydown = (e) => {
          if (e.key === "Enter") { inp.blur(); }
          else if (e.key === "Escape") { commit(false); }
        };
      };
      body.appendChild(tr);
    });
    // 登录地点：先把本机已缓存/内网的直接填上，其余异步补（不阻塞表格）
    fillLocations(pageRows);
    // 同步顶部「按标签筛选」下拉（保留用户当前选择）
    syncPermTagFilter();
    // 同步批量维护工具条（已选人数 / 全选态 / 标签候选）
    refreshBatchTagOptions();
    updateBatchCount();
    renderPermPager(shown.length);
  }

/* ---------------- 用户权限分配表：分页 ---------------- */
  // 口径：筛选在前、分页在后；「全选」作用于当前筛选结果的全部用户，与当前页无关。
  function renderPermPager(total) {
    const box = $("#perm-pager");
    if (!box) return;
    const pageCount = Math.max(1, Math.ceil(total / permPageSize));
    const from = total ? (permPage - 1) * permPageSize + 1 : 0;
    const to = Math.min(permPage * permPageSize, total);
    let html = '<div class="pp-left">共 <b>' + total + '</b> 个用户' + (total ? '，当前显示第 ' + from + '–' + to + ' 个' : '') + '</div>';
    html += '<div class="pp-mid">';
    html += '<button class="btn-ghost small" type="button" data-pp="first"' + (permPage <= 1 ? ' disabled' : '') + '>« 首页</button>';
    html += '<button class="btn-ghost small" type="button" data-pp="prev"' + (permPage <= 1 ? ' disabled' : '') + '>‹ 上一页</button>';
    html += '<span class="pp-page">第 <b>' + permPage + '</b> / ' + pageCount + ' 页</span>';
  // 用户多、页数多时直接跳页，省得一路点「下一页」
  html += '<label class="pp-jump">跳至 <input id="perm-page-jump" class="input pp-jump-input" type="number" min="1" max="' + pageCount + '" value="' + permPage + '" ' + (pageCount <= 1 ? 'disabled' : '') + '> 页</label>';
    html += '<button class="btn-ghost small" type="button" data-pp="next"' + (permPage >= pageCount ? ' disabled' : '') + '>下一页 ›</button>';
    html += '<button class="btn-ghost small" type="button" data-pp="last"' + (permPage >= pageCount ? ' disabled' : '') + '>末页 »</button>';
    html += '</div>';
    html += '<div class="pp-right"><label class="field" style="margin:0">每页</label>';
    html += '<select id="perm-page-size" class="input" style="max-width:96px">';
    [10, 20, 50, 100].forEach(n => { html += '<option value="' + n + '"' + (n === permPageSize ? ' selected' : '') + '>' + n + ' 条</option>'; });
    html += '</select></div>';
    box.innerHTML = html;
  }

  function bindPermPager() {
    const box = $("#perm-pager");
    if (!box || box.__bound) return;
    box.__bound = true;
    box.addEventListener("click", (e) => {
      const b = e.target && e.target.closest ? e.target.closest("button[data-pp]") : null;
      if (!b || b.disabled) return;
      const total = permShownIds.length;
      const pageCount = Math.max(1, Math.ceil(total / permPageSize));
      const act = b.getAttribute("data-pp");
      if (act === "first") permPage = 1;
      else if (act === "prev") permPage = Math.max(1, permPage - 1);
      else if (act === "next") permPage = Math.min(pageCount, permPage + 1);
      else if (act === "last") permPage = pageCount;
      renderPermTable(permUsers);
      const t = $(".perm-table-wrap") || $("#perm-table-body");
      if (t && t.scrollIntoView) t.scrollIntoView({ block: "nearest" });
    });
    // 跳页：回车或失焦生效；非法值（越界/非数字）自动回落，不做无提示的静默跳转
    const jump = (el) => {
      if (!el) return;
      const pageCount = Math.max(1, Math.ceil(permShownIds.length / permPageSize));
      let v = parseInt(el.value, 10);
      if (!isFinite(v)) v = permPage;
      v = Math.max(1, Math.min(pageCount, v));
      el.value = v;
      if (v === permPage) return;
      permPage = v;
      renderPermTable(permUsers);
    };
    box.addEventListener("keydown", (e) => {
      const inp = e.target && e.target.closest ? e.target.closest("#perm-page-jump") : null;
      if (!inp) return;
      if (e.key === "Enter") { e.preventDefault(); jump(inp); }
    });
    box.addEventListener("blur", (e) => {
      const inp = e.target && e.target.closest ? e.target.closest("#perm-page-jump") : null;
      if (inp) jump(inp);
    }, true);

    box.addEventListener("change", (e) => {
      const sel = e.target && e.target.closest ? e.target.closest("#perm-page-size") : null;
      if (!sel) return;
      permPageSize = Math.max(1, parseInt(sel.value, 10) || 20);
      permPage = 1;
      renderPermTable(permUsers);
    });
  }

// 同步编辑区的标签下拉（与权限表标签一致）
  function syncPermTagEditor() {
    const tagInp = $("#perm-tag");
    if (!tagInp) return;
    const u = permUsers.find(x => x.user_id === ($("#perm-user")?.value || ""));
    tagInp.value = u ? (u.user_tag || "") : "";
  }

// 同步「按标签筛选」下拉的候选（预设 + 已出现标签），并保持当前选中
  function syncPermTagFilter() {
    const f = $("#perm-tag-filter");
    if (!f) return;
    const cur = f.value || "";
    let html = '<option value="">全部标签</option><option value="' + NONE_TAG + '">无标签</option>';
    permTagChoices(permUsers).forEach(t => {
      html += '<option value="' + escAttr(t) + '">' + escHtml(t) + "</option>";
    });
    f.innerHTML = html;
    f.value = cur;
  }

async function loadPermForUser(user) {
    if (!user) return;
    const roleSel = $("#perm-role");
    if (roleSel) roleSel.value = user.role || "visitor";
    const tagSel = $("#perm-tag");
    if (tagSel) {
      tagSel.innerHTML = permTagOptionsHtml(permUsers, user.user_tag || "");
      tagSel.value = user.user_tag || "";
    }
    const noteInp = $("#perm-note");
    if (noteInp) noteInp.value = user.user_note || "";
    const uid = user.user_id;
    // 类目池子 = 标签管理的全量类目（跨专区同一套），授权只勾一次、四专区共用
    const [allCats, perm, myZones] = await Promise.all([
      SB.listZoneCats("recruit").catch(() => []),
      SB.listUserPermissions(uid).catch(() => []),
      SB.getUserManageZones(uid).catch(() => []),
    ]);
    renderPermCats(allCats, perm);
    renderPermZones(myZones);
  }

// 弹窗已勾类目
  function openPermEditModal(u) {
    if (!u) return;
    permEditUid = u.user_id;
    const title = $("#perm-edit-title");
    if (title) title.textContent = "编辑用户权限 · " + (u.email || u.user_id);
    const roleSel = $("#perm-edit-role");
    if (roleSel) roleSel.value = u.role || "visitor";
    const tagSel = $("#perm-edit-tag");
    if (tagSel) {
      tagSel.innerHTML = permTagOptionsHtml(permUsers, u.user_tag || "");
      tagSel.value = u.user_tag || "";
    }
    const noteInp = $("#perm-edit-note");
    if (noteInp) noteInp.value = u.user_note || "";
    const modal = $("#perm-edit-modal");
    if (modal) modal.classList.remove("hidden");
    // 异步加载类目池 + 当前授权 + 前端可见专区(frontend_zones) + 后台可管理专区(manage_zones) + 前台导出专区
    Promise.all([
      SB.listZoneCats("recruit").catch(() => []),
      SB.listUserPermissions(u.user_id).catch(() => []),
      SB.getUserFrontendZones(u.user_id).catch(() => []),
      SB.getUserManageZones(u.user_id).catch(() => []),
      (typeof SB.getUserExportZones === "function" ? SB.getUserExportZones(u.user_id) : Promise.resolve([])).catch(() => []),
      (typeof SB.getUserExportOpts === "function" ? SB.getUserExportOpts(u.user_id) : Promise.resolve({})).catch(() => ({})),
    ]).then(([allCats, perm, frontZones, manageZones, exportZones, exportOpts]) => {
      permEditAllCats = allCats;
      renderPermEditCats(allCats, perm);
      const fz = permZonesWithMerge((frontZones || []).filter(z => z !== ZONE_NONE));
      renderPermEditZones(fz.list, "#perm-edit-zones", fz.auto);
      renderPermEditZones(manageZones, "#perm-edit-manage-zones");
      renderPermEditExport(exportZones, "#perm-edit-export-zones", exportOpts);
    });
  }

// 前台导出权限：勾选框（只列已实现导出的专区）+ 每个专区下的选项级勾选（20261205B）
function renderPermEditExport(checked, containerId, opts) {
    const box = $(containerId || "#perm-edit-export-zones");
    if (!box) return;
    box.innerHTML = "";
    const set = new Set((checked || []));
    const optMap = (opts && typeof opts === "object" && !Array.isArray(opts)) ? opts : {};
    PERM_EXPORT_ZONES.forEach(z => {
      const wrap = document.createElement("div");
      wrap.className = "perm-export-zone";
      wrap.setAttribute("data-zone", z.key);

      const lab = document.createElement("label");
      lab.className = "perm-zone-item";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.value = z.key; cb.checked = set.has(z.key);
      cb.className = "perm-export-zone-cb";
      lab.appendChild(cb); lab.appendChild(document.createTextNode(z.label));
      wrap.appendChild(lab);

      /* 选项级：勾了本专区才展开；该专区没单独配过 = 全选（老数据兼容） */
      const sub = document.createElement("div");
      sub.className = "perm-export-opts";
      sub.style.display = cb.checked ? "" : "none";
      const cur = Array.isArray(optMap[z.key]) ? optMap[z.key] : null;
      EXPORT_OPTIONS.forEach(o => {
        const l2 = document.createElement("label");
        l2.className = "perm-zone-item perm-export-opt";
        const c2 = document.createElement("input");
        c2.type = "checkbox"; c2.value = o.key;
        c2.className = "perm-export-opt-cb";
        c2.checked = cur ? cur.indexOf(o.key) >= 0 : true;
        l2.appendChild(c2); l2.appendChild(document.createTextNode(o.label));
        sub.appendChild(l2);
      });
      cb.addEventListener("change", () => { sub.style.display = cb.checked ? "" : "none"; });
      wrap.appendChild(sub);
      box.appendChild(wrap);
    });
    /* 版本自证：能看见这行字，说明跑的就是带「营销节点榜」的这一版；
       括号里出现「引用 ?v=…」，说明 HTML 还是旧的（js 换了、html 没换）。 */
    const badge = document.getElementById("perm-export-ver");
    const txt = "脚本 v" + PERM_BUILD + " · 共 " + PERM_EXPORT_ZONES.length + " 项"
      + (PERM_SRC_VER && PERM_SRC_VER !== PERM_BUILD ? " · 页面引用 ?v=" + PERM_SRC_VER + "（admin.html 未更新）" : "");
    if (badge) { badge.textContent = "（" + txt + "）"; badge.style.color = (PERM_SRC_VER && PERM_SRC_VER !== PERM_BUILD) ? "#c0392b" : ""; }
    try { console.log("[前台导出权限] " + txt + " · " + PERM_EXPORT_ZONES.map(z => z.key).join(",")); } catch (e) {}
  }

function closePermEditModal() {
    const modal = $("#perm-edit-modal");
    if (modal) modal.classList.add("hidden");
    permEditUid = null;
  }

function renderPermEditCats(cats, checked) {
    const box = $("#perm-edit-cats");
    if (!box) return;
    box.innerHTML = "";
    if (!cats.length) { box.innerHTML = '<span class="hint">暂无类目，请先到「标签管理/类目设置」新增。</span>'; return; }
    const norm = s => (s || "").trim();
    const chk = new Set((checked || []).map(norm));
    cats.forEach(c => {
      const lab = document.createElement("label");
      lab.className = "perm-cat-item";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.value = c.name; cb.checked = chk.has(norm(c.name));
      cb.onchange = updatePermEditCatCount;
      lab.appendChild(cb); lab.appendChild(document.createTextNode(c.name));
      box.appendChild(lab);
    });
    updatePermEditCatCount();
  }

/* 20261124A：渠道合并对比从「跟随来源专区」改成「独立授权」 ---------------
   改版前它不在勾选清单里，所以老账号的前台可见专区里必然没有 merge ——
   这并不代表超管拒绝过它。打开编辑弹窗时默认补勾一次（并给出说明），保存即正式生效；
   超管也可以直接取消勾选，把这一页单独关掉（不会影响「渠道对比」）。 */
const MERGE_LEGACY_DEPS = ["rank", "rhythm", "pinterest", "shein", "tiktok"];
function permZonesWithMerge(declared) {
  const list = Array.isArray(declared) ? declared.slice() : [];
  // 空数组 = 跟随全局；[ZONE_NONE] = 明确全部关闭。这两种都不自动补。
  if (!list.length) return { list, auto: false };
  if (list.indexOf("merge") >= 0 || list.indexOf(ZONE_NONE) >= 0) return { list, auto: false };
  const hasDep = MERGE_LEGACY_DEPS.some(k => list.indexOf(k) >= 0);
  if (hasDep) list.push("merge");
  return { list, auto: hasDep };
}

function renderPermEditZones(checked, containerId, autoMerge) {
    const box = $(containerId || "#perm-edit-zones");
    if (!box) return;
    box.innerHTML = "";
    const set = new Set((checked || []));
    PERM_ZONES.forEach(z => {
      const lab = document.createElement("label");
      lab.className = "perm-zone-item";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.value = z.key; cb.checked = set.has(z.key);
      lab.appendChild(cb); lab.appendChild(document.createTextNode(z.label));
      box.appendChild(lab);
    });
    if (autoMerge) {
      const tip = document.createElement("span");
      tip.className = "hint";
      tip.textContent = "「渠道合并对比」本次改为独立授权：已按它原来能看到的状态默认勾上，保存后正式生效；取消勾选即单独关闭这一页（不影响渠道对比）。";
      box.appendChild(tip);
    }
  }

function updatePermEditCatCount() {
    const cnt = $("#perm-edit-cats-count");
    if (!cnt) return;
    const total = document.querySelectorAll("#perm-edit-cats input[type=checkbox]").length;
    const picked = document.querySelectorAll("#perm-edit-cats input[type=checkbox]:checked").length;
    cnt.textContent = "已选 " + picked + " / " + total;
  }

// 提交弹窗编辑：写入角色/标签/备注/类目/专区，完成后就地更新该行，不重建整表
  async function savePermEditModal() {
    const uid = permEditUid;
    if (!uid) return;
    const role = $("#perm-edit-role")?.value || "visitor";
    const tag = ($("#perm-edit-tag")?.value || "").trim();
    const note = ($("#perm-edit-note")?.value || "").trim();
    const cats = [...document.querySelectorAll("#perm-edit-cats input:checked")].map(i => i.value);
    const frontZones = [...document.querySelectorAll("#perm-edit-zones input:checked")].map(i => i.value);
    const manageZones = [...document.querySelectorAll("#perm-edit-manage-zones input:checked")].map(i => i.value);
    const exportZones = [...document.querySelectorAll("#perm-edit-export-zones .perm-export-zone-cb:checked")].map(i => i.value);
    /* 20261205B：逐专区的选项级勾选；一个都没勾存哨兵（不能存空数组，那会被当成「没限制」） */
    const exportOpts = {};
    document.querySelectorAll("#perm-edit-export-zones .perm-export-zone").forEach(zw => {
      const zcb = zw.querySelector(".perm-export-zone-cb");
      if (!zcb || !zcb.checked) return;
      const arr = [...zw.querySelectorAll(".perm-export-opt-cb:checked")].map(i => i.value);
      exportOpts[zcb.value] = arr.length ? arr : [EXPORT_OPT_NONE];
    });
    try {
      /* 逐项写库：备注 / 标签 / 角色 / 可见专区 / 可管专区各自独立。
         这几处对应 profiles 表的不同列，历史上加过好几轮列；某一张库少了其中一列，
         以前会在第一步就抛错，导致后面的类目授权根本没执行，用户只看到一句「保存失败」。
         现在分别记录，最后一次性说明哪一项没写进去。 */
      const softFail = [];
      const step = async (label, fn) => {
        try { await fn(); } catch (e) { softFail.push(label + "（" + (e.message || "未知原因") + "）"); }
      };
      await step("备注", () => SB.setUserNote(uid, note));
      await step("标签", () => SB.setUserTag(uid, tag));
      await step("角色", () => SB.setUserRole(uid, role));
      // 前端可见专区（frontend_zones）
      // 全都不勾 = 明确「一个都不给看」，必须写哨兵；写空数组会被当成「未配置 → 跟随全局」，
      // 于是取消勾选后反而又显示全部专区（本次修的 bug）。
      await step("前台可见专区", () => SB.setUserFrontendZones(uid, frontZones.length ? frontZones : [ZONE_NONE]));
      // 后台可管理专区（manage_zones）
      await step("后台可管理专区", () => SB.setUserManageZones(uid, manageZones));
      // 前台导出权限（site_settings.frontend_dims.export_zones）
      await step("前台导出权限", () => SB.setUserExportZones(uid, exportZones));
      await step("前台导出选项", () => (typeof SB.setUserExportOpts === "function"
        ? SB.setUserExportOpts(uid, exportOpts)
        : Promise.resolve()));
      // 类目授权：与界面「跨专区统一生效」语义一致，写入全部四个专区
      // （无论超管是否勾了后台可管理专区，管理员在任一被授权专区上传都可受该类目约束）
      // 注意：已下线的专区不要再写入；新增专区若要卡类目，在这里补 key
      const ALL_CAT_ZONES = ["visual", "trend", "recruit", "bestseller", "movement", "rhythm", "pinterest", "shein", "tiktok", "compare"];
      /* 逐专区独立保存：某一个专区被数据库拒绝（专区名的 CHECK 约束、缺列、RLS），
         不能再让整次保存中断——否则前面几个专区已写、后面全部没写，用户看到「保存失败」却不知道该信哪一部分。
         现在把失败收集起来，最后一次性说明「哪些成功、哪些走了字典、哪些真的没存进去」。 */
      const viaDict = [], hardFail = [];
      for (const z of ALL_CAT_ZONES) {
        try {
          const r = await SB.setUserPermissions(uid, z, cats);
          if (r && r.via === "dict") viaDict.push(zoneLabelOf(z));
        } catch (e) {
          hardFail.push(zoneLabelOf(z) + "（" + (e.message || "未知原因") + "）");
        }
      }
      if (softFail.length || hardFail.length) {
        const parts = [];
        if (softFail.length) parts.push("未写入：" + softFail.join("；"));
        if (hardFail.length) parts.push("类目授权未存：" + hardFail.join("；"));
        if (viaDict.length) parts.push(viaDict.join("、") + " 的类目授权改由站点设置承载（已生效，可正常传图），数据库那条旧约束不收这类专区名，点上方「授权体检 / 修复」可再补一次专区白名单");
        sbToast("已保存，但有部分未生效 —— " + parts.join(" · "), false);
      } else if (viaDict.length) {
        /* 20261115G：这份授权现在由站点设置承载，图片服务已按它放行 —— 是「生效但未镜像进数据库」，
           不再用「传图会被拒」这种说法，避免超管以为还得跑 SQL 才能用。 */
        sbToast("已保存。" + viaDict.join("、") + " 的类目授权由站点设置承载，当前就在生效，该管理员可正常传图；数据库里那张授权表不收这类专区名（旧约束），需要同步可选点上方「授权体检 / 修复」补一次专区白名单");
      } else {
        sbToast("该用户角色与权限已保存");
      }
      // 就地更新内存数据 + 刷新该行 + 同步编辑区/筛选
      const u = permUsers.find(x => x.user_id === uid);
      if (u) { u.role = role; u.user_tag = tag; u.user_note = note; }
      syncPermTagEditor(); syncPermTagFilter();
      $("#perm-note") && (($("#perm-note")).value = note);
      await renderPermTable(permUsers);
      closePermEditModal();
    } catch (e) { sbToast("保存失败：" + (e.message || ""), false); }
  }

function bindPermEditModal() {
    const modal = $("#perm-edit-modal");
    if (!modal) return;
    const close = $("#perm-edit-close");
    if (close) close.onclick = closePermEditModal;
    const cancel = $("#perm-edit-cancel");
    if (cancel) cancel.onclick = closePermEditModal;
    const save = $("#perm-edit-save");
    if (save) save.onclick = savePermEditModal;
    const allBtn = $("#perm-edit-cats-all");
    if (allBtn) allBtn.onclick = () => {
      document.querySelectorAll("#perm-edit-cats input[type=checkbox]").forEach(cb => cb.checked = true);
      updatePermEditCatCount();
    };
    const noneBtn = $("#perm-edit-cats-none");
    if (noneBtn) noneBtn.onclick = () => {
      document.querySelectorAll("#perm-edit-cats input[type=checkbox]").forEach(cb => cb.checked = false);
      updatePermEditCatCount();
    };
    // 弹窗遮罩点击关闭
    modal.addEventListener("click", (e) => { if (e.target === modal) closePermEditModal(); });
  }

// ============ 超管：新增用户（邮箱 + 密码，走 Worker Auth Admin API） ============
  function openPermCreateModal() {
    const modal = $("#perm-create-modal");
    if (!modal) return;
    const email = $("#perm-create-email");
    const pwd = $("#perm-create-password");
    if (email) email.value = "";
    if (pwd) pwd.value = "";
    modal.classList.remove("hidden");
    setTimeout(() => email && email.focus(), 60);
  }

function closePermCreateModal() {
    const modal = $("#perm-create-modal");
    if (modal) modal.classList.add("hidden");
  }

async function savePermCreateModal() {
    const email = ($("#perm-create-email")?.value || "").trim();
    const pwd = ($("#perm-create-password")?.value || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { sbToast("请输入正确的邮箱", false); return; }
    if (pwd.length < 6) { sbToast("密码至少 6 位", false); return; }
    const saveBtn = $("#perm-create-save");
    if (saveBtn) saveBtn.disabled = true;
    try {
      await SB.superCreateUser(email, pwd);
      sbToast("已创建账户：" + email);
      closePermCreateModal();
      await loadPermPanel();
    } catch (e) {
      sbToast("创建失败：" + (e.message || ""), false);
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

function bindPermCreateUser() {
    const btn = $("#perm-add-user-btn");
    if (btn) btn.onclick = openPermCreateModal;
    const modal = $("#perm-create-modal");
    if (!modal) return;
    const close = $("#perm-create-close");
    if (close) close.onclick = closePermCreateModal;
    const cancel = $("#perm-create-cancel");
    if (cancel) cancel.onclick = closePermCreateModal;
    const save = $("#perm-create-save");
    if (save) save.onclick = savePermCreateModal;
    modal.addEventListener("click", (e) => { if (e.target === modal) closePermCreateModal(); });
  }

// ============ 超管：删除用户（走 Worker Auth Admin API，二次确认） ============
  async function confirmDeletePermUser(u) {
    if (!u || !u.user_id) return;
    if (!(await uiConfirm("确定删除用户「" + (u.email || u.user_id) + "」？\n删除后将无法登录，其权限与引导数据一并清除。此操作不可恢复。"))) return;
    (async () => {
      try {
        await SB.superDeleteUser(u.user_id);
        sbToast("已删除用户：" + (u.email || ""));
        // 就地移除该行，避免整表重建跳滚动
        permUsers = permUsers.filter(x => x.user_id !== u.user_id);
        renderPermTable(permUsers);
      } catch (e) {
        sbToast("删除失败：" + (e.message || ""), false);
      }
    })();
  }

function renderPermZones(checked) {
    const box = $("#perm-zones");
    if (!box) return;
    box.innerHTML = "";
    const set = new Set((checked || []));
    PERM_ZONES.forEach(z => {
      const lab = document.createElement("label");
      lab.className = "perm-zone-item";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.value = z.key; cb.checked = set.has(z.key);
      lab.appendChild(cb); lab.appendChild(document.createTextNode(z.label));
      box.appendChild(lab);
    });
  }

function renderPermCats(cats, checked) {
    const box = $("#perm-cats");
    if (!box) return;
    box.innerHTML = "";
    if (!cats.length) { box.innerHTML = '<span class="hint">暂无类目，请先到「标签管理/类目设置」新增。</span>'; return; }
    const norm = s => (s || "").trim();
    const chk = new Set((checked || []).map(norm));
    cats.forEach(c => {
      const lab = document.createElement("label");
      lab.className = "perm-cat-item";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.value = c.name; cb.checked = chk.has(norm(c.name));
      cb.onchange = updatePermCatCount;
      lab.appendChild(cb); lab.appendChild(document.createTextNode(c.name));
      box.appendChild(lab);
    });
    updatePermCatCount();
  }

function updatePermCatCount() {
    const cnt = document.querySelector("#perm-cats-count");
    if (!cnt) return;
    const total = document.querySelectorAll("#perm-cats input[type=checkbox]").length;
    const picked = document.querySelectorAll("#perm-cats input[type=checkbox]:checked").length;
    cnt.textContent = "已选 " + picked + " / " + total;
  }

// ================= 专区管理（新增 / 改名 / 删除） =================
// 专区定义存于 site_settings.frontend_zone_visibility.__defs（无需改数据库）
const ZDEF_HREF_PRESETS = [
  { label: "（不显示在前台菜单）", href: "" },
  { label: "视觉专区页 (index.html)", href: "index.html" },
  { label: "趋势专区页 (trends.html)", href: "trends.html" },
  { label: "招品回品 (trends.html#recruit)", href: "trends.html#recruit" },
  { label: "BESTSELLER (trends.html#bestseller)", href: "trends.html#bestseller" },
  { label: "趋势上升榜 (rank.html)", href: "rank.html" },
  { label: "上新节奏 · 月度趋势 (rhythm.html)", href: "rhythm.html" },
  { label: "营销日历 (marketing.html)", href: "marketing.html" },
  { label: "P 专区 (pinterest.html)", href: "pinterest.html" },
  { label: "S 专区 (shein.html)", href: "shein.html" },
  { label: "T 专区 (tiktok.html)", href: "tiktok.html" },
  { label: "渠道对比 (compare.html)", href: "compare.html" },
  { label: "渠道合并对比 (merge.html)", href: "merge.html" },
];

function zdefKey(label) {
  const base = String(label || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (base) return base.slice(0, 24);
  return "z" + Date.now().toString(36);
}

function currentZoneDefs() {
  const d = window.ZONE_DEFS;
  if (Array.isArray(d) && d.length) return d.map(z => ({ key: z.key, label: z.label, href: z.href || "" }));
  return [];
}

async function persistZoneDefs(defs) {
  await SB.setZoneDefs(defs);
  await reloadZoneDefs();
  syncPermZones();
  if (window.Common && Common.zones) { Common.zones.setDefs(window.ZONE_DEFS); Common.zones.renderNav(); }
  await renderZoneDefsBox();
  // 让「顶部菜单项 · 前台可见」「各专区类目可见」两张表也换成新的专区集合
  try { await loadZoneVisibility(); } catch (e) {}
  try { await loadCatVisibility(); } catch (e) {}
}

async function renderZoneDefsBox() {
  const box = document.querySelector("#zone-defs-box");
  if (!box) return;
  const defs = currentZoneDefs();
  const builtinKeys = (window.ZONE_DEFS_DEFAULT || []).map(z => z.key);
  box.innerHTML = "";
  const head = document.createElement("div");
  head.className = "zdef-row zdef-head";
  head.innerHTML = '<span class="zdef-c1">专区名称</span><span class="zdef-c2">前台链接</span><span class="zdef-c3">标识</span><span class="zdef-c4"></span>';
  box.appendChild(head);

  defs.forEach(d => {
    const row = document.createElement("div");
    row.className = "zdef-row";
    const builtin = builtinKeys.indexOf(d.key) >= 0;
    const opts = ZDEF_HREF_PRESETS.slice();
    if (d.href && !opts.some(o => o.href === d.href)) opts.push({ label: "自定义：" + d.href, href: d.href });
    row.innerHTML =
      '<input class="input zdef-label" value="' + escHtml(d.label || "") + '" placeholder="专区名称">' +
      '<select class="input zdef-href">' + opts.map(o =>
        '<option value="' + escHtml(o.href) + '"' + (o.href === (d.href || "") ? " selected" : "") + '>' + escHtml(o.label) + '</option>'
      ).join("") + '</select>' +
      '<code class="zdef-key">' + escHtml(d.key) + '</code>' +
      '<span class="zdef-ops"><button class="btn-ghost zdef-save" type="button">保存</button>' +
      (builtin ? '' : '<button class="btn-ghost zdef-del" type="button">删除</button>') + '</span>';
    row.querySelector(".zdef-save").onclick = async () => {
      const label = row.querySelector(".zdef-label").value.trim();
      const href = row.querySelector(".zdef-href").value;
      if (!label) { sbToast("专区名称不能为空", false); return; }
      const next = currentZoneDefs().map(x => x.key === d.key ? { key: x.key, label: label, href: href } : x);
      try { await persistZoneDefs(next); sbToast("已保存：" + label); }
      catch (e) { sbToast("保存失败：" + (e.message || ""), false); }
    };
    if (!builtin) row.querySelector(".zdef-del").onclick = async () => {
      if (!(await uiConfirm("确定删除专区「" + (d.label || d.key) + "」？删除后该专区不再出现在前台菜单与权限勾选列表里（已勾选该专区的用户会失去这一项）。"))) return;
      const next = currentZoneDefs().filter(x => x.key !== d.key);
      try { await persistZoneDefs(next); sbToast("已删除：" + (d.label || d.key)); }
      catch (e) { sbToast("删除失败：" + (e.message || ""), false); }
    };
    box.appendChild(row);
  });

  const foot = document.createElement("div");
  foot.className = "zdef-row zdef-new";
  foot.innerHTML =
    '<input id="zdef-new-label" class="input zdef-label" placeholder="新专区名称，如 上新专区">' +
    '<select id="zdef-new-href" class="input zdef-href">' + ZDEF_HREF_PRESETS.map(o =>
      '<option value="' + escHtml(o.href) + '"' + (o.href === "rank.html" ? " selected" : "") + '>' + escHtml(o.label) + '</option>'
    ).join("") + '</select>' +
    '<span class="zdef-c3"><button id="zdef-add" class="btn-primary" type="button">＋ 新增专区</button></span><span></span>';
  box.appendChild(foot);

  const add = document.querySelector("#zdef-add");
  if (add) add.onclick = async () => {
    const label = (document.querySelector("#zdef-new-label").value || "").trim();
    const href = document.querySelector("#zdef-new-href").value || "";
    if (!label) { sbToast("请填写新专区名称", false); return; }
    const defs2 = currentZoneDefs();
    let key = zdefKey(label), i = 2;
    while (defs2.some(x => x.key === key)) key = zdefKey(label) + "-" + (i++);
    defs2.push({ key: key, label: label, href: href });
    try {
      await persistZoneDefs(defs2);
      sbToast("已新增专区：" + label + "（记得给管理员勾选该专区权限）");
    } catch (e) { sbToast("新增失败：" + (e.message || ""), false); }
  };
}

function bindPermission() {
    // 按标签筛选：选择后权限表仅显示匹配标签的用户
    const tagFilter = $("#perm-tag-filter");
    if (tagFilter) tagFilter.onchange = () => { permTagFilter = tagFilter.value; renderPermTable(permUsers); };
    bindDefaultPerms();
    bindPermEditModal();
    bindPermCreateUser();
    bindPermBatch();
    bindPermPager();
    bindPermAudit();
  }

/* ===== 20261115B · 类目授权体检 / 一键修复 =====
   为什么需要它：保存类目授权时若数据库拒收（专区列的 CHECK 约束、缺列、RLS），
   授权会被「暂存」到站点设置里。后台页面按暂存放行 → 超管以为设好了；
   但图片服务（守门员）和数据库行级策略只认授权表 → 管理员点上传就 403、
   图片存进对象存储却写不进清单，表现就是「传图报错、后台看不到图」。 */
function nameOfUid(uid) {
  const u = (permUsers || []).find(x => x.user_id === uid);
  return (u && (u.email || u.user_id)) || uid || "未知用户";
}

function bindPermAudit() {
  const btn = $("#perm-audit-btn");
  if (!btn) return;
  btn.onclick = () => runPermAudit(false);
}

async function runPermAudit(repair) {
  const box = $("#perm-audit-box");
  if (!box) return;
  box.style.display = "block";
  box.innerHTML = '<h4>授权体检</h4><p class="pa-tip">' + (repair ? "正在把暂存的授权写回数据库…" : "正在读取授权表与暂存区…") + '</p>';
  let table = null, dict = null, wv = null;
  try {
    const r = await Promise.all([SB.permTableSnapshot(), SB.permDictSnapshot(), SB.workerVersion ? SB.workerVersion() : Promise.resolve(null)]);
    table = r[0]; dict = r[1] || {}; wv = r[2];
  } catch (e) {
    box.innerHTML = '<h4>授权体检</h4><p class="pa-bad">读取失败：' + escHtml(e.message || "未知错误") + '</p>';
    return;
  }
  const dictUsers = Object.keys(dict);
  const zonesOf = (o) => Object.keys(o || {});
  // 统计
  let tRows = 0;
  Object.keys(table || {}).forEach(u => zonesOf(table[u]).forEach(z => { tRows += (table[u][z] || []).length; }));
  let dRows = 0, dPairs = 0;
  dictUsers.forEach(u => zonesOf(dict[u]).forEach(z => { dRows += (dict[u][z] || []).length; dPairs++; }));

  let html = '<h4>授权体检</h4>';
  /* 图片服务版本：这是最容易漏的一环 —— 推送 GitHub 只更新前台页面，
     图片服务是单独部署的。它没更新，前台再新、上传依旧会被判无权限。 */
  if (wv === null) {
    html += '';
  } else if (!wv.ok) {
    html += '<p class="pa-bad">图片服务连通性异常（版本查询失败），上传一定不成功。请确认图片服务已部署、地址配置正确。</p>';
  } else if (!wv.dictAuth) {
    html += '<p class="pa-bad">当前图片服务是<b>旧版本</b>（' + escHtml(wv.build || "无版本号") +
      '）：它还不认识「暂存授权」，管理员上传仍会被判无权限。<b>请重新部署图片服务</b>（不是推 GitHub，是部署 worker）。</p>';
  } else {
    html += '<p class="pa-ok">图片服务：' + escHtml(wv.build || "已更新") + '（已支持暂存授权，上传通道正常）</p>';
  }
  const canDict = !!(wv && wv.ok && wv.dictAuth);
  html += '<div class="pa-sum">' +
    '<span>授权表（数据库）：<b>' + tRows + '</b> 条</span>' +
    '<span>站点设置承载：<b class="' + (dPairs ? (canDict ? "pa-ok" : "pa-bad") : "pa-ok") + '">' + dPairs + '</b> 组 / ' + dRows + ' 条</span>' +
    '</div>';

  if (!table) {
    html += '<p class="pa-bad">授权表读取失败：可能是登录状态已失效，或数据库策略不允许当前账号读取。请退出后重新登录再试。</p>';
  }

  /* 20261115G：口径改了 —— 「没写进授权表」不等于「没生效」。
     授权存在站点设置里、图片服务又认这份暂存，那就是可用的正常状态，不必挂红字。 */
  if (!dictUsers.length) {
    html += '<p class="pa-ok">授权都在授权表里，管理员上传与入库的权限链路是通的。</p>';
  } else if (canDict) {
    html += '<p class="pa-ok">下面这些类目授权存在站点设置里（不进授权表），<b>当前就在生效</b>：图片服务已按它放行，对应管理员可以正常传图，后台也能看到图。</p>';
  } else {
    html += '<p class="pa-bad">下面这些类目授权只存在站点设置里，而<b>当前图片服务是旧版本，还不认识「暂存授权」</b>，所以对应管理员点上传会被拒。请先重新部署图片服务（不是推 GitHub，是部署 worker）。</p>';
  }

  if (dictUsers.length) {
    html += '<table><thead><tr><th>用户</th><th>专区</th><th>类目数</th><th>授权表同专区</th><th>现在能否传图</th></tr></thead><tbody>';
    dictUsers.forEach(uid => {
      zonesOf(dict[uid]).forEach(z => {
        const n = (dict[uid][z] || []).length;
        const inTable = (table && table[uid] && table[uid][z]) ? table[uid][z].length : 0;
        const okNow = canDict ? '<b class="pa-ok">可以</b>' : '<b class="pa-bad">图片服务旧版</b>';
        html += '<tr><td>' + escHtml(nameOfUid(uid)) + '</td><td>' + escHtml(zoneLabelOf(z)) +
          '</td><td>' + n + '</td><td>' + inTable + '</td><td>' + okNow + '</td></tr>';
      });
    });
    html += '</tbody></table>';
  }

  /* 20261115G · 传图自检：选人 + 专区 + 类目 → 问图片服务「这张图能不能传」。
     管理员报 403 时，超管在这里点一下就能看到是哪一环缺（角色 / 专区 / 类目），不用再猜。 */
  const diagList = (permUsers || []).filter(u => u && u.user_id);
  html += '<div class="pa-diag"><b>传图自检</b>' +
    '<select id="perm-diag-uid" class="input">' +
    (diagList.length
      ? diagList.map(u => '<option value="' + escAttr(u.user_id) + '">' + escHtml(u.email || u.user_id) + '</option>').join('')
      : '<option value="">（我自己）</option>') +
    '</select>' +
    '<select id="perm-diag-zone" class="input">' +
    PERM_ZONES.map(z => '<option value="' + escAttr(z.key) + '">' + escHtml(z.label) + '</option>').join('') +
    '</select>' +
    '<input id="perm-diag-cat" class="input" placeholder="类目名（可留空）" />' +
    '<button id="perm-diag-run" class="btn-ghost small" type="button">查</button>' +
    '</div><div id="perm-diag-out" class="pa-diag-out"></div>';

  html += '<div class="pa-act">';
  if (dictUsers.length) {
    html += '<button id="perm-audit-fix" class="btn-primary small" type="button">一键修复（补齐专区白名单并尽量写回数据库）</button>';
  }
  html += '<button id="perm-audit-refresh" class="btn-ghost small" type="button">重新体检</button>' +
    '<button id="perm-audit-close" class="btn-ghost small" type="button">收起</button>' +
    '<span class="pa-tip">修复后请让对应管理员重新登录一次再传图。</span></div>';

  if (repairResult) {
    const rr = repairResult;
    const effList = rr.effective || rr.blocked || [];
    const badN = (rr.failed || []).length;
    html += '<p style="margin-top:8px">修复结果：写回数据库 <b class="pa-ok">' + rr.fixed.length + '</b> 组' +
      (effList.length ? '，由站点设置承载 <b class="pa-ok">' + effList.length + '</b> 组（已生效）' : '') +
      (badN ? '，真失败 <b class="pa-bad">' + badN + '</b> 组' : '') + '</p>';
    if (rr.zoneAdded) {
      html += '<p class="pa-ok">已把 ' + rr.zoneAdded + ' 个专区补进对应管理员的后台专区白名单（这一步原来可能是传图 403 的真正原因）。</p>';
    }
    if (effList.length && !badN) {
      html += '<p class="pa-ok">授权已经全部生效：被站点设置承载的那 ' + effList.length + ' 组，数据库里那条「专区允许值」的旧约束不收这个专区名，但<b>不影响使用</b> —— 前台和图片服务都按它放行，对应管理员现在就能正常传图、后台也能看到图。</p>';
    }
    if (rr.needsSql) {
      html += '<p class="pa-tip">可选（想让数据库也存一份）：执行仓库里 <b>sql/patch_20261110A_zone_constraint.sql</b>（只删这条校验，不动数据），再点一次「一键修复」。不执行也能正常用。' +
        (rr.stoppedEarly ? '本次已自动停止后续尝试，避免刷出一屏报错。' : '') + '</p>';
    }
    if (badN) {
      html += '<p class="pa-bad">这些没有生效，原因在下面（多半是登录状态失效或网络中断，重登后再点一次修复即可）：</p>';
      html += '<table><thead><tr><th>用户</th><th>专区</th><th>原因</th></tr></thead><tbody>';
      (rr.failed || []).forEach(x => {
        html += '<tr><td>' + escHtml(nameOfUid(x.uid)) + '</td><td>' + escHtml(zoneLabelOf(x.zone)) +
          '</td><td>' + escHtml(String(x.reason || "").slice(0, 160)) + '</td></tr>';
      });
      html += '</tbody></table>';
    }
  }
  box.innerHTML = html;

  const fix = $("#perm-audit-fix");
  if (fix) fix.onclick = () => runPermAudit(true);
  const rf = $("#perm-audit-refresh");
  if (rf) rf.onclick = () => { repairResult = null; runPermAudit(false); };
  const cl = $("#perm-audit-close");
  if (cl) cl.onclick = () => { box.style.display = "none"; };
  const dgRun = $("#perm-diag-run");
  if (dgRun) dgRun.onclick = async () => {
    const out = $("#perm-diag-out");
    if (!out) return;
    const uid = (($("#perm-diag-uid") || {}).value || "").trim();
    const zone = (($("#perm-diag-zone") || {}).value || "").trim();
    const cat = (($("#perm-diag-cat") || {}).value || "").trim();
    out.innerHTML = '<p class="pa-tip">正在问图片服务…</p>';
    try {
      if (!SB.workerDiag) throw new Error("当前页面的脚本是旧版本，请强制刷新后再试");
      const d = await SB.workerDiag({ uid: uid, zone: zone, category: cat });
      const v = d.verdict || {};
      let head;
      if (v.ok) {
        head = '<p class="pa-ok">结论：<b>可以传图</b>' + (v.matchedIn ? '（命中专区 ' + escHtml(v.matchedIn) + '）' : '（' + escHtml(v.reason || "放行") + '）') + '</p>';
      } else {
        head = '<p class="pa-bad">结论：<b>不能传图</b> —— ' + escHtml(v.reason || "原因未知") + '</p>';
      }
      const list = (o) => Object.keys(o || {}).map(k => k + "(" + o[k] + ")").join("、");
      out.innerHTML = head +
        '<p class="pa-tip">角色：' + escHtml(String(d.role || "空")) +
        '｜后台白名单：' + escHtml((d.manageZones || []).join("、") || "未配置") +
        '｜站点设置承载：' + escHtml(list(d.dictZones) || "无") +
        '｜授权表：' + escHtml(list(d.tableZones) || "无") +
        '｜图片服务：' + escHtml(String(d.build || "旧版")) + '</p>';
    } catch (e) {
      out.innerHTML = '<p class="pa-bad">自检失败：' + escHtml((e && e.message) || "未知错误") + '</p>';
    }
  };

  if (repair && dictUsers.length) {
    repairResult = null;
    box.innerHTML += '<p id="perm-audit-live" class="pa-tip">修复中…</p>';
    try {
      repairResult = await SB.repairPermDict((r) => {
        const live = $("#perm-audit-live");
        if (live) live.textContent = "修复中… 已处理 " + (r.fixed.length + r.blocked.length + r.failed.length) + " / " + r.total;
      });
    } catch (e) {
      box.innerHTML += '<p class="pa-bad">修复过程出错：' + escHtml(e.message || "") + '</p>';
      return;
    }
    await runPermAudit(false);
    const effN = (repairResult.effective || repairResult.blocked || []).length;
    const badN = (repairResult.failed || []).length;
    sbToast(badN
      ? ("修复完成，但有 " + badN + " 组没有生效，原因见体检面板")
      : (repairResult.fixed.length || effN
        ? ("授权已全部生效：写回数据库 " + repairResult.fixed.length + " 组" + (effN ? "，" + effN + " 组由站点设置承载（可正常传图）" : ""))
        : "没有需要修复的授权"), !badN);
  }
}
let repairResult = null;

  /* 暴露给其它模块 / 事件绑定 */

// ========================================================================
// 数据看板：用户从哪来（地区分布）/ 有多少（用户增长）/ 在干什么（各专区访问）/ 干了多久（停留时长）
// ========================================================================
function fmtDur(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (n < 60) return n + " 秒";
  const m = Math.floor(n / 60);
  if (m < 60) return m + " 分 " + (n % 60) + " 秒";
  return Math.floor(m / 60) + " 小时 " + (m % 60) + " 分";
}

// 环比：与上一周期相比的百分比（上期为 0 时显示「新增」而不是无穷大）
function dashDelta(now, prev) {
  const a = Number(now) || 0, b = Number(prev) || 0;
  if (b === 0) return a > 0 ? { txt: "新增 " + a, cls: "up" } : { txt: "—", cls: "flat" };
  const pct = Math.round(((a - b) / b) * 1000) / 10;
  return { txt: (pct >= 0 ? "↑ " : "↓ ") + Math.abs(pct) + "%", cls: pct > 0 ? "up" : (pct < 0 ? "down" : "flat") };
}

function zoneLabelOf(k) {
  const z = PERM_ZONES.find(x => x.key === k);
  return z ? z.label : (k || "未知");
}

function dashCard(label, value, sub, delta) {
  return '<div class="dash-card">' +
    '<div class="dc-label">' + escHtml(label) + '</div>' +
    '<div class="dc-value">' + escHtml(String(value)) + '</div>' +
    '<div class="dc-sub">' + (delta ? '<span class="dc-delta ' + delta.cls + '">' + escHtml(delta.txt) + '</span> ' : '') + escHtml(sub || "") + '</div>' +
    '</div>';
}

function dashTable(heads, rows) {
  if (!rows || !rows.length) return '<div class="hint">暂无数据</div>';
  return '<table class="dash-table"><thead><tr>' +
    heads.map(h => "<th>" + escHtml(h) + "</th>").join("") +
    '</tr></thead><tbody>' +
    rows.map(r => "<tr>" + r.map(c => "<td>" + c + "</td>").join("") + "</tr>").join("") +
    '</tbody></table>';
}

// ========================================================================
// 批量维护用户：勾选多个用户后，批量打标签 / 改角色 / 加减专区
// 口径：写库走 SB.bulkPatchUsers（各用户原有配置做并集/差集，不覆盖）；界面就地更新，不重建整表（避免页面跳动）
// ========================================================================
let permPage = 1;                 // 权限表当前页
let permPageSize = 20;            // 每页条数
let permShownIds = [];            // 当前筛选结果的全部用户（「全选」以此为准）

let permBatchSel = new Set();

function batchIds() { return [...permBatchSel]; }

function updateBatchCount() {
  const n = $("#perm-batch-n");
  if (n) n.textContent = String(permBatchSel.size);
  const bar = $("#perm-batch-bar");
  if (bar) bar.classList.toggle("has-sel", permBatchSel.size > 0);
  const all = $("#perm-check-all");
  if (all) {
    const rows = document.querySelectorAll("#perm-table-body tr[data-uid]");
    let sel = 0;
    rows.forEach(tr => { if (permBatchSel.has(tr.dataset.uid)) sel++; });
    all.checked = rows.length > 0 && sel === rows.length;
    all.indeterminate = sel > 0 && sel < rows.length;
  }
}

function refreshBatchTagOptions() {
  const sel = $("#perm-batch-tag");
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = '<option value="">选择标签…</option><option value="' + NONE_TAG + '">清空标签（无标签）</option>' +
    permTagChoices(permUsers).map(t => '<option value="' + escAttr(t) + '">' + escHtml(t) + '</option>').join("");
  if (cur) sel.value = cur;
}

function refreshBatchZoneOptions() {
  const sel = $("#perm-batch-zone");
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = PERM_ZONES.map(z => '<option value="' + escAttr(z.key) + '">' + escHtml(z.label) + '</option>').join("");
  if (cur) sel.value = cur;
}

function batchZoneTexts(u) {
  const rawFront = Array.isArray(u.frontend_zones) ? u.frontend_zones : [];
  const front = rawFront.filter(z => z !== ZONE_NONE);
  const frontConfigured = rawFront.length > 0;
  const manage = Array.isArray(u.manage_zones) ? u.manage_zones : [];
  const fk = frontConfigured ? front : permGlobalZones;     // 未单独配置 = 跟随全局
  return [
    fk.length ? fk.map(zoneLabelOf).join("、") : (frontConfigured ? "无（已全部关闭）" : "无"),
    manage.length ? manage.map(zoneLabelOf).join("、") : "无（仅前台）",
  ];
}

// 只刷新该行的专区列（不重建整表）
function updateRowZoneCells(uid) {
  const u = permUsers.find(x => x.user_id === uid);
  const tr = document.querySelector('#perm-table-body tr[data-uid="' + uid + '"]');
  if (!u || !tr) return;
  const tds = tr.querySelectorAll(".perm-td-zones");
  const txt = batchZoneTexts(u);
  if (tds[0]) tds[0].textContent = txt[0];
  if (tds[1]) tds[1].textContent = txt[1];
}

function bindPermBatch() {
  const all = $("#perm-check-all");
  if (all && !all.__bound) {
    all.__bound = true;
    all.onchange = () => {
      document.querySelectorAll("#perm-table-body tr[data-uid]").forEach(tr => {
        const cb = tr.querySelector(".perm-ck");
        if (cb) cb.checked = all.checked;
        if (all.checked) permBatchSel.add(tr.dataset.uid); else permBatchSel.delete(tr.dataset.uid);
      });
      updateBatchCount();
    };
  }
  // 行勾选用事件委托：表格重绘后依然生效
  const body = $("#perm-table-body");
  if (body && !body.__ckBound) {
    body.__ckBound = true;
    body.addEventListener("change", (e) => {
      const cb = e.target && e.target.closest ? e.target.closest(".perm-ck") : null;
      if (!cb) return;
      const tr = cb.closest("tr");
      const uid = (tr && tr.dataset.uid) || cb.dataset.uid;
      if (!uid) return;
      if (cb.checked) permBatchSel.add(uid); else permBatchSel.delete(uid);
      updateBatchCount();
    });
  }
  const bt = $("#perm-batch-tag-apply");
  if (bt && !bt.__bound) { bt.__bound = true; bt.onclick = applyBatchTag; }
  const br = $("#perm-batch-role-apply");
  if (br && !br.__bound) { br.__bound = true; br.onclick = applyBatchRole; }
  const bz = $("#perm-batch-zone-apply");
  if (bz && !bz.__bound) { bz.__bound = true; bz.onclick = applyBatchZone; }
  const bc = $("#perm-batch-clear");
  if (bc && !bc.__bound) {
    bc.__bound = true;
    bc.onclick = () => {
      permBatchSel.clear();
      document.querySelectorAll("#perm-table-body .perm-ck").forEach(cb => { cb.checked = false; });
      updateBatchCount();
    };
  }
}

async function applyBatchTag() {
  const ids = batchIds();
  if (!ids.length) return sbToast("请先勾选要维护的用户", false);
  const sel = $("#perm-batch-tag");
  const v = sel ? sel.value : "";
  if (!v) return sbToast("请先选择要应用的标签", false);
  const tag = v === NONE_TAG ? "" : v;
  try {
    const r = await SB.bulkPatchUsers(ids, { tag: tag });
    // 就地更新：只改这几行的标签下拉与本地数据，不重建整表
    ids.forEach(uid => {
      const u = permUsers.find(x => x.user_id === uid);
      if (u) u.user_tag = tag;
      const tr = document.querySelector('#perm-table-body tr[data-uid="' + uid + '"]');
      const s2 = tr ? tr.querySelector(".perm-tag-select") : null;
      if (s2) s2.value = tag;
    });
    syncPermTagEditor();
    syncPermTagFilter();
    sbToast("已为 " + r.updated + " 个用户设置标签「" + (tag || "无") + "」" + (r.failed ? "（" + r.failed + " 个失败）" : ""), !r.failed);
  } catch (e) { sbToast("批量打标签失败：" + (e.message || ""), false); }
}

async function applyBatchRole() {
  const ids = batchIds();
  if (!ids.length) return sbToast("请先勾选要维护的用户", false);
  const sel = $("#perm-batch-role");
  const role = sel ? sel.value : "";
  if (!role) return sbToast("请先选择要应用的角色", false);
  try {
    const r = await SB.bulkPatchUsers(ids, { role: role });
    ids.forEach(uid => {
      const u = permUsers.find(x => x.user_id === uid);
      if (u) u.role = role;
      const tr = document.querySelector('#perm-table-body tr[data-uid="' + uid + '"]');
      const td = tr ? tr.querySelector(".perm-td-role") : null;
      if (td) td.textContent = permRoleLabel(role);
    });
    sbToast("已把 " + r.updated + " 个用户角色改为「" + permRoleLabel(role) + "」" + (r.failed ? "（" + r.failed + " 个失败）" : ""), !r.failed);
  } catch (e) { sbToast("批量改角色失败：" + (e.message || ""), false); }
}

async function applyBatchZone() {
  const ids = batchIds();
  if (!ids.length) return sbToast("请先勾选要维护的用户", false);
  const zsel = $("#perm-batch-zone"), asel = $("#perm-batch-zone-act");
  const zone = zsel ? zsel.value : "";
  const act = asel ? asel.value : "addFront";
  if (!zone) return sbToast("请先选择专区", false);
  const opts = {};
  if (act === "addFront") opts.addFront = [zone];
  else if (act === "remFront") { opts.remFront = [zone]; opts.seedFront = permGlobalZones.slice(); }  // 「跟随全局」的用户也能移出
  else if (act === "addManage") opts.addManage = [zone];
  else opts.remManage = [zone];
  const actTxt = { addFront: "加入前台可见", remFront: "移出前台可见", addManage: "加入后台管理", remManage: "移出后台管理" }[act] || act;
  try {
    const r = await SB.bulkPatchUsers(ids, opts);
    // 写库后以数据库为准刷新这几行（只更新受影响的行，不重建整表）
    try {
      const fresh = await SB.listAdminUsers();
      (fresh || []).forEach(f => {
        const u = permUsers.find(x => x.user_id === f.user_id);
        if (u) { u.frontend_zones = f.frontend_zones; u.manage_zones = f.manage_zones; }
      });
    } catch (e) { /* 读不到就保留原展示，下次进面板会以数据库为准 */ }
    ids.forEach(updateRowZoneCells);
    sbToast("已把 " + r.updated + " 个用户的「" + zoneLabelOf(zone) + "」" + actTxt + (r.failed ? "（" + r.failed + " 个失败）" : ""), !r.failed);
  } catch (e) { sbToast("批量改专区失败：" + (e.message || ""), false); }
}

  Object.assign(window, {
    permRoleLabel, permTagChoices, permTagOptionsHtml, loadPermPanel,
    bindPermBatch, applyBatchTag, applyBatchRole, applyBatchZone, updateBatchCount, loadDefaultPerms, renderDefaultZones, bindDefaultPerms, renderPermTable, syncPermTagEditor, syncPermTagFilter, loadPermForUser, openPermEditModal, closePermEditModal, renderPermEditCats, renderPermEditZones, updatePermEditCatCount, savePermEditModal, bindPermEditModal, openPermCreateModal, closePermCreateModal, savePermCreateModal, bindPermCreateUser, confirmDeletePermUser, renderPermZones, renderPermCats, updatePermCatCount, bindPermission, syncPermZones, renderZoneDefsBox, persistZoneDefs, renderPermPager, bindPermPager, bindPermAudit, runPermAudit
  });

})();
