// 변경 추적: 파일을 바꾸기 전에 백업하고, 바뀐 줄 수(+/-)와 변경 내용(diff)을 기록합니다.
// 채팅의 "파일 N개를 편집했습니다" 카드와 [실행 취소]·[변경 사항 보기] 버튼이 이 기록을 씁니다.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';

const TEXT = /\.(txt|md|js|mjs|cjs|ts|tsx|jsx|py|ps1|psm1|cmd|bat|cs|json|csv|html?|css|xml|ya?ml|ini|log|java|c|cpp|h|hpp|sql|sh|rs|go|kt|swift|php|rb|lua|toml|env|gitignore)$/i;
let runId,dir,manifestPath;
let serial=0; // 백업 파일 이름 앞의 번호(기록에서 뺀 파일이 있어도 겹치지 않게)
const originals = new Map(); // 경로 → {existed, text, backup}
const entries = new Map();
export function reset(){runId=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);dir=fileURLToPath(new URL('./복구기록/실행취소/'+runId+'/',import.meta.url));manifestPath=path.join(dir,'기록.json');serial=0;originals.clear();entries.clear();}
reset();
export const manifest=()=>entries.size?manifestPath:null;
export const folder=()=>dir;
export const touched=()=>[...entries.values()].filter(entry=>entry.status!=='deleted').map(entry=>entry.path); // 이번 작업에서 만들거나 바꾼 파일
async function hashFile(file){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}

const readText = async f => { try { const b = await fs.readFile(f); if (b.includes(0)) return null; return b.toString('utf8'); } catch { return null; } };

// 바꾸기 전에 한 번만 호출(같은 파일을 여러 번 고쳐도 처음 상태를 기준으로 비교)
export async function before(full) {
  const key = path.resolve(full).toLowerCase();
  if (originals.has(key)) return;
  const st = await fs.stat(full).catch(() => null);
  let backup = null, text = null;
  if (st?.isFile()) {
    await fs.mkdir(dir, {recursive: true});
    backup = path.join(dir, (serial++) + '-' + path.basename(full));
    await fs.copyFile(full, backup);
    if (TEXT.test(full) && st.size < 2_000_000) text = await readText(full);
  }
  originals.set(key, {existed: !!st?.isFile(), text, backup, full: path.resolve(full)});
}

function lineDiff(a, b) {
  const A = a === null ? [] : a.replace(/\r\n/g, '\n').split('\n'), B = b === null ? [] : b.replace(/\r\n/g, '\n').split('\n');
  if (a !== null && a.endsWith('\n')) A.pop(); if (b !== null && b.endsWith('\n')) B.pop();
  let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const a2 = A.slice(s, A.length - e), b2 = B.slice(s, B.length - e);
  let ops = [];
  if (a2.length * b2.length <= 4_000_000) {
    const n = a2.length, m = b2.length, L = Array.from({length: n + 1}, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a2[i] === b2[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) { if (a2[i] === b2[j]) { ops.push([' ', a2[i]]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) ops.push(['-', a2[i++]]); else ops.push(['+', b2[j++]]); }
    while (i < n) ops.push(['-', a2[i++]]); while (j < m) ops.push(['+', b2[j++]]);
  } else ops = [...a2.map(x => ['-', x]), ...b2.map(x => ['+', x])];
  const added = ops.filter(o => o[0] === '+').length, removed = ops.filter(o => o[0] === '-').length;
  // 앞뒤 3줄만 남긴 보기용 diff (최대 400줄)
  const full = [...A.slice(Math.max(0, s - 3), s).map(x => [' ', x]), ...ops, ...A.slice(A.length - e, Math.min(A.length, A.length - e + 3)).map(x => [' ', x])];
  const keep = full.map((o, k) => o[0] !== ' ' || full.slice(Math.max(0, k - 3), k + 4).some(p => p[0] !== ' '));
  const out = []; let gap = false;
  full.forEach((o, k) => { if (keep[k]) { out.push(o[0] + ' ' + o[1]); gap = false; } else if (!gap) { out.push('@ …'); gap = true; } });
  return {added, removed, diff: out.slice(0, 400).join('\n') + (out.length > 400 ? '\n@ … (' + (out.length - 400) + '줄 더)' : '')};
}

// 지금 상태를 원래 상태와 비교해 기록 한 칸을 만듭니다.
async function measure(full, detail = true) {
  const key = path.resolve(full).toLowerCase(), o = originals.get(key) || {existed: false, text: null, backup: null, full: path.resolve(full)};
  const st = await fs.stat(full).catch(() => null);
  const status = !st ? 'deleted' : o.existed ? 'modified' : 'created';
  let added = null, removed = null, diff = '';
  if (detail && TEXT.test(full)) {
    const now = st && st.size<2_000_000 ? await readText(full) : null;
    if ((o.text !== null || !o.existed) && (now !== null || !st)) ({added, removed, diff} = lineDiff(o.existed ? o.text : null, now));
  }
  const afterSha256=st?.isFile()?await hashFile(full):null;
  const backupSha256=o.backup?(o.backupSha256??=await hashFile(o.backup)):null;
  const entry = {path: o.full, status, added, removed, backup: o.backup, diff,afterSha256,backupSha256};
  entries.set(key, entry);
  return entry;
}
async function saveManifest() {
  await fs.mkdir(dir, {recursive: true});
  const temp=manifestPath+'.'+randomUUID();
  await fs.writeFile(temp, JSON.stringify({version:2,runId,created: new Date().toISOString(), files: [...entries.values()]}, null, 1), 'utf8');
  await fs.rename(temp,manifestPath);
}
// 바꾼 뒤 호출 → 채팅 카드용 표시 문자열을 돌려줌
export async function after(full) {
  const {path: file, added, removed, status} = await measure(full);
  await saveManifest();
  return '\n저장 위치: ' + file + ' [[FILE:' + file + '|' + (added ?? '') + '|' + (removed ?? '') + '|' + status + ']] [[UNDO:' + manifestPath + ']]';
}
// 지워진 파일을 사본으로 되살리고 기록에서 뺍니다(결국 바뀐 것이 없으므로).
export async function bringBack(paths) {
  const back = [];
  for (const file of paths) {
    const key = path.resolve(file).toLowerCase(), o = originals.get(key);
    if (!o?.backup || await fs.stat(o.full).catch(() => null)) continue;
    await fs.mkdir(path.dirname(o.full), {recursive: true});
    await fs.copyFile(o.backup, o.full);
    entries.delete(key); back.push(o.full);
  }
  if (back.length) await saveManifest();
  return back;
}
// 폴더 옮기기. 다른 드라이브이거나 백신이 잡고 있어 이름만 바꿀 수 없으면 복사한 뒤 지웁니다.
export async function moveFolder(from, to) {
  await fs.mkdir(path.dirname(to), {recursive: true});
  try { await fs.rename(from, to); }
  catch (error) {
    if (error?.code === 'ENOENT') throw error;
    await fs.cp(from, to, {recursive: true, preserveTimestamps: true, verbatimSymlinks: true});
    await fs.rm(from, {recursive: true, force: true});
  }
}
// 폴더 안의 파일(링크는 따라가지 않음). limit개를 넘으면 null.
export async function filesIn(folder, limit = 2000) {
  const found = [], left = [folder];
  while (left.length) {
    const at = left.pop();
    for (const item of await fs.readdir(at, {withFileTypes: true}).catch(() => [])) {
      const full = path.join(at, item.name);
      if (item.isDirectory()) left.push(full); else found.push(full);
      if (found.length > limit) return null;
    }
  }
  return found;
}
// 파일이 너무 많아 하나씩 기록할 수 없는 폴더는 통째로 실행 취소 폴더 아래로 옮겨 보관합니다.
export async function keepWhole(from, name = path.basename(from)) {
  const kept = path.join(dir, '통째-' + (serial++) + '-' + name);
  await moveFolder(from, kept);
  return kept;
}
// 승인받은 삭제 (2026-12-23, 초안: 제미나이). 사본을 남기고 지우므로 채팅의 "실행 취소"로 되돌릴 수 있습니다.
export async function remove(paths) {
  const files = [], kept = [];
  const drop = async file => {
    const key = path.resolve(file).toLowerCase();
    if (originals.get(key)?.existed === false) entries.delete(key); // 이번 작업에서 만든 파일이면 바뀐 것이 없는 셈입니다
    else { await measure(file, files.length < 40); files.push(path.resolve(file)); }
  };
  for (const target of new Set(paths.map(item => path.resolve(item)))) {
    const info = await fs.lstat(target).catch(() => null);
    if (!info) continue;
    if (!info.isDirectory()) { await before(target); await fs.rm(target, {force: true}); await drop(target); continue; }
    const inside = await filesIn(target);
    if (!inside) { kept.push(await keepWhole(target)); continue; }
    for (const file of inside) await before(file);
    await fs.rm(target, {recursive: true, force: true});
    for (const file of inside) await drop(file);
  }
  if (files.length || entries.size) await saveManifest();
  return {files, kept};
}
// 명령과 파이썬이 바꾼 파일도 실행 취소에 넣습니다 (2026-12-23). records는 바뀐 순서대로 {path, copy}이고, copy는 바꾸기 전에 떠 둔 사본(없던 파일이면 null)입니다.
// 만들었다가 지운 파일과 내용이 그대로인 파일은 뺍니다. 실제로 바뀐 파일만 {path, status, size}로 돌려줍니다.
export async function settle(records) {
  const fresh = new Set(), seen = [];
  for (const {path: file, copy = null} of records) {
    const full = path.resolve(file), key = full.toLowerCase();
    if (!seen.includes(full)) seen.push(full);
    if (originals.has(key)) continue; // 이 작업에서 이미 더 이른 상태를 보관해 둔 파일
    let backup = null, text = null;
    if (copy) {
      await fs.mkdir(dir, {recursive: true});
      backup = path.join(dir, (serial++) + '-' + path.basename(full));
      await fs.rename(copy, backup).catch(() => fs.copyFile(copy, backup));
      if (TEXT.test(full) && (await fs.stat(backup)).size < 2_000_000) text = await readText(backup);
    }
    originals.set(key, {existed: !!copy, text, backup, full});
    fresh.add(key);
  }
  const changed = [];
  for (const full of seen) {
    const key = full.toLowerCase(), o = originals.get(key), st = await fs.stat(full).catch(() => null);
    const same = o.existed ? st?.isFile() && st.size === (await fs.stat(o.backup)).size && await hashFile(full) === (o.backupSha256 ??= await hashFile(o.backup)) : !st;
    if (same) { // 바뀐 것이 없습니다
      entries.delete(key);
      if (fresh.has(key)) { originals.delete(key); if (o.backup) await fs.rm(o.backup, {force: true}).catch(() => {}); }
      continue;
    }
    if (st && !st.isFile()) continue;
    const entry = await measure(full, changed.length < 40);
    changed.push({path: full, status: entry.status, size: st?.size ?? 0, added: entry.added, removed: entry.removed, before: entry.backupSha256, after: entry.afterSha256});
  }
  if (changed.length || entries.size) await saveManifest();
  return changed;
}
