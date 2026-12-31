#!/usr/bin/env node
/* ============================================================
   耐良 · 构建脚本
   把 src/ 下的 CSS / JS / HTML 拼成可直接部署到 GitHub Pages 的静态文件：

     index.html        主程序（CSS + JS 内联并压缩，带 CSP 哈希）
     dict.js           6 万条分词词典（约 1MB，空闲时预取、首次推演前就绪）
     life.js           人生大账词库（1,667 个账目 ≈ 230KB，同样空闲时预取、首次推演前就绪）
     deep-kernels.js   深度内核（84 个算法引擎，只在「内核体检」时按需加载）
     sw.js             Service Worker（缓存版本号 = 本次构建内容哈希）
     manifest.webmanifest / icon-*.png / apple-touch-icon.png（从 src/static 复制）

   用法：
     node build.mjs              构建并写入根目录产物
     node build.mjs --check      只校验根目录产物是否与 src/ 同步（CI 用）
     node build.mjs --no-minify  跳过压缩，便于排查线上问题

   压缩使用 esbuild（devDependency）：
   - 装了 node_modules 就压缩；没装也能构建（给出提示，产物未压缩）。
   - 内联脚本的 CSP 哈希基于「压缩后的最终脚本」计算。
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'src');
const ARGS = new Set(process.argv.slice(2));
const CHECK = ARGS.has('--check');
const NO_MINIFY = ARGS.has('--no-minify');

const read = (p) => fs.readFileSync(p, 'utf8').trimEnd();
const must = (p) => { if (!fs.existsSync(p)) throw new Error('缺少源文件：' + p); return read(p); };
const jsFiles = (dir) => fs.readdirSync(path.join(SRC, 'js', dir)).filter((f) => f.endsWith('.js')).sort();

/* ---------- 0. 压缩器（可选） ---------- */
let esbuild = null;
if (!NO_MINIFY) {
  try { esbuild = await import('esbuild'); } catch { /* 未安装依赖时优雅降级 */ }
}
const minifyJs = (code) => esbuild
  ? esbuild.transformSync(code, { loader: 'js', minify: true, legalComments: 'none', charset: 'utf8' }).code.trim()
  : code;
const minifyCss = (code) => esbuild
  ? esbuild.transformSync(code, { loader: 'css', minify: true, legalComments: 'none', charset: 'utf8' }).code.trim()
  : code;

/* ---------- 1. CSS：按文件名序号拼接 ---------- */
const cssDir = path.join(SRC, 'css');
const cssFiles = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css')).sort();
const cssNames = new Set(cssFiles);
if (cssNames.size !== cssFiles.length) throw new Error('CSS 文件名出现重复');
cssFiles.forEach((f, i) => {
  const num = f.slice(0, 2);
  if (!/^\d{2}$/.test(num)) throw new Error('CSS 文件必须以两位序号开头：' + f);
  if (i > 0 && num === cssFiles[i - 1].slice(0, 2)) throw new Error('CSS 序号重复：' + cssFiles[i - 1] + ' / ' + f);
});
const cssSrc = cssFiles.map((f) => `/* ===== ${f} ===== */\n${must(path.join(cssDir, f))}`).join('\n\n');
const css = minifyCss(cssSrc);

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
  'app/json.js',
  'app/say.js',
  'app/ai-full.js',
  'app/journal.js',
  'app/deep.js',
  'app/ticket.js',
  'app/viz.js',
  '@ui',                     // 交互层：src/js/app/ui/ 下按序号拼接（共用同一个闭包）
  'app/app-shell.js',
  'app/audit.js',
  'extra/fx-v21.js',
  'app/pwa.js'
];

/* 交互层拆成多个源文件，但共享同一个闭包：构建时套一层 IIFE 再按序号拼接。
   这样各文件仍可读、可单独改，运行时语义与单文件时代完全一致。 */
const uiDir = path.join(SRC, 'js', 'app', 'ui');
const uiParts = fs.readdirSync(uiDir).filter((f) => f.endsWith('.js')).sort();
if (uiParts.length === 0) throw new Error('src/js/app/ui 为空');
uiParts.forEach((f, i) => {
  const num = f.slice(0, 2);
  if (!/^\d{2}$/.test(num)) throw new Error('UI 模块必须以两位序号开头：' + f);
  if (i > 0 && num === uiParts[i - 1].slice(0, 2)) throw new Error('UI 模块序号重复：' + uiParts[i - 1] + ' / ' + f);
});
const uiSrc = '(function(){\n  \'use strict\';\n\n' +
  uiParts.map((f) => must(path.join(uiDir, f))).join('\n\n') +
  '\n})();';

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
  if (f !== '@ui' && !onDisk.includes(f)) throw new Error('构建顺序里的模块不存在：' + f);
}
const jsRaw = jsOrder
  .map((f) => (f === '@ui' ? uiSrc : must(path.join(SRC, 'js', f))))
  .join('\n\n');

/* ---------- 3. 深度内核：单独成包，按需加载 ---------- */
const deepFiles = jsFiles('deep');
if (deepFiles.length === 0) throw new Error('src/js/deep 为空');
const deepSrc = [
  '/* 耐良 · 深度内核（' + deepFiles.length + ' 个算法引擎）',
  '   只在「内核体检」时按需加载，不参与首屏推演；',
  '   主流程（本地推演）用的是内联的 core-* 基础内核。 */',
  ...deepFiles.map((f) => `\n/* ----- ${f} ----- */\n` + must(path.join(SRC, 'js', 'deep', f)))
].join('\n');
const deep = minifyJs(deepSrc) + '\n';

/* ---------- 4. 版本号：内容哈希（内容不变 → 版本不变 → 缓存继续命中） ---------- */
const headSrc = must(path.join(SRC, 'head.html'));
const bodySrc = must(path.join(SRC, 'body.html'));
const dictSrc = must(path.join(SRC, 'js', 'data', 'dict.js')) + '\n';
const lifeSrc = must(path.join(SRC, 'data', 'life-data.js')) + '\n';
const life = minifyJs(lifeSrc) + '\n';
const build = crypto.createHash('sha256')
  .update(cssSrc).update('\0').update(jsRaw).update('\0').update(deepSrc).update('\0').update(bodySrc).update('\0').update(dictSrc).update('\0').update(lifeSrc)
  .digest('hex').slice(0, 10);

let js = jsRaw.replaceAll('__BUILD__', build);
if (js.includes('__BUILD__')) throw new Error('主程序 JS 里仍有未替换的 __BUILD__');
js = minifyJs(js);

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
  '<style>' + css + '</style>\n' +
  '</head>\n' +
  bodySrc + '\n' +
  '<script>' + scriptInner + '</script>\n' +
  '</body>\n' +
  '</html>\n';

/* sw.js 的缓存版本 = build */
const sw = must(path.join(SRC, 'sw.js')).replaceAll('__BUILD__', build);
if (sw.includes('__BUILD__')) throw new Error('sw.js 里仍有未替换的 __BUILD__');

/* ---------- 6. 输出 / 校验 ---------- */
const outputs = new Map([
  ['index.html', html],
  ['deep-kernels.js', deep],
  ['dict.js', dictSrc],
  ['life.js', life],
  ['sw.js', sw]
]);
for (const f of fs.readdirSync(path.join(SRC, 'static'))) {
  outputs.set(f, fs.readFileSync(path.join(SRC, 'static', f)));
}

if (CHECK) {
  const stale = [];
  for (const [name, content] of outputs) {
    const target = path.join(ROOT, name);
    const cur = fs.existsSync(target) ? fs.readFileSync(target) : null;
    const want = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    if (!cur || !cur.equals(want)) stale.push(name);
  }
  if (stale.length) {
    console.error('✗ 根目录产物与 src/ 不同步：' + stale.join('、'));
    console.error('  请运行 `npm run build` 后提交产物。');
    process.exit(1);
  }
  console.log('✓ 根目录产物与 src/ 同步（构建版本 ' + build + '）');
  process.exit(0);
}

const write = (name, content) => {
  fs.writeFileSync(path.join(ROOT, name), content);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  console.log(`  ${name.padEnd(22)} ${(buf.length / 1024).toFixed(1).padStart(8)} KB  (gzip ${(gz / 1024).toFixed(1)} KB)`);
};

console.log('构建版本：' + build + (esbuild ? ' · 已压缩' : ' · 未压缩（未安装 esbuild，可运行 npm ci）'));
for (const [name, content] of outputs) write(name, content);

console.log(`完成：${cssFiles.length} 段 CSS · ${jsOrder.length - 1}+${uiParts.length} 个主程序模块 · ${deepFiles.length} 个深度引擎`);
