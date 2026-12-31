#!/usr/bin/env node
/* ============================================================
   耐良 · 人生大账词库数据闸门（CI 必跑）
   每加一批账目都过一遍，防止：重名 / 重 id / 字段残缺 / 金额倒挂 /
   单字关键词 / 关键词完全相同互相抢占 / 阶段写错 / 离群金额。
   用法：node tests/life-audit.mjs
   ============================================================ */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const shared = {};
const ctx = { window: { NLData: shared }, NLData: shared };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/data/life-data.js'), 'utf8'), ctx);
const RAW = shared.LIFE_RAW;

const STAGES = new Set(['born', 'school', 'work', 'family', 'kids', 'mid', 'old', 'end']);
const bad = [];
const warn = [];
const seenId = new Map(), seenName = new Map(), seenKw = new Map();
const stageN = {};

if (!Array.isArray(RAW) || !RAW.length) bad.push('LIFE_RAW 读不出来或为空');

RAW.forEach((r, i) => {
  const at = `第 ${i + 1} 行`;
  if (!Array.isArray(r) || r.length !== 10){ bad.push(`${at}：应为 10 个字段，实际 ${Array.isArray(r) ? r.length : typeof r}`); return; }
  const [id, name, stage, lo, hi, p, kw, note, add, sp] = r;
  const tag = `${at}（${id || '?'}）`;

  if (typeof id !== 'string' || !/^[a-z0-9_]{2,40}$/.test(id)) bad.push(`${tag}：id 只能是 2~40 位小写字母/数字/下划线`);
  else if (seenId.has(id)) bad.push(`${tag}：id 与第 ${seenId.get(id)} 行重复`);
  else seenId.set(id, i + 1);

  if (typeof name !== 'string' || name.trim().length < 2) bad.push(`${tag}：名目缺失或过短`);
  else if (name.length > 22) warn.push(`${tag}：名目「${name}」偏长（${name.length} 字），卡片上会换行`);
  else if (seenName.has(name)) bad.push(`${tag}：名目「${name}」与第 ${seenName.get(name)} 行重名`);
  else seenName.set(name, i + 1);

  if (!STAGES.has(stage)) bad.push(`${tag}：阶段 "${stage}" 不在 8 个阶段里`);
  else stageN[stage] = (stageN[stage] || 0) + 1;

  if (typeof lo !== 'number' || typeof hi !== 'number' || !(lo > 0) || !(hi >= lo)) bad.push(`${tag}：金额倒挂（${lo} / ${hi}）`);
  if (hi > 500) bad.push(`${tag}：单笔上限 ${hi} 万过于离谱（> 500 万）`);
  if (hi < 0.02) warn.push(`${tag}：单笔上限只有 ${hi} 万，金额低到像占位`);
  if (typeof p !== 'number' || p < 1 || p > 99) bad.push(`${tag}：把握 ${p}% 超出 1~99`);
  if (typeof add !== 'number' || add < 0 || add > 50) bad.push(`${tag}：命中加分 ${add} 不合理`);
  if (sp !== 0 && sp !== 1) bad.push(`${tag}：特殊情况标记应为 0/1，实际 ${sp}`);

  if (typeof kw !== 'string' || !kw.trim()) bad.push(`${tag}：命中词为空`);
  else {
    const toks = kw.trim().split(/\s+/);
    if (toks.length > 14) warn.push(`${tag}：命中词 ${toks.length} 个偏多，容易误命中`);
    if (new Set(toks).size !== toks.length) bad.push(`${tag}：命中词有重复`);
    toks.forEach(t => {
      if (t.length <= 1) bad.push(`${tag}：单字命中词「${t}」会满屏误中`);
      if (t.length > 8) bad.push(`${tag}：命中词「${t}」太长（> 8 字），用户很难整词打出来`);
    });
    const sig = [...new Set(toks)].sort().join(' ');
    if (seenKw.has(sig)) bad.push(`${tag}：命中词与第 ${seenKw.get(sig)} 行完全相同，会互相抢占`);
    else seenKw.set(sig, i + 1);
  }

  if (typeof note !== 'string' || note.trim().length < 4) bad.push(`${tag}：本地说明缺失`);
  else if (note.length > 40) warn.push(`${tag}：本地说明 ${note.length} 字偏长`);
});

if (bad.length){
  console.error(`✗ 人生大账词库数据闸门未通过：${bad.length} 个错误`);
  bad.forEach(x => console.error('  - ' + x));
  process.exit(1);
}
console.log(`✓ 人生大账词库数据闸门通过：${RAW.length} 个账目 · 阶段分布 ${Object.values(stageN).join('/')} · 特殊情况 ${RAW.filter(r => r[9]).length} 笔` + (warn.length ? `（${warn.length} 条提醒）` : ''));
warn.slice(0, 20).forEach(x => console.log('  · ' + x));
