/* 20261223D · 导出权限「选项级」配置
   -------------------------------------------------------------
   需求：超管给管理员开某个专区的导出后，还能逐项决定他能用哪些导出选项
        （单页网页 / 高清海报 / 导出形态 / 多周导出 / 带对比分析），
        没勾的选项前台直接不显示（不是禁用）。
   这里锁住：① 数据层读写独立字典 export_opts，老数据（没配过）= 全部可用
             ② 前台按选项过滤，两个导出入口都有拦截
             ③ 后台弹窗按专区逐项勾选，全不勾存哨兵而不是空数组
             ④ 前后台选项 key 必须是同一套
*/
import fs from "node:fs";
import vm from "node:vm";

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log("  ✓ " + n); }
  else { fail++; console.log("  ✗ " + n, extra === undefined ? "" : "→ " + JSON.stringify(extra)); }
};
const R = (p) => fs.readFileSync(p, "utf8");
const SB = R("js/supabase.js");
const VE = R("js/view-export.js");
const PERM = R("js/admin-perm.js");

function cutFn(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) return "";
  let d = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") d++;
    else if (src[k] === "}") { d--; if (!d) return src.slice(i, k + 1); }
  }
  return "";
}

console.log("一、选项清单前后台一致");
const adm = [...(PERM.match(/const EXPORT_OPTIONS = \[([\s\S]*?)\];/) || ["", ""])[1]
  .matchAll(/key:\s*"([^"]+)"/g)].map(m => m[1]);
const vx = [...(VE.match(/var EXPORT_OPTS = \[([^\]]*)\]/) || ["", ""])[1]
  .matchAll(/"([^"]+)"/g)].map(m => m[1]);
ok("后台定义了 5 个导出选项", adm.length === 5, adm);
ok("前台同一套 key", JSON.stringify(adm) === JSON.stringify(vx), { adm, vx });

console.log("二、数据层：独立的选项权限字典");
ok("读字典用 frontend_dims.export_opts", /d\.export_opts && typeof d\.export_opts === "object"/.test(SB));
ok("有 myExportOpts（前台读自己）", /async myExportOpts\(\)/.test(SB));
ok("超管返回 all:true（不受限制）", /if \(data && String\(data\.role \|\| ""\) === "super_admin"\) return \{ all: true, zones: \{\} \};/.test(SB));
ok("有 getUserExportOpts / setUserExportOpts（超管读写）", /async getUserExportOpts\(userId\)/.test(SB) && /async setUserExportOpts\(userId, opts\)/.test(SB));
ok("写入时保留别人的键（只改当前用户）", /if \(Object\.keys\(clean\)\.length\) m\[userId\] = clean;\s*\n\s*else delete m\[userId\];/.test(SB));

console.log("三、前台：按选项过滤，未配置 = 全部可用");
const optOn = cutFn(VE, "function optOn(k) {");
const mk = new Function("state", "return (" + optOn + ")");
ok("没配过（null）→ 全部可用", mk({ optsAllowed: null })("html") === true && mk({ optsAllowed: null })("rep") === true);
ok("配了列表 → 只放行列表里的项", mk({ optsAllowed: ["html", "poster"] })("html") === true && mk({ optsAllowed: ["html", "poster"] })("rep") === false);
ok("哨兵 __none__ → 一个都不放行", mk({ optsAllowed: ["__none__"] })("html") === false && mk({ optsAllowed: ["__none__"] })("split") === false);
ok("loadOpts 只取本专区那一条", /var z = \(r\.zones \|\| \{\}\)\[state\.zone\];/.test(VE));
ok("没单独配过的专区 → null（不限制）", /if \(!Array\.isArray\(z\)\) return null;/.test(VE));
ok("导出坞按选项隐藏控件", /state\.htmlBtn\.style\.display = onHtml \? "" : "none";/.test(VE)
  && /state\.posterBtn\.style\.display = onPoster \? "" : "none";/.test(VE)
  && /state\.modeWrap\.style\.display = optOn\("pack"\) \? "" : "none";/.test(VE)
  && /state\.repWrap\.style\.display = \(optOn\("rep"\) && !state\.textless\) \? "" : "none";/.test(VE));
ok("多周导出显示条件带 split 权限", /var show = names\.length >= 2 && optOn\("split"\);/.test(VE));
ok("runHtml 有拦截", /if \(!optOn\("html"\)\) \{ toast\(/.test(VE));
ok("runPoster 有拦截", /if \(!optOn\("poster"\)\) \{ toast\(/.test(VE));
ok("boot 先取权限再取选项", /loadOpts\(\)\.then\(function \(list\) \{\s*\n\s*state\.optsAllowed = list;/.test(VE));
ok("复查路径也带选项", /return loadOpts\(\)\.then\(function \(list\) \{\s*\n\s*state\.allowed = true;/.test(VE));

const PS = R("js/page-shot.js");
ok("整页高清图（page-shot）也按 poster 选项拦截", /z\.indexOf\("poster"\) >= 0/.test(PS) && /SB\.myExportOpts\(\)/.test(PS));

console.log("四、后台：按专区逐项勾选");
ok("渲染出每个专区下的选项勾选框", /sub\.className = "perm-export-opts"/.test(PERM) && /c2\.className = "perm-export-opt-cb"/.test(PERM));
ok("没配过时选项默认全选", /c2\.checked = cur \? cur\.indexOf\(o\.key\) >= 0 : true;/.test(PERM));
ok("专区不勾时选项区收起", /sub\.style\.display = cb\.checked \? "" : "none";/.test(PERM));
ok("加载时读 getUserExportOpts", /SB\.getUserExportOpts\(u\.user_id\)/.test(PERM) && /renderPermEditExport\(exportZones, "#perm-edit-export-zones", exportOpts\)/.test(PERM));
ok("保存时按专区收集选项", /exportOpts\[zcb\.value\] = arr\.length \? arr : \[EXPORT_OPT_NONE\];/.test(PERM));
ok("全不勾存哨兵 __none__（不存空数组）", /const EXPORT_OPT_NONE = "__none__";/.test(PERM));
ok("保存调用 setUserExportOpts", /SB\.setUserExportOpts\(uid, exportOpts\)/.test(PERM));
ok("保存时只读专区勾选框（不会把选项框也算成专区）", /\.perm-export-zone-cb:checked"\)/.test(PERM));

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
