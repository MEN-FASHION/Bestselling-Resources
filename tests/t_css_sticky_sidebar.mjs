/* 20261223C · 后台左侧菜单栏吸顶（滚动时不动）
 *
 * 事故背景：.admin-side 在文件前部写了 position: sticky; top: 70px，
 * 但后面一条 `.sidebar, .admin-side { ... position: relative; ... }` 把它覆盖回 relative，
 * 结果后台菜单跟着内容一起滚走。
 * 这里直接按源码顺序算「最终生效的 position」，避免再次被后置规则冲掉。
 */
import fs from "fs";
import path from "path";

const ROOT = path.resolve(import.meta.dirname, "..");
const css = fs.readFileSync(path.join(ROOT, "css/style.css"), "utf8");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

/* 去掉注释 */
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

/* 收集顶层规则（跳过 @media 等嵌套块内部的声明） */
function topLevelRules(src) {
  const rules = [];
  let i = 0, buf = "", depth = 0, selStart = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "{") {
      if (depth === 0) {
        const sel = src.slice(selStart, i).trim();
        // 找到配对右括号
        let d = 0, j = i;
        for (; j < src.length; j++) {
          if (src[j] === "{") d++;
          else if (src[j] === "}") { d--; if (d === 0) break; }
        }
        const body = src.slice(i + 1, j);
        rules.push({ sel, body, atRule: sel.startsWith("@") });
        i = j + 1;
        selStart = i;
        continue;
      }
    }
    i++;
  }
  return rules;
}

const rules = topLevelRules(stripped);

/* 某个选择器列表里是否含目标类（精确匹配 .admin-side 这个类名） */
const hasClass = (sel, cls) =>
  sel.split(",").map((s) => s.trim()).some((s) => new RegExp("\\." + cls + "(?![\\w-])").test(s));

function effectiveDecl(cls, prop) {
  let val = null, from = null;
  for (const r of rules) {
    if (r.atRule) continue;
    if (!hasClass(r.sel, cls)) continue;
    const re = new RegExp("(?:^|;)\\s*" + prop + "\\s*:\\s*([^;]+)", "g");
    let m;
    while ((m = re.exec(r.body))) { val = m[1].trim(); from = r.sel; }
  }
  return { val, from };
}

/* ---------- 一、后台菜单栏最终必须是 sticky ---------- */
const pos = effectiveDecl("admin-side", "position");
ok(pos.val === "sticky", `后台菜单栏 .admin-side 最终 position 应为 sticky，实际：${pos.val}（来自 ${pos.from}）`);

const top = effectiveDecl("admin-side", "top");
ok(top.val && top.val !== "auto", `后台菜单栏 .admin-side 需要 top 偏移来吸顶，实际：${top.val}`);

/* ---------- 二、手机端（<=640px）仍是 static 横排，不强行吸顶 ---------- */
const mobile = rules.filter((r) => r.sel.startsWith("@media") && /max-width:\s*640px/.test(r.sel));
const mobileHasStatic = mobile.some((r) => /\.admin-side[^{]*\{[^}]*position:\s*static/.test(r.sel + "{" + r.body + "}"));
ok(mobileHasStatic, "手机端 640px 断点应保持 .admin-side 为 static（横排菜单）");

/* ---------- 三、后台顶栏吸顶不受影响 ---------- */
const headPos = effectiveDecl("admin-head", "position");
ok(headPos.val === "sticky", `后台顶栏 .admin-head 最终 position 应为 sticky，实际：${headPos.val}`);

/* ---------- 四、通用侧栏 .sidebar 也不再被冲成 relative ---------- */
const sidePos = effectiveDecl("sidebar", "position");
ok(sidePos.val === "sticky" || sidePos.val === "relative",
  `.sidebar 的 position 取值异常：${sidePos.val}`);
ok(!/position\s*:\s*relative[\s\S]{0,80}border-top:\s*2px solid var\(--gold\)/.test(stripped),
  "不应存在把 .sidebar/.admin-side 一起设成 position: relative 的合并规则");

console.log(`\n${fail === 0 ? "PASS" : "FAIL"} — sticky sidebar: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
