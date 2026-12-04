/* 营销节点榜（20261129R）
   诉求：照「趋势上升榜」再开一个专区，把「周次」换成「营销节点」（黑五 / 双11 / 圣诞…），
        其余不变；但**数据必须与榜单分开**（不共用榜单表）。
   这份自检守的是：
     1) 数据独立：只读写 event_items / event_batches，绝不碰 rank_items / rank_batches；
     2) 前后台同构：榜单有的功能节点榜一一对应（导入 / 打标 / 往期补标 / 导出 / 前台显隐）；
     3) 命名不打架：后台同名函数不得覆盖趋势上升榜（历史踩过）；
     4) 节点名自定义 + 可带年份，日期只用于排序；
     5) 三档标签改成「节点激增 / 趋势爆款 / 潜力机会」；
     6) 版本戳全站一致。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

console.log("一、数据层完全独立（不共用榜单表）");
const EV = read("js/event-data.js");
ok(/from\("event_items"\)/.test(EV), "条目读写走 event_items");
ok(/from\("event_batches"\)/.test(EV), "台账读写走 event_batches");
ok(!/from\("rank_items"\)/.test(EV), "不得读写 rank_items（否则两榜数据会串）");
ok(!/from\("rank_batches"\)/.test(EV), "不得读写 rank_batches");
ok(/window\.SBX_EV/.test(EV), "以独立命名空间 SBX_EV 暴露，不与 SB 混用");
ok(/listEventItems/.test(EV) && /eventFacets/.test(EV), "对外提供取数与筛选项接口");

console.log("二、节点名与节点日期");
ok(/ev-node-name/.test(read("admin.html")), "后台有「营销节点名」输入框（自定义、可带年份）");
ok(/ev-node-date/.test(read("admin.html")), "后台有「节点日期」输入框（只用于排序）");
const AE = read("js/admin-event.js");
ok(/function evNodeName/.test(AE) && /replace\(\/\\s\+\/g, " "\)/.test(AE), "节点名做了空白归一（避免同一节点两种写法）");
ok(/node_date: nodeDate/.test(AE), "导入时把节点日期写进台账");
ok(/sortNodes/.test(EV) || /sortNodes/.test(read("js/event.js")), "前台节点按日期排序");

console.log("三、后台面板与趋势上升榜一一对应");
const AH = read("admin.html");
ok(/id="event-card"/.test(AH), "后台有独立面板 event-card");
["ev-node-name", "ev-cat", "ev-tag-mode", "ev-tag-import", "ev-tag-batch-refresh",
 "ev-export-btn", "ev-export-preview", "ev-past-inline", "ev-print-open", "ev-print-pool",
 "ev-batch-list"].forEach((id) => {
  ok(AH.indexOf('id="' + id + '"') >= 0, "后台缺元素：" + id);
});
ok(/data-target="event-card">营销节点榜/.test(AH), "后台侧栏有「营销节点榜」入口");

console.log("四、命名不打架（不覆盖趋势上升榜）");
const ADM = read("js/admin.js");
ok(/target === "event-card"[\s\S]{0,120}EventAdmin/.test(ADM), "进入节点榜面板走 EventAdmin.enter");
ok(!/Object\.assign\(window, \{\s*enterRankPanel/.test(AE), "节点榜脚本不得把 enterRankPanel 挂到 window 上");
ok(/window\.EventAdmin = \{/.test(AE), "节点榜函数统一挂在 window.EventAdmin");
ok(/enter: enterRankPanel/.test(AE) && /doImport: doRankImport/.test(AE), "EventAdmin 暴露 enter / doImport");

console.log("五、共用模块支持双专区（导出 / 打标 / 截图 / 往期补标）");
const RE = read("js/rankexport.js");
ok(/useDomain/.test(RE) && /"ev-"/.test(RE), "导出模块支持切到节点榜数据域");
ok(/api\(\)\.listRankItems/.test(RE), "导出取数按当前域走（节点榜读 event_items）");
ok(/bindDomain\("ev-"\)/.test(RE), "节点榜导出按钮单独绑定");
const RI = read("js/admin-rankimport.js");
ok(/var TP = "rank-"/.test(RI) && /function el\(name\)/.test(RI), "打标回填按前缀切面板");
ok(/useDomain/.test(RI), "打标回填可切到节点榜");
const PS = read("js/page-shot.js");
ok(/event: \{ label: "营销节点榜"/.test(PS), "整页截图登记节点榜");
const VX = read("js/view-export.js");
ok(/event: "营销节点榜"/.test(VX), "导出图片登记节点榜");
const PP = read("js/print-past.js");
ok(/event:  \{ key: "event",  ptype: "event"/.test(PP), "往期补标支持节点榜（按节点取图）");
ok(/listEventItems/.test(PP), "节点榜往期补标走 event_items");

console.log("六、前台页面与专区登记");
const EH = read("event.html");
ok(/<title>营销节点榜/.test(EH), "前台页面标题");
["js/event.js", "js/event-data.js", "js/supabase.js"].forEach((s) => {
  ok(EH.indexOf(s) >= 0, "前台页面缺脚本引用：" + s);
});
const CFG = read("js/config.js");
ok(/\{ key: "event",\s+label: "营销节点榜",\s+href: "event\.html" \}/.test(CFG), "专区清单登记 event");
ok(/\{ key: "event", label: "营销节点榜" \}/.test(read("js/admin-perm.js")), "权限管理可单独授权节点榜");
ok(/\{ key: "event", label: "营销节点榜", href: "event\.html" \}/.test(ADM), "后台专区清单登记 event");

console.log("七、三档标签文案");
const EJ = read("js/event.js");
ok(/节点激增/.test(EJ), "标签为「节点激增」");
ok(/趋势爆款/.test(EJ) && /潜力机会/.test(EJ), "另两档保持「趋势爆款 / 潜力机会」");
ok(!/周度激增/.test(EJ), "节点榜不出现「周度激增」字样");

console.log("八、版本戳一致");
ok(/var BUILD = "20261129X"/.test(EJ), "节点榜脚本版本号 20261129X");
["event.html", "admin.html", "rank.html"].forEach((f) => {
  ok(read(f).indexOf("?v=20261129X") >= 0, f + " 资源版本戳应为 20261129X");
});

console.log("\n营销节点榜自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
