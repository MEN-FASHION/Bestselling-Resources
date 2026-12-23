/* 标码 / 大码（20261223A）
   诉求：营销节点榜类目菜单上方加两个并行按钮「标码 / 大码」——
        历史与以后没标注的数据默认标码，标注成大码的只在大码里出现，切换按钮就换内容。
   这份自检守的是：
     1) 数据层两套分家（读、计数、清空、撤销、筛选项都带尺码条件，绝不互相删/混算）；
     2) 前台有切换按钮 + 切换后重新取数、缓存不串；
     3) 后台导入能选尺码、台账能看能改；
     4) 没有 size_type 列时降级安全（大码当空集，不会把标码数据当大码显示）。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

console.log("一、数据库补丁");
const SQL_PATH = "sql/patch_20261204A_size_type.sql";
ok(fs.existsSync(path.join(ROOT, SQL_PATH)), "有补列脚本 " + SQL_PATH);
const SQL = read(SQL_PATH);
ok(/add column if not exists size_type/.test(SQL), "补 size_type 列");
ok(/event_items/.test(SQL) && /event_batches/.test(SQL), "节点榜两张表都补");
ok(/default 'standard'/.test(SQL), "默认值 standard（历史数据自动算标码）");
ok(/reload schema/i.test(SQL), "刷新结构缓存");

console.log("二、数据层：读 / 计数 / 清理 / 撤销都按尺码分家");
const EV = read("js/event-data.js");
ok(/rankSizeColumn/.test(EV) && /rankBatchSizeColumn/.test(EV), "有尺码列探测（缺列不报错）");
ok(/size_type\.eq\.standard,size_type\.is\.null/.test(EV), "标码 = standard 或空（历史数据）");
ok(/f\.sizeType && _sizeOk/.test(EV), "条目查询带尺码条件");
ok(/async rankFacetsBySource\(src, periodType, sizeType\)/.test(EV), "筛选项按尺码分开取");
ok(/szWant && szOk/.test(EV), "尺码缺列时不做假过滤");
ok(/payload\.size_type = \(b\.sizeType === "plus"\) \? "plus" : "standard"/.test(EV), "批次写入记尺码");
ok(/sizeType: b\.size_type/.test(EV) || /sizeType: \(o && o\.sizeType\)/.test(EV), "清理槽位带尺码");
ok((EV.match(/const szWant = \(o && o\.sizeType\)/g) || []).length >= 3, "清空 / 取已有图 / 计数 / 撤销都带尺码");
ok(/setEventBatchSize/.test(EV), "提供「批次改尺码」接口");

console.log("三、前台：两个并行按钮 + 切换换内容");
const EJ = read("js/event.js");
const EH = read("event.html");
ok(/id="rk-size-seg"/.test(EH), "左侧有尺码切换容器");
ok(/data-size-type="standard"/.test(EH) && /data-size-type="plus"/.test(EH), "标码 / 大码 两个按钮");
ok(/var SIZETYPE = "standard"/.test(EJ), "默认标码");
ok(/var SIZEFACETS = \{ standard: null, plus: null \}/.test(EJ), "两套筛选项各存一份");
ok(/function switchSizeType/.test(EJ) && /function renderSizeSeg/.test(EJ), "有切换与渲染函数");
ok(/eventFacets\("event", "standard"\)/.test(EJ) && /eventFacets\("event", "plus"\)/.test(EJ), "启动时两套都取回");
ok(/sizeType: SIZETYPE/.test(EJ), "取数带当前尺码");
ok(/SIZETYPE, SEL_GROUP/.test(EJ), "缓存键含尺码（切页签不串图）");
ok(/SIZETYPE === "plus" \? "营销节点榜（大码）"/.test(EJ), "报告口径标明大码");
ok(/还没有大码数据/.test(EJ), "大码为空时给说明，不误以为图丢了");

console.log("四、后台：能导入到大码、能看能改");
const AH = read("admin.html");
const AE = read("js/admin-event.js");
ok(/name="ev-size"/.test(AH) && /value="plus"/.test(AH), "导入表单有尺码类型单选");
ok(/input\[name="ev-size"\]:checked/.test(AE), "导入读取尺码选择");
ok(/sizeType: sizeType/.test(AE), "批次与槽位带尺码");
ok(/size_type: sizeType/.test(AE), "条目写入带尺码");
ok(/setEventBatchSize/.test(AE), "台账提供「改为大码 / 标码」");
ok(/size_type\) === "plus" \? "plus" : "standard"\]\.join/.test(AE), "台账条数按尺码分别统计");
ok(/sizeType: g\.sizeType/.test(AE), "撤销只撤本次那一套");

console.log("五、样式");
const CSS = read("css/style.css");
ok(/\.size-seg button\.active/.test(CSS), "选中态高亮");
ok(/\.size-seg-note/.test(CSS), "说明文案样式");

/* 20261223A：大码类目独立 ----------------------------------------------------
   诉求：大码的类目选择单独一套 —— 默认是空的，后期按需要自己加，
         加进去的只出现在大码，跟标码区分开（标码那套一个字都不动）。 */
console.log("六、大码类目独立一套");
const SQL2_PATH = "sql/patch_20261204B_plus_cats.sql";
ok(fs.existsSync(path.join(ROOT, SQL2_PATH)), "有大码类目池补丁脚本 " + SQL2_PATH);
const SQL2 = read(SQL2_PATH);
ok(/create table if not exists public\.rank_size_cats/.test(SQL2), "新建 rank_size_cats 表");
ok(/uniq_rank_size_cats[\s\S]{0,120}\(size_type, name\)/.test(SQL2), "同一尺码下类目名唯一（不同尺码可同名）");
ok(/pg_policies[\s\S]{0,200}categories/.test(SQL2), "权限策略照抄类目字典（不重新发明）");
ok(/reload schema/i.test(SQL2), "刷新结构缓存");
ok(!/alter table if exists public\.categories/.test(SQL2), "不碰 categories 表（标码字典零改动）");

const SB = read("js/supabase.js");
ok(/async listSizeCats\(sizeType\)/.test(SB), "数据层可读尺码专属类目池");
ok(/async addSizeCat\(sizeType, name\)/.test(SB), "数据层可加尺码专属类目");
ok(/async removeSizeCat\(sizeType, name\)/.test(SB), "数据层可删尺码专属类目");
ok(/onConflict: "size_type,name"/.test(SB), "写入按 (尺码, 类目名) 幂等");
ok(/rank_size_cats[\s\S]{0,400}catch \(e\) \{\s*return \[\];/.test(SB), "缺表时按空列表降级（不报错、不串标码）");

ok(/function curSize\(\)/.test(AE), "后台能识别当前选的尺码");
ok(/evCatList = \(sz === "plus"\) \? plusCats : dict/.test(AE), "大码下拉只给大码池，标码下拉仍用字典");
ok(/大码暂无类目：可留空按表格类目列/.test(AE), "大码默认空的，给明确占位文案");
ok(/const merged = dict\.slice\(\)/.test(AE), "台账筛选/导出仍能列出两套类目（不会筛不到大码）");
ok(/RANK_CAT_KEY \+ "\." \+ curSize\(\)/.test(AE), "记忆的类目按尺码分别存（切换不串）");
ok(/document\.querySelectorAll\('input\[name="ev-size"\]'\)/.test(AE), "切换标码/大码会换一套类目");
ok(/SB\.addSizeCat\("plus", v\)/.test(AE), "大码「自定义添加」写大码池");
ok(/SB\.removeSizeCat\("plus", v\)/.test(AE), "大码「自定义添加」输同名可删（有删除入口）");
ok(/await SB\.addCategory\(v\)/.test(AE), "标码「自定义添加」仍走前台类目字典（原样）");
ok(/id="ev-cat-hint"/.test(AH), "类目下面有口径说明位（为什么大码只有几个）");
ok(/name="ev-size"/.test(AH) && AH.indexOf('name="ev-size"') < AH.indexOf('id="ev-cat"'), "尺码单选排在类目之前（先定尺码再看类目）");
ok(/大码的类目是单独一套/.test(EJ), "前台大码空数据提示里说明了类目怎么加");

/* 20261223A：事故回归 —— 没跑补丁时「大码」显示了标码内容 -------------------
   现象：一条大码数据都没传，点开大码却看到和标码一模一样的类目 + 400 张图。
   根因：尺码列不存在时，各处的尺码条件被"退化成不过滤"——
         大码页因此把标码的数据整份读了出来；
         更危险的是覆盖清空 / 撤销也按未过滤条件执行，会把标码数据一起删掉。
   口径（本版锁定）：尺码列不存在时，大码一律当空集 / 拒绝写入；标码不受影响。 */
console.log("七、缺尺码列时大码必须是空集（不能显示标码内容）");
ok(/async sizeColumnReady\(\)/.test(EV), "数据层提供尺码列就绪探测");
ok(/async _sizeBlocked\(sizeType, kind\)/.test(EV), "有统一的「大码不可用」判定");
ok(/_sizeBlocked\(_sizeType, "item"\)\) return \[\]/.test(EV), "条目读取：大码缺列 → 直接返回空集");
ok(/szWant === "plus" && !szOk\) return out/.test(EV), "筛选项（批次）：大码缺列 → 空集");
ok(/async rankItemFacets\(src, periodType, sizeType\)/.test(EV), "条目筛选项兜底也支持尺码参数");
ok(/szWant === "plus" && !szOk\) return \{ periods: \[\], categories: \[\], sites: \[\] \}/.test(EV), "条目筛选项兜底：大码缺列 → 空集");
ok(/szWant === "plus" && !szOk\) return \[\]/.test(EV), "按类目查节点：大码缺列 → 空集");
ok((EV.match(/_sizeBlocked\(/g) || []).length >= 6, "缺列拦截覆盖 6 处以上（读/计数/清空/查重/撤销/写批次）");
ok(/_sizeBlocked\(szWant, "item"\)[\s\S]{0,200}无法区分标码\/大码/.test(EV), "清空旧数据遇大码缺列 → 报错拒绝（绝不误删标码）");
ok(/if \(await this\._sizeBlocked\(\(b && b\.sizeType\) \|\| "", "batch"\)\)/.test(EV), "建批次：大码缺列 → 拒绝写入（不会静默存成标码）");
ok(/if \(szWant && szOk\) bq = this\._sizeCond\(bq, szWant\)/.test(EV), "清空时台账也只删同一尺码");

ok(/var SIZECOLS = \{ items: true, batches: true \}/.test(EJ), "前台记着尺码列是否就绪");
ok(/SIZECOLS = await SBX_EV\.sizeColumnReady\(\)/.test(EJ), "启动时探一次");
ok(/SIZECOLS\.batches === false\)\s*\n?\s*\? \{ sites: \[\], periods: \[\], categories: \[\], periodDates: \{\} \}/.test(EJ), "缺列时大码筛选项直接置空（不请求）");
ok(/rankItemFacets\("event", "event", SIZETYPE\)/.test(EJ), "前台筛选项兜底按当前尺码取（这是「被标码补满」的另一处根因）");
ok(/SIZECOLS\.items === false\)/.test(EJ) && /数据库还没执行尺码补丁/.test(EJ), "缺补丁时提示「执行补丁」，不是「图丢了」");
ok(EJ.indexOf("SIZECOLS.plus") === -1, "没有残留的旧写法");

/* 20261223A：往期补标（后台「印花补标 · 往期」）也要能按标码 / 大码筛 ----------
   诉求：节点榜的往期补标里增加「标码 / 大码」筛选 —— 两套数据、两套类目都不能混着列。 */
console.log("八、往期补标的尺码筛选");
const PP = read("js/print-past.js");
ok(/class="pp-size"/.test(PP), "往期补标卡片有尺码下拉");
ok(/<option value="standard" selected>标码<\/option>/.test(PP), "默认标码");
ok(/<option value="plus">大码<\/option>/.test(PP), "可选大码");
ok(/<option value="">标码 \+ 大码<\/option>/.test(PP), "可看两套合并");
/* 20261223A：趋势上升榜、上新节奏也分标码/大码了 → 尺码下拉三个专区都给 */
ok(/var sizeSel =/.test(PP) && /class="pp-size"/.test(PP) && /rankFacetsBySource\(z\.key, z\.ptype, st\.size/.test(PP), "三个专区的往期补标都有尺码下拉（含趋势榜 / 节奏）");
ok(/size: "standard", busy: false/.test(PP), "状态里记着尺码，默认标码");
ok(/ST\[key\]\.size = String\(szEl\.value \|\| "standard"\)/.test(PP), "切换尺码写回状态");
ok(/ST\[key\]\.cat = "";[\s\S]{0,80}ST\[key\]\.period = "";[\s\S]{0,80}loadFacets\(key, el\)/.test(PP), "换尺码清空旧类目/节点并重拉清单（不拿标码类目查大码）");
ok(/eventFacets\(z\.ptype, st\.size \|\| "standard"\)/.test(PP), "类目/节点清单按尺码取");
ok(/sizeType: st\.size \|\| undefined/.test(PP), "取图时按尺码过滤");
ok(/sizeColumnReady\(\)/.test(PP) && /数据库还没执行尺码补丁/.test(PP), "大码缺列时提示执行补丁，不哄人说没图");
ok(/大码下这个组合没有图/.test(PP), "大码读不到图时给出针对性说明（标码的图不算进大码）");

/* 20261223A：趋势上升榜 + 上新节奏 也补「标码 / 大码」 ------------------------
   诉求：这两个专区前台要有和营销节点一样的标码/大码切换展示，后台导入能选尺码归属。 */
console.log("九、趋势上升榜 / 上新节奏 的标码大码");
const RH = read("rhythm.html");
const RK = read("rank.html");
const RJ = read("js/rank.js");
const RHY = read("js/rhythm.js");
const AR = read("js/admin-rank.js");
const ARH = read("js/admin-rhythm.js");

ok(/id="rk-size-seg"/.test(RK), "趋势上升榜前台有尺码切换容器");
ok(/data-size-type="standard"/.test(RK) && /data-size-type="plus"/.test(RK), "趋势榜前台标码 / 大码 两个按钮");
ok(/id="rk-size-seg"/.test(RH), "上新节奏前台有尺码切换容器");
ok(/data-size-type="standard"/.test(RH) && /data-size-type="plus"/.test(RH), "节奏前台标码 / 大码 两个按钮");
ok(/var SIZETYPE = "standard"/.test(RJ) && /var SIZETYPE = "standard"/.test(RHY), "两个前台默认标码");
ok(/function bindSizeSeg\(\)/.test(RJ) && /function bindSizeSeg\(\)/.test(RHY), "两个前台有切换绑定");
ok(/get\("stype"\)/.test(RJ) && /get\("stype"\)/.test(RHY), "切换用 ?stype= 重进本页（状态干净）");
ok(/rankFacetsBySource\("rank", "week", _szK\)/.test(RJ), "趋势榜筛选项按尺码各取一份");
ok(/rankFacetsBySource\("rhythm", PTYPE, _szK\)/.test(RHY), "节奏筛选项按尺码各取一份");
ok(/rankItemFacets\("rank", "week", SIZETYPE\)/.test(RJ), "趋势榜筛选项兜底带尺码");
ok((RJ.match(/sizeType: SIZETYPE/g) || []).length >= 3, "趋势榜所有取数点都带尺码");
ok((RHY.match(/sizeType: SIZETYPE/g) || []).length >= 3, "节奏所有取数点都带尺码");
ok(/cats\.join\("\|"\), SIZETYPE\]\.join/.test(RJ), "趋势榜缓存键含尺码");
ok(/cats\.join\("\|"\), SIZETYPE\]\.join/.test(RHY), "节奏缓存键含尺码");
ok(/sizeColumnReady\(\)/.test(RJ) && /数据库还没执行尺码补丁/.test(RJ), "趋势榜缺补丁时提示执行补丁");
ok(/sizeColumnReady\(\)/.test(RHY) && /数据库还没执行尺码补丁/.test(RHY), "节奏缺补丁时提示执行补丁");
ok(/还没有大码数据/.test(RJ) && /还没有大码数据/.test(RHY), "大码为空时给说明");

ok(/name="rank-size"/.test(AH) && /name="rm-size"/.test(AH), "后台两个面板都有尺码单选");
ok(/function curRankSize\(\)/.test(AR) && /input\[name="rank-size"\]:checked/.test(AR), "趋势榜后台读取尺码选择");
ok(/function curRmSize\(\)/.test(ARH) && /input\[name="rm-size"\]:checked/.test(ARH), "节奏后台读取尺码选择");
ok(/const sizeType = curRankSize\(\)/.test(AR) && /const sizeType = curRmSize\(\)/.test(ARH), "导入时取当前尺码");
ok(/size_type: sizeType/.test(AR) && /size_type: sizeType/.test(ARH), "条目写入带尺码");
ok(/setRankBatchSize/.test(AR) && /setRankBatchSize/.test(ARH), "两边台账都能一键改尺码");
ok(/batchSize\(b\)\]\.join/.test(ARH), "节奏台账条数按尺码分别统计");
ok(/SB\.listSizeCats\("plus"\)/.test(ARH), "节奏大码类目用大码类目池（与标码分家）");
ok(/SB\.addSizeCat\("plus", v\)/.test(ARH) && /SB\.removeSizeCat\("plus", v\)/.test(ARH), "节奏大码类目可加可删");
ok(/rmCatMemo/.test(ARH) && /sb\.rhythm\.pickCat\./.test(ARH) && /RANK_CAT_KEY \+ "\." \+ curRankSize\(\)/.test(AR), "类目记忆按尺码分别存");
ok(/rank-size/.test(AH) && AH.indexOf('name="rank-size"') < AH.indexOf('id="rank-cat"'), "趋势榜尺码单选排在类目前");
ok(/rm-size/.test(AH) && AH.indexOf('name="rm-size"') < AH.indexOf('id="rm-cat"'), "节奏尺码单选排在类目前");

console.log("\n标码/大码自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
