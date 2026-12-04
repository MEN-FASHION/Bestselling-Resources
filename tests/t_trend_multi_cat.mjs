/* 趋势专区 · 上传/编辑支持「多选类目」（20261129Z）
   规则：库里仍是 trends.category 一列，多类目用英文逗号连接；
   读出来按 [,，、] 拆开（兼容历史单值与手改写法）；前台命中任一可见类目即展示。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

const ADM = read("js/admin-trend.js");
const FRONT = read("js/trends.js");
const HTML = read("admin.html");

console.log("一、后台：类目从「单值」改成「数组」");
ok(/let trendCategories = \[\];/.test(ADM), "上传表单状态为数组 trendCategories");
ok(/let trendEditCategories = \[\];/.test(ADM), "编辑弹窗状态为数组 trendEditCategories");
ok(!/let trendCategory = ""/.test(ADM) && !/let trendEditCategory = ""/.test(ADM), "不再有单值状态残留");
ok(/function splitTrendCats\(/.test(ADM) && /function joinTrendCats\(/.test(ADM), "有拆分/拼接工具函数");
ok(/\[,，、\]/.test(ADM), "拆分兼容中文逗号与顿号（手改库也不炸）");

console.log("二、后台：点选是「加入」，不是「替换」");
ok(/if \(trendCategories\.indexOf\(v\) < 0\) trendCategories = trendCategories\.concat\(\[v\]\);/.test(ADM),
   "上传表单点选追加而不是覆盖");
ok(/if \(trendEditCategories\.indexOf\(v\) < 0\) trendEditCategories = trendEditCategories\.concat\(\[v\]\);/.test(ADM),
   "编辑弹窗同样追加");
ok(/c && trendCategories\.indexOf\(c\) < 0/.test(ADM), "搜索下拉已排除已选类目，不会重复添加");
ok(/renderCatResults\(\);/.test(ADM) && !/catResults\.classList\.add\("hidden"\);[\s\S]{0,80}多选/.test(ADM),
   "选完继续铺剩余类目（可连续点多选）");

console.log("三、后台：写库与校验");
ok(/category: joinTrendCats\(trendCategories\)/.test(ADM), "上传写库用 joinTrendCats");
ok(/\{ title, tag, category: joinTrendCats\(trendEditCategories\)/.test(ADM), "编辑保存用 joinTrendCats");
ok(/if \(!trendCategories\.length\) return sbToast\("未填写项：「选择类目」"/.test(ADM), "上传校验按数组判空");
ok(/if \(!trendEditCategories\.length\) return sbToast\("未填写项：「选择类目」"/.test(ADM), "编辑校验按数组判空");
ok(/trendCategories = \[\];/.test(ADM), "上传成功后清空已选");

console.log("四、后台：回填与列表展示");
ok(/trendEditCategories = splitTrendCats\(t\.category\)/.test(ADM), "编辑弹窗按逗号回填成多个 chip");
ok(/const _cats = splitTrendCats\(t\.category\)/.test(ADM), "后台列表按多类目展示");

console.log("五、前台：筛选 / 菜单 / 卡片");
ok(/function trendCats\(t\)/.test(FRONT), "前台有 trendCats 拆分函数");
ok(/\[\.\.\.new Set\(\[\]\.concat\.apply\(\[\], trends\.map\(trendCats\)\)\)\]/.test(FRONT),
   "左侧类目菜单取所有记录的类目并集");
ok(/cats\.some\(c => catCatVisible\("trend", c\)\)/.test(FRONT), "类目显隐：命中任一可见即展示");
ok(/cats\.indexOf\(curCat\) < 0/.test(FRONT), "选中某类目时按「包含」过滤，而不是等值比较");
ok(/trendCats\(t\)\.map\(c => '<span class="trend-tag trend-cat">'/.test(FRONT),
   "卡片上每个类目各自一个标签");

console.log("六、界面文案与版本戳");
ok(HTML.split("选择类目（可多选 · 复用视觉专区类目）").length - 1 === 2, "新建与编辑两处标签都写明「可多选」");
const BUILD = (FRONT.match(/var BUILD = "([^"]+)"/) || read("js/rhythm.js").match(/var BUILD = "([^"]+)"/) || [])[1];
ok(!!BUILD, "BUILD 常量存在（" + BUILD + "）");
ok(read("trends.html").indexOf("?v=" + BUILD) >= 0,
   "趋势页资源版本戳与 BUILD 一致（" + BUILD + "）");

console.log("\n趋势专区多类目自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
