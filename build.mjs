#!/usr/bin/env node
/* ============================================================
   耐良 · 构建脚本
   把 src/ 下的 CSS / JS / HTML 拼成可直接部署到 GitHub Pages 的静态文件：

     index.html        主程序（CSS + JS 内联，带 CSP 哈希）
     dict.js           6 万条分词词典（约 1MB，空闲时预取、首次推演前就绪）
     deep-kernels.js   深度内核（84 个算法引擎，只在「内核体检」时按需加载）
     sw.js             Service Worker（缓存版本号 = 本次构建内容哈希）
     manifest.webmanifest / icon-*.png / apple-touch-icon.png（从 src/static 复制）

   用法：node build.mjs
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'src');

const read = (p) => fs.readFileSync(p, 'utf8').trimEnd();
const must = (p) => { if (!fs.existsSync(p)) throw new Error('缺少源文件：' + p); return read(p); };
const jsFiles = (dir) => fs.readdirSync(path.join(SRC, 'js', dir)).filter((f) => f.endsWith('.js')).sort();

/* ---------- 1. CSS：按文件名顺序拼接 ---------- */
const cssFiles = fs.readdirSync(path.join(SRC, 'css')).filter((f) => f.endsWith('.css')).sort();
const css = cssFiles.map((f) => `/* ===== ${f} ===== */\n${must(path.join(SRC, 'css', f))}`).join('\n\n');

/* ---------- 2. 主程序 JS：顺序即依赖顺序（除了这里列出的，别的一律报错） ---------- */
const jsOrder = [
  'preamble.js',
  'data/knowledge.js',
  ...jsFiles('core').map((f) => 'core/' + f),
  'app/nl-core.js',
  'app/md.js',
  'app/ledger.js',
  'app/api.js',
  'app/lens.js',
  'app/ai-full.js',
  'app/journal.js',
  'app/deep.js',
  'app/ticket.js',
  'app/viz.js',
  'app/ui.js',
  'app/app-shell.js',
  'app/audit.js',
  'extra/fx-v21.js',
  'app/pwa.js'
];
const listed = new Set(jsOrder);
const onDisk = [
  ...fs.readdirSync(path.join(SRC, 'js')).filter((f) => f.endsWith('.js')).sort(),
  ...jsFiles('data').filter((f) => f !== 'dict.js').map((f) => 'data/' + f),
  ...jsFiles('core').map((f) => 'core/' + f),
  ...jsFiles('app').map((f) => 'app/' + f),
  ...jsFiles('extra').map((f) => 'extra/' + f)
];
for (const f of onDisk) {
  if (!listed.has(f)) throw new Error('JS 模块没有排进构建顺序：' + f);
}
for (const f of jsOrder) {
  if (!onDisk.includes(f)) throw new Error('构建顺序里的模块不存在：' + f);
}
const jsRaw = jsOrder.map((f) => must(path.join(SRC, 'js', f))).join('\n\n');

/* ---------- 3. 深度内核：单独成包，按需加载 ---------- */
const deepFiles = jsFiles('deep');
if (deepFiles.length === 0) throw new Error('src/js/deep 为空');
const deep = [
  '/* 耐良 · 深度内核（' + deepFiles.length + ' 个算法引擎）',
  '   只在「内核体检」时按需加载，不参与首屏推演；',
  '   主流程（本地推演）用的是内联的 core-* 基础内核。 */',
  ...deepFiles.map((f) => `\n/* ----- ${f} ----- */\n` + must(path.join(SRC, 'js', 'deep', f)))
].join('\n');

/* ---------- 4. 版本号：内容哈希（内容不变 → 版本不变 → 缓存继续命中） ---------- */
const headSrc = must(path.join(SRC, 'head.html'));
const bodySrc = must(path.join(SRC, 'body.html'));
const dictSrc = must(path.join(SRC, 'js', 'data', 'dict.js'));
const build = crypto.createHash('sha256')
  .update(css).update('\0').update(jsRaw).update('\0').update(deep).update('\0').update(bodySrc).update('\0').update(dictSrc)
  .digest('hex').slice(0, 10);

const js = jsRaw.replaceAll('__BUILD__', build);
if (js.includes('__BUILD__')) throw new Error('主程序 JS 里仍有未替换的 __BUILD__');

/* ---------- 5. index.html ---------- */
const scriptInner = '\n' + js + '\n';
const scriptHash = crypto.createHash('sha256').update(scriptInner, 'utf8').digest('base64');

/* CSP：
   - script-src 用本次内联脚本的 sha256 哈希 + 'self'（deep-kernels.js 同源）
   - style-src 需要 'unsafe-inline'：页面大量使用 style 属性与内联样式块
   - connect-src 放开 https:/http:：AI 接口地址由用户自己填（可能是任意兼容服务）
   - 跨域只影响 fetch，不影响数据外泄到未授权脚本 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'sha256-${scriptHash}'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https: http:",
  "manifest-src 'self'",
  "worker-src 'self'",
  "media-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'"
].join('; ');

if (!headSrc.includes('__CSP__')) throw new Error('head.html 缺少 __CSP__ 占位');
const head = headSrc.replace('__CSP__', csp);

/* 注意：<script> 与 </script> 之间必须恰好是 scriptInner（哈希就是按它算的），
   不能用 join('\n') 再塞换行，否则 CSP 哈希对不上、整段脚本被浏览器拦掉。 */
const html =
  head + '\n' +
  '<style>\n' + css + '\n</style>\n' +
  '</head>\n' +
  bodySrc + '\n' +
  '<script>' + scriptInner + '</script>\n' +
  '</body>\n' +
  '</html>\n';

/* ---------- 6. 输出 ---------- */
const write = (name, content) => {
  fs.writeFileSync(path.join(ROOT, name), content);
  const gz = zlib.gzipSync(Buffer.from(content), { level: 9 }).length;
  console.log(`  ${name.padEnd(22)} ${(Buffer.byteLength(content) / 1024).toFixed(1).padStart(8)} KB  (gzip ${(gz / 1024).toFixed(1)} KB)`);
};

console.log('构建版本：' + build);
write('index.html', html);
write('deep-kernels.js', deep + '\n');
write('dict.js', dictSrc + '\n');

/* sw.js 的缓存版本 = build */
const sw = must(path.join(SRC, 'sw.js')).replaceAll('__BUILD__', build);
if (sw.includes('__BUILD__')) throw new Error('sw.js 里仍有未替换的 __BUILD__');
write('sw.js', sw);

/* 静态资源：manifest / 图标 → 根目录 */
for (const f of fs.readdirSync(path.join(SRC, 'static'))) {
  fs.copyFileSync(path.join(SRC, 'static', f), path.join(ROOT, f));
  console.log('  复制 ' + f);
}

console.log(`完成：${cssFiles.length} 段 CSS · ${jsOrder.length} 个主程序模块 · ${deepFiles.length} 个深度引擎`);
