/* 前台导出权限 · 勾选清单与「真的实现了导出」的专区必须一一对应（20261129Z）
   起因：营销节点榜（event）前台早就能导出 —— view-export.js 的 LABELS、TEXT_KEEP_ZONES
   里都有 event，event.html 也调了 VX.boot("event")；page-shot.js（导出高清图）的 ZONES
   里同样有 event。唯独后台「编辑用户 → 前台导出权限」那张勾选清单（PERM_EXPORT_ZONES）
   漏了它 —— 超管在后台根本看不到这一项，于是前台永远不给按钮。

   这个用例守两件事：
     1. 清单里的每一项，前台必须真的有入口（不然就是「勾了不生效」）；
     2. 前台有入口的专区，清单里必须有（不然就是「前台能用、后台配不了」← 本次的 bug）。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ✗ " + m); } };

const PERM = read("js/admin-perm.js");
const VE = read("js/view-export.js");
const PS = read("js/page-shot.js");

/* 1. 取出 PERM_EXPORT_ZONES 的 key / label */
const block = PERM.match(/const PERM_EXPORT_ZONES = \[([\s\S]*?)\];/);
ok(!!block, "能定位到 PERM_EXPORT_ZONES 清单");
const zones = [...block[1].matchAll(/\{\s*key:\s*"([^"]+)"\s*,\s*label:\s*"([^"]+)"/g)]
  .map(m => ({ key: m[1], label: m[2] }));
const keys = zones.map(z => z.key);
console.log("  清单：" + zones.map(z => z.key + "(" + z.label + ")").join(" · "));

console.log("一、营销节点榜必须出现在勾选清单里（本次 bug）");
ok(keys.includes("event"), "PERM_EXPORT_ZONES 含 event");
ok((zones.find(z => z.key === "event") || {}).label === "营销节点榜", "event 的文案是「营销节点榜」");
ok(keys.indexOf("event") === keys.indexOf("rank") + 1, "位置紧跟趋势上升榜（与前台菜单顺序一致）");

console.log("二、清单不重复、key 非空");
ok(new Set(keys).size === keys.length, "key 无重复");
ok(keys.every(k => k && /^[a-z_]+$/.test(k)), "key 均为小写标识");
ok(zones.every(z => z.label && z.label.trim()), "每项都有中文文案");

console.log("三、清单里的每一项，前台真的有入口");
/* 前台入口有两条链路：
   A. page-shot.js 的 ZONES（导出高清图 · 整页）
   B. view-export.js 的 LABELS + 某个 html 里的 VX.boot(key)（导出网页/海报） */
const psZones = [...PS.match(/var ZONES = \{([\s\S]*?)\n  \};/)[1].matchAll(/^\s*([a-z_]+):\s*\{/gm)]
  .map(m => m[1]);
const veLabels = [...VE.match(/var LABELS = \{([\s\S]*?)\};/)[1].matchAll(/([a-z_]+):\s*"([^"]+)"/g)]
  .map(m => m[1]);
const bootKeys = [];
for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith(".html"))) {
  const h = read(f);
  for (const m of h.matchAll(/VX\s*&&\s*window\.VX\.boot\("([a-z_]+)"\)/g)) bootKeys.push(m[1]);
  for (const m of h.matchAll(/PageShot\.mount\("([a-z_]+)"\)/g)) bootKeys.push(m[1]);
}
const veZones = veLabels.filter(k => bootKeys.includes(k));
ok(veZones.length >= 8, "view-export 至少接入 8 个专区（实际 " + veZones.length + "）");
ok(psZones.length >= 8, "page-shot 至少挂载 8 个专区（实际 " + psZones.length + "）");

const live = new Set([...psZones, ...veZones]);
const dead = keys.filter(k => !live.has(k));
ok(dead.length === 0, "清单里没有「前台无入口」的项（失效：" + (dead.join(",") || "无") + "）");

console.log("四、前台有入口的专区，清单里不能漏（本次反向检查）");
const missing = [...live].filter(k => !keys.includes(k));
ok(missing.length === 0, "前台能导出的专区都在清单里（漏配：" + (missing.join(",") || "无") + "）");

console.log("五、清单顺序与前台菜单一致（rank → event → rhythm）");
ok(keys.indexOf("rank") === 0, "第一项是趋势上升榜");
ok(keys.indexOf("rhythm") === keys.indexOf("event") + 1, "上新节奏紧接营销节点榜");

console.log("六、保存链路：勾选值原样写入，不做白名单裁剪");
ok(/document\.querySelectorAll\("#perm-edit-export-zones \.perm-export-zone-cb:checked"\)/.test(PERM),
   "保存时读的是勾选框里的值");
ok(/setUserExportZones\(uid, exportZones\)/.test(PERM), "统一写入 site_settings.frontend_dims.export_zones");
ok(/cb\.value = z\.key/.test(PERM), "勾选框的值就是专区 key（与前台 state.zone 同一套写法）");

console.log("七、前台判定用的是同一个 key");
ok(/return list\.indexOf\(state\.zone\) >= 0;/.test(VE), "view-export 按 state.zone 判定");
ok(/return list\.indexOf\(ST\.key\) >= 0;/.test(PS), "page-shot 按 ST.key 判定");
ok(/state\.zone = key;/.test(VE), "boot(zoneKey) 把页面传入的 key 存进 state.zone");

console.log("八、上线自证：区块标题旁必须能看见脚本版本（20261129Z 新增）");
const ADMIN_HTML = read("admin.html");
ok(/id="perm-export-ver"/.test(ADMIN_HTML), "标题旁留了版本徽标位置 #perm-export-ver");
ok(/const PERM_BUILD = "20\d{6}[A-Z]"/.test(PERM), "admin-perm.js 自带 PERM_BUILD");
ok(/PERM_SRC_VER/.test(PERM) && /document\.currentScript/.test(PERM),
   "能读出自己被引用的 ?v=（用来发现「js 换了、html 没换」）");
ok(/共 " \+ PERM_EXPORT_ZONES\.length \+ " 项/.test(PERM), "徽标里带条目数，可直接数出有没有少项");
ok(/admin\.html 未更新/.test(PERM), "版本对不上时给出明确提示");

console.log("九、缓存策略：js / css 不再「一年不变」");
const VC = JSON.parse(read("vercel.json"));
const hdr = (p) => {
  const h = (VC.headers || []).find(x => x.source === p);
  return h ? (h.headers.find(y => y.key === "Cache-Control") || {}).value || "" : "";
};
ok(!/immutable/.test(hdr("/js/(.*)")), "/js 不再 immutable（替换文件后能立刻生效）");
ok(/must-revalidate/.test(hdr("/js/(.*)")), "/js 每次回车校验新鲜度");
ok(!/immutable/.test(hdr("/css/(.*)")), "/css 不再 immutable");
ok(/immutable/.test(hdr("/vendor/(.*)")), "/vendor 保持 immutable（第三方库不常变）");
ok(/no-cache/.test(hdr("/(.*)")), "html 仍然不缓存");

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail ? 1 : 0);
