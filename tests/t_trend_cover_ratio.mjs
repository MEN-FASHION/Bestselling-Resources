/* 趋势专区 · 封面固定 4:3 + 卡片等高（20261129Y）
   事故 1：封面套全局 --img-ratio（3:4 竖版）+ cover，横版报告被上下裁掉。
   事故 2：改成「跟原图比例」后，竖版封面把卡片顶得很高、横版很矮 —— 一行高高低低。
   现在：封面固定 4:3（contain 完整显示），卡片内容区各段固定高度、撑满行高、按钮贴底。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

const CSS = read("css/style.css");
/* 取「趋势封面」这一整段：从它上面的分段注释开始，到文件末尾
   （这段必须是样式表最后一块，才能压住前面所有旧规则） */
const KEY = ".trend-card.tc-grid { --img-ratio: var(--trend-cover-ratio); }";
const kAt = CSS.indexOf(KEY);
const tail = CSS.slice(kAt < 0 ? 0 : CSS.lastIndexOf("/*", kAt), CSS.length);
const RULES = tail.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\n\s+/g, " ");
const root = CSS.slice(CSS.indexOf(":root"), CSS.indexOf("}", CSS.indexOf(":root")));

console.log("一、比例固定 4:3");
ok(/--trend-cover-ratio:\s*4 \/ 3;/.test(root), ":root 定义 --trend-cover-ratio: 4 / 3");
ok(!/--trend-cover-ratio:\s*auto/.test(CSS), "不再有 auto（跟着原图走 → 卡片高矮不一）");
ok(!/--trend-cover-ratio-pdf/.test(CSS), "PDF 占位与图片共用同一个 4:3，不需要第二套比例");
ok(/\.trend-card\.tc-grid \{ --img-ratio: var\(--trend-cover-ratio\); \}/.test(RULES),
   "卡片作用域内把 --img-ratio 指向 4:3（全站仍只有 --img-ratio 一个比例来源）");

console.log("二、缩放不改比例");
ok(/min-height: 0; max-height: none;/.test(RULES), "封面不再有 min/max-height（一给就会破坏比例）");
ok(/object-fit: contain/.test(RULES), "object-fit: contain（完整显示，不裁不拉伸）");
ok(/width: 100%; height: 100%/.test(RULES), "图片铺满 4:3 框后再 contain，四周留白");

console.log("三、卡片等高");
ok(/\.trend-grid \{ align-items: stretch; \}/.test(RULES), "网格按行拉伸");
ok(/\.trend-card\.tc-grid \{ height: 100%; \}/.test(RULES), "卡片撑满行高");
ok(/\.trend-card-tc-grid|\.trend-card\.tc-grid \.trend-card-body \{[^}]*display: flex; flex-direction: column/.test(RULES),
   "内容区纵向 flex");
ok(/\.trend-card\.tc-grid \.trend-card-title \{ height: 42px; min-height: 42px; }/.test(RULES),
   "标题固定 2 行高（有无长标题都齐平）");
ok(/\.trend-card\.tc-grid \.trend-card-desc { height: 36px; }/.test(RULES),
   "简介固定 2 行高（没有简介的卡片也留同样空间）");
ok(/\.trend-card\.tc-grid \.trend-card-open|\.trend-card\.tc-grid \.trend-open \{ margin-top: auto; \}/.test(RULES),
   "预览按钮贴底（margin-top:auto）");
ok(/\.trend-card\.tc-grid \.trend-card-meta \{[^}]*min-height: 22px/.test(RULES), "标签行固定高度");

console.log("四、小档不破坏齐平");
ok(/data-img-size="s"[^}]*trend-card-title \{[^}]*height: 30px; min-height: 30px/.test(RULES),
   "小档标题仍固定 2 行高");
ok(/data-img-size="s"[^}]*trend-open \{\s*margin: auto 7px 7px/.test(RULES), "小档按钮依旧贴底（保留 margin-top:auto）");
ok(/data-img-size="s"[^}]*trend-card-desc \{ display: none/.test(RULES), "小档隐藏简介（空间不够）");

console.log("五、后台小封面");
ok(/\.trend-cov \{\s*--img-ratio: var\(--trend-cover-ratio\);/.test(RULES), "后台列表封面同样 4:3");
ok(/background-size: contain/.test(RULES), "横版封面完整显示，不被裁两边");

console.log("\n趋势封面比例自检：通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
