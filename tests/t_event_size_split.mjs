/* 标码 / 大码（20261204A）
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

console.log("\n标码/大码自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
