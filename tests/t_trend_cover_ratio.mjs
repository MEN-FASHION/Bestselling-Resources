/* 趋势专区 · 封面比例（20261129V）
   事故：.trend-card-cover 吃全局 --img-ratio（3/4 竖版）+ object-fit: cover，
   横版报告封面被上下裁掉；切「小/中/大」只是把裁切框等比缩小，越切越看不见。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

const CSS = read("css/style.css");
/* 只看文件最后那段覆盖规则（前面的旧规则保留是为了对照，不影响结果） */
const tail = CSS.slice(CSS.indexOf("/* ============ 20261129V"));
/* 注释里会引用旧写法（为了讲清事故），断言只看真实规则 */
const RULES = tail.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\n\s+/g, " ");

console.log("一、封面不再被锁成竖版");
ok(/--trend-cover-ratio:\s*auto;/.test(CSS), ":root 定义 --trend-cover-ratio: auto");
ok(/\.trend-card\.tc-grid \{ --img-ratio: var\(--trend-cover-ratio\); \}/.test(RULES),
   "卡片作用域内把 --img-ratio 指向趋势专用比例（全站仍只有一个比例来源）");
ok(/max-height:\s*300px/.test(tail), "有最大高度上限（不会撑成一张满屏大图）");
ok(/min-height:\s*96px/.test(tail), "有最小高度（窄图不会塌成一条线）");

console.log("二、图片完整显示，不裁不拉伸");
ok(/position:\s*static/.test(tail), "img 脱离旧版 position:absolute 的铺满定位");
ok(/object-fit:\s*contain/.test(tail), "object-fit: contain（完整显示，不裁切）");
ok(/height:\s*auto/.test(tail), "height: auto（按原图比例，不硬拉）");
ok(!/object-fit:\s*cover/.test(RULES), "本段不再出现 cover 裁切");

console.log("三、PDF 占位仍是横版块");
ok(/--trend-cover-ratio-pdf:\s*16 \/ 10;/.test(CSS) && /:not\(\.img\) \{\s*--img-ratio: var\(--trend-cover-ratio-pdf\)/.test(RULES),
   "无封面时用横版 16:10 占位（走变量），不是竖条");

console.log("四、图幅档位同步缩放（小档不顶爆卡片）");
ok(/data-img-size="s"[^\n]*trend-card-cover[^\n]*max-height:\s*120px/.test(tail), "小档封面限高 120px");
ok(/data-img-size="s"[^\n]*trend-card-title[^\n]*font-size:\s*11\.5px/.test(tail), "小档标题缩到 11.5px");
ok(/data-img-size="s"\] \.trend-card-desc \{ display:\s*none/.test(tail), "小档隐藏简介（否则挤到按钮看不见）");
ok(/data-img-size="s"\] \.trend-card\.tc-grid \.trend-open \{[^}]*width:\s*calc\(100% - 16px\)/.test(RULES), "小档预览按钮跟着收边距");
ok(/data-img-size="m"[^\n]*max-height:\s*220px/.test(tail), "中档封面限高 220px");

console.log("五、后台小封面同理");
ok(/\.trend-cov \{ background-size:\s*contain/.test(tail), "后台 96px 小封面改为 contain，横版不被裁两边");

console.log("\n趋势封面比例自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
