// 예약 작업(Automations)과 하트비트·드리밍 시각 관리. 앱이 켜져 있는 동안 1분마다 tick으로 확인합니다.
import {timeWords} from './request-meaning.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {memoryDir, today} from './memory.mjs';

const tasksFile = path.join(memoryDir, '예약작업.json');
const stateFile = path.join(memoryDir, '상태.json');
const DAYS = {sun:0,mon:1,tue:2,wed:3,thu:4,fri:5,sat:6,'일':0,'월':1,'화':2,'수':3,'목':4,'금':5,'토':6};

async function readJson(p, fallback) {
  try { return JSON.parse((await fs.readFile(p, 'utf8')).replace(/^﻿/, '')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
async function writeJson(p, data) {
  await fs.mkdir(path.dirname(p), {recursive: true});
  const tmp = p + '.' + randomUUID();
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, p);
}

// 한국 시간 기준 구성요소
function kst(d = new Date()) {
  const k = new Date(d.getTime() + 9 * 3600e3);
  return {y: k.getUTCFullYear(), m: k.getUTCMonth(), d: k.getUTCDate(), h: k.getUTCHours(), min: k.getUTCMinutes(), dow: k.getUTCDay()};
}
function kstDate(y, m, d, h, min) { return new Date(Date.UTC(y, m, d, h, min) - 9 * 3600e3); }

// "지금부터 얼마 뒤"를 분 단위로 읽습니다. 예: "in 1", "in 90s", "in 2h", "after 5", "+5", "1분 뒤", "30초 후", "2시간 뒤"
function relativeMs(w) {
  let m;
  if ((m = w.match(/^(?:in|after|\+)\s*(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$/))) {
    const unit = (m[2] || 'm')[0];
    return +m[1] * (unit === 's' ? 1e3 : unit === 'h' ? 3600e3 : 60e3);
  }
  if ((m = w.match(/^(\d+(?:\.\d+)?)\s*(초|분|시간)\s*(?:뒤|후|있다가|이따가?)(?:에)?$/))) return +m[1] * (m[2] === '초' ? 1e3 : m[2] === '시간' ? 3600e3 : 60e3);
  return null;
}
// 문장 안에서 "1분 뒤" 같은 표현을 찾아 when 형식으로 돌려줍니다(없으면 null). 모델이 시간을 문장에 섞어 보냈을 때 씁니다.
export function findWhen(text) {
  const m = timeWords(text).match(/(\d+(?:\.\d+)?)\s*(초|분|시간)\s*(?:뒤|후|있다가|이따가?)/);
  return m ? 'in ' + m[1] + (m[2] === '초' ? 's' : m[2] === '시간' ? 'h' : 'm') : null;
}
// 단순 알림(알람·리마인더)인지: 모델을 다시 돌리지 않고 그 시간에 알림만 띄웁니다.
export function isAlarm(task) {
  if (task?.alarm === true) return true;
  if (task?.alarm === false) return false;
  const p = String(task?.prompt || '');
  if (/^알림\s*[:：]/.test(p)) return true;
  // "30분 뒤에 알려줘", "이따 깨워줘"처럼 무엇을 알릴지 없이 부르기만 하면 알람입니다.
  if (/^\s*(?:\d+\s*(?:초|분|시간)\s*(?:뒤|후)(?:에)?\s*)?(?:나\s*)?(?:좀\s*)?(?:알려|말해|불러|깨워)\s*(?:줘|주세요|줄래|달라고)?\s*[.!?~]*\s*$/.test(p)) return true;
  // 검색·요약처럼 실제로 할 일이 들어 있으면 알람이 아니라 작업입니다.
  // 문장 전체가 "알림 보내줘"뿐이면 알람입니다("보내"는 아래에서 메일 보내기 같은 작업 낱말로 봄).
  if (/^\s*(?:\d+\s*(?:초|분|시간)\s*(?:뒤|후)(?:에)?\s*)?(?:알림|알람)\s*(?:을|좀)?\s*(?:보내|울려|띄워)\s*(?:줘|주세요|라)?\s*[.!]*\s*$/.test(p)) return true;
  if (p.length > 60 || /(검색|요약|정리|확인|찾아|읽어|보내|만들|작성|실행|내려받|다운|분석|저장|열어|조사|비교)/.test(p)) return false;
  // "알림보내줘", "알람 울려", "알림 띄워줘"도 알람입니다(2026-12-08: "1분 후 알림보내줘"가 알람으로 안 잡혀 알림이 안 옴).
  return /(알람|리마인더|리마인드|깨워|(?:이라고|라고)\s*알려|알림\s*$|알림\s*(?:을|좀)?\s*(?:보내|울려|띄워|해|줘|주세요|좀))/.test(p);
}
// 알림 창에 보일 문장: "1분 뒤 알람 울려줘" → "알람 시간입니다", "약 먹기 알람" → "약 먹기"
export function alarmMessage(task) {
  if (task?.message) return String(task.message);
  const text = String(task?.prompt || '').replace(/^알림\s*[:：]\s*/, '')
    .replace(/(매일|매주|오전|오후|아침|저녁)?\s*\d+\s*(초|분|시간|시)\s*(뒤|후|있다가|이따가?|마다)?(에)?/g, ' ')
    .replace(/매일|매주/g, ' ')
    .replace(/(이라고|라고|를|을)?\s*(알람|알림|리마인더|리마인드)?\s*(울려|알려|해|맞춰|설정해)?\s*(줘|주세요|달라|울리기)?\s*[.!]*\s*$/, '')
    .replace(/["'‘’“”_]/g, ' ').replace(/\s+/g, ' ').trim();
  return /[가-힣a-z0-9]/i.test(text) ? text : '알람 시간입니다';
}

// 채팅 목록의 예약 "수정"에서 사람이 쓰는 한국어 시간을 when 형식으로 바꿉니다(2026-12-09).
// "매일 9:00"→daily, "매주 월 9:00"/"매주 월요일 9:00"→weekly, "30분마다"/"2시간마다"→every, "오후 3:30"→once
function koreanWhen(w, now = new Date()) {
  let m;
  // "여덟시 반", "저녁 7시", "정오", "아침마다 8시"도 읽습니다(2026-12-23).
  w = timeWords(w).replace(/(\d{1,2})\s*시\s*반/g, '$1시 30분').replace(/정오/g, '오후 12시').replace(/자정/g, '오전 12시')
    .replace(/(오늘|내일|모레|글피|매일|요일|^)\s*밤\s*12\s*시/g, '$1 오전 12시')
    .replace(/(?:아침|새벽)\s*(?=\d)/g, '오전 ').replace(/(?:점심|낮|저녁|밤)\s*(?=\d)/g, '오후 ').replace(/\s*(?:에|쯤)$/, '').replace(/\s+/g, ' ').trim();
  const hm = (ap, h, min) => { h = +h; if (ap === '오후' && h < 12) h += 12; if (ap === '오전' && h === 12) h = 0; return h + ':' + (min || '00').padStart(2, '0'); };
  const time = '(오전|오후)?\\s*(\\d{1,2})\\s*(?:[:시]\\s*(\\d{1,2})?\\s*분?)?';
  if ((m = w.match(new RegExp('^(내일|모레|글피)\\s*' + time + '$')))) {
    const k = kst(new Date(now.getTime() + {내일: 1, 모레: 2, 글피: 3}[m[1]] * 864e5)), pad = n => String(n).padStart(2, '0');
    // 오전·오후 없이 "내일 3시"라고 하면 새벽이 아니라 낮입니다.
    return 'once ' + k.y + '-' + pad(k.m + 1) + '-' + pad(k.d) + ' ' + hm(m[2] || (/시/.test(w) && +m[3] >= 1 && +m[3] <= 6 ? '오후' : ''), m[3], m[4]);
  }
  // 오전·오후 없이 "3시"라고만 하면 가장 가까운 다음 3시입니다(오전 10시에 말한 3시는 오후 3시).
  if (/시/.test(w) && (m = w.match(new RegExp('^(?:오늘\\s*)?' + time + '$'))) && !m[1] && +m[2] >= 1 && +m[2] <= 12) {
    const k = kst(now), at = k.h * 60 + k.min, min = +(m[3] || 0), first = (+m[2] % 12) * 60 + min;
    const next = [first, first + 720].find(v => v > at) ?? first;
    return 'once ' + Math.floor(next / 60) + ':' + String(next % 60).padStart(2, '0');
  }
  if ((m = w.match(new RegExp('^매일\\s*' + time + '$')))) return 'daily ' + hm(m[1], m[2], m[3]);
  if ((m = w.match(new RegExp('^매주\\s*([일월화수목금토])(?:요일)?\\s*' + time + '$')))) return 'weekly ' + m[1] + ' ' + hm(m[2], m[3], m[4]);
  if ((m = w.match(/^(\d+)\s*(분|시간)\s*마다$/))) return 'every ' + (+m[1] * (m[2] === '시간' ? 60 : 1));
  if ((m = w.match(new RegExp('^(?:오늘\\s*)?' + time + '$'))) && (m[1] || /[:시]/.test(w))) return 'once ' + hm(m[1], m[2], m[3]);
  return w;
}
// when 형식: "in 1"(1분 뒤) | "in 2h" | "1분 뒤" | "once 15:30"(오늘, 지났으면 내일) | "once 2026-11-11 15:00" | "daily 09:00" | "weekly mon 09:00" | "every 30"(분)
export function parseWhen(when, now = new Date()) {
  const w = koreanWhen(String(when || '').trim().toLowerCase(), now);
  let m;
  const delay = relativeMs(w);
  if (delay !== null) {
    if (!(delay > 0) || delay > 366 * 864e5) throw Error('얼마 뒤인지는 1초 이상 1년 이내로 주세요.');
    return {type: 'once', at: new Date(now.getTime() + delay).toISOString()};
  }
  if ((m = w.match(/^(?:once\s+)?(\d{1,2}):(\d{2})$/)) && +m[1] < 24 && +m[2] < 60) {
    const k = kst(now);
    let t = kstDate(k.y, k.m, k.d, +m[1], +m[2]);
    if (t <= now) t = new Date(t.getTime() + 864e5);
    return {type: 'once', at: t.toISOString()};
  }
  if ((m = w.match(/^daily\s+(\d{1,2}):(\d{2})$/))) return {type: 'daily', h: +m[1], min: +m[2]};
  if ((m = w.match(/^weekly\s+(\S+)\s+(\d{1,2}):(\d{2})$/)) && m[1] in DAYS) return {type: 'weekly', dow: DAYS[m[1]], h: +m[2], min: +m[3]};
  if ((m = w.match(/^every\s+(\d+)$/))) { const n = +m[1]; if (n < 5) throw Error('반복 간격은 5분 이상이어야 합니다.'); return {type: 'every', minutes: n}; }
  if ((m = w.match(/^(?:once\s+)?(\d{4})-(\d{2})-(\d{2})[\st]+(\d{1,2}):(\d{2})$/))) return {type: 'once', at: kstDate(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).toISOString()};
  throw Error('시간 형식이 올바르지 않습니다. target에 다음 중 하나를 넣으세요: "in 1"(1분 뒤), "in 2h"(2시간 뒤), "once 15:30"(오늘 그 시각), "once 2026-11-11 15:00", "daily 09:00", "weekly mon 09:00", "every 30"(30분마다, 5분 이상)');
}

export function describe(s) {
  const pad = n => String(n).padStart(2, '0');
  if (s.type === 'daily') return '매일 ' + pad(s.h) + ':' + pad(s.min);
  if (s.type === 'weekly') return '매주 ' + '일월화수목금토'[s.dow] + '요일 ' + pad(s.h) + ':' + pad(s.min);
  if (s.type === 'every') return s.minutes + '분마다';
  if (s.type === 'once') { const k = kst(new Date(s.at)); return k.y + '-' + pad(k.m + 1) + '-' + pad(k.d) + ' ' + pad(k.h) + ':' + pad(k.min) + ' 한 번'; }
  return '?';
}

// 가장 최근에 실행됐어야 할 시각(지금 이전). 그 시각 이후 실행한 적이 없으면 실행 대상입니다.
function lastSlot(s, now) {
  const k = kst(now);
  if (s.type === 'daily') { let t = kstDate(k.y, k.m, k.d, s.h, s.min); if (t > now) t = new Date(t - 864e5); return t; }
  if (s.type === 'weekly') { let t = kstDate(k.y, k.m, k.d, s.h, s.min); t = new Date(t - ((k.dow - s.dow + 7) % 7) * 864e5); if (t > now) t = new Date(t - 7 * 864e5); return t; }
  if (s.type === 'once') { const t = new Date(s.at); return t <= now ? t : null; }
  return null;
}

export async function listTasks() { return readJson(tasksFile, []); }

export async function addTask({name, prompt, when, chatId, message, retries, replaceId}) {
  if (!String(prompt || '').trim()) throw Error('예약할 작업 내용(prompt)이 필요합니다.');
  const schedule = parseWhen(when);
  const tasks = await listTasks();
  // 한 채팅 = 한 예약(2026-12-09): 예약 실행 중에 "다음 회차"를 걸면 새 줄을 만들지 않고 지금 도는 예약을 이어서 바꿉니다.
  // (강의 자동 넘기기처럼 한 주제가 회차마다 예약 줄을 하나씩 쌓아 예약 목록이 지저분해지던 문제)
  const base = replaceId ? tasks.find(t => t.id === String(replaceId)) : null;
  if (base) {
    base.name = String(name || prompt).slice(0, 40);
    base.prompt = String(prompt).slice(0, 2000);
    base.schedule = schedule;
    base.enabled = true;
    base.alarm = isAlarm({prompt: base.prompt});
    base.runs = (Number(base.runs) || 0) + 1;
    if (chatId && /^[0-9a-f-]{36}$/i.test(String(chatId))) base.chatId = String(chatId);
    if (message) base.message = String(message).slice(0, 200); else delete base.message;
    if (Number.isInteger(retries) && retries > 0) base.retries = retries; else delete base.retries;
    delete base.runNowAt; delete base.paused;
    if (schedule.type !== 'once') base.lastRun = new Date().toISOString();
    await writeJson(tasksFile, tasks);
    return {...base, chained: true};
  }
  if (tasks.length >= 50) throw Error('예약 작업은 50개까지 만들 수 있습니다.');
  const task = {id: randomUUID().slice(0, 8), name: String(name || prompt).slice(0, 40), prompt: String(prompt).slice(0, 2000), schedule, enabled: true, created: new Date().toISOString(), lastRun: null};
  task.alarm = isAlarm(task);
  // 예약한 채팅. 그 시간이 되면 결과(알림 문구·작업 결과)를 같은 채팅에 이어 붙입니다(새 채팅에 숨지 않게).
  if (chatId && /^[0-9a-f-]{36}$/i.test(String(chatId))) task.chatId = String(chatId);
  if (message) task.message = String(message).slice(0, 200);
  // 실패 뒤 자동 재시도로 만든 예약이면 몇 번째 재시도인지 적어 둡니다(무한 재시도 방지).
  if (Number.isInteger(retries) && retries > 0) task.retries = retries;
  // 같은 내용·같은 시각의 예약이 이미 켜져 있으면 새로 만들지 않습니다(알람이 여러 번 울리는 것 방지).
  const same = tasks.find(t => t.enabled && t.prompt === task.prompt && JSON.stringify(t.schedule.type === 'once' ? {...t.schedule, at: String(t.schedule.at).slice(0, 16)} : t.schedule) === JSON.stringify(schedule.type === 'once' ? {...schedule, at: schedule.at.slice(0, 16)} : schedule));
  if (same) return {...same, duplicate: true};
  // 처음 만든 순간 이전의 시각은 실행하지 않도록 기준을 지금으로 둡니다.
  if (schedule.type !== 'once') task.lastRun = new Date().toISOString();
  tasks.push(task);
  await writeJson(tasksFile, tasks);
  return task;
}

export async function removeTask(key) {
  const tasks = await listTasks();
  const k = String(key || '').trim();
  const left = tasks.filter(t => t.id !== k && t.name !== k);
  if (left.length === tasks.length) throw Error('해당 예약 작업이 없습니다: ' + k);
  await writeJson(tasksFile, left);
  return tasks.length - left.length;
}

// 예약 카드의 "지금 실행": 다음 1분 점검에서 바로 실행되게 표시합니다(시각은 그대로 둠).
export async function runNow(id) {
  const tasks = await listTasks();
  const t = tasks.find(x => x.id === String(id || ''));
  if (!t) throw Error('해당 예약 작업이 없습니다: ' + id);
  if (t.lastResult === '실행 중') throw Error('이미 실행 중입니다.');
  t.enabled = true;
  t.runNowAt = new Date().toISOString();
  await writeJson(tasksFile, tasks);
  return t;
}

export async function dueTasks(now = new Date()) {
  const due = [];
  for (const t of await listTasks()) {
    if (!t.enabled) continue;
    const last = t.lastRun ? new Date(t.lastRun) : null;
    if (t.runNowAt && (!last || last < new Date(t.runNowAt))) { due.push(t); continue; }
    if (t.paused) continue; // 채팅 목록에서 일시중지한 예약은 "지금 실행"만 받습니다
    if (t.schedule.type === 'every') { if (!last || now - last >= t.schedule.minutes * 60e3) due.push(t); continue; }
    const slot = lastSlot(t.schedule, now);
    // 너무 오래 지난 시각(앱이 꺼져 있던 동안)은 6시간 이내만 따라잡습니다.
    if (slot && (!last || last < slot) && now - slot < 6 * 3600e3) due.push(t);
  }
  return due;
}

export async function markRun(id, result) {
  const tasks = await listTasks();
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  t.lastRun = new Date().toISOString();
  t.lastResult = String(result || '').slice(0, 300);
  // "실행 중"으로 표시할 때는 지금 실행 요청을 지우고, 끝났을 때 한 번만 꺼지게 합니다.
  delete t.runNowAt;
  // 한 번짜리는 실행하면 끝(꺼짐). 단, 실행 중에 다음 회차로 다시 예약된(시각이 미래인) 경우는 켜 둡니다.
  if (t.schedule.type === 'once' && !(new Date(t.schedule.at) > new Date())) t.enabled = false;
  await writeJson(tasksFile, tasks);
}

// ── 채팅 목록의 예약 줄에서 쓰는 조작(2026-12-09) ──
async function editTask(id, change) {
  const tasks = await listTasks();
  const t = tasks.find(x => x.id === String(id || ''));
  if (!t) throw Error('해당 예약 작업이 없습니다: ' + id);
  change(t);
  await writeJson(tasksFile, tasks);
  return t;
}
// 일시중지/다시 시작: 예약은 남겨 두고 시간이 돼도 실행만 하지 않습니다.
export async function setPaused(id, paused) {
  return editTask(id, t => {
    if (paused) t.paused = true;
    else {
      delete t.paused;
      // 다시 시작할 때 쉬는 동안 지나간 시각을 한꺼번에 따라잡지 않도록 기준을 지금으로 둡니다.
      if (t.schedule.type !== 'once') t.lastRun = new Date().toISOString();
    }
  });
}
// 수정: 이름·할 일·시간을 바꿉니다(빈 값은 그대로 둠).
export async function updateTask(id, {name, prompt, when}) {
  const schedule = when && String(when).trim() ? parseWhen(when) : null;
  return editTask(id, t => {
    if (name && String(name).trim()) t.name = String(name).trim().slice(0, 40);
    if (prompt && String(prompt).trim()) { t.prompt = String(prompt).trim().slice(0, 2000); t.alarm = isAlarm({...t, alarm: undefined}); }
    if (schedule) {
      t.schedule = schedule;
      t.enabled = true;
      delete t.runNowAt;
      if (schedule.type !== 'once') t.lastRun = new Date().toISOString();
      if (t.lastResult === '실행 중') t.lastResult = '';
    }
  });
}
// 예전 방식으로 회차마다 쌓인 예약 줄을 정리합니다(앱 시작 때 한 번): 같은 채팅의 끝난 한 번짜리 예약은
// 가장 최근 것 하나만 남기고(대기 중인 회차가 있으면 그것만 남김) 나머지는 지웁니다. 반복 예약(매일 등)은 건드리지 않습니다.
export async function compactChains() {
  const tasks = await listTasks();
  const byChat = new Map();
  for (const t of tasks) if (t.chatId && t.schedule?.type === 'once') {
    if (!byChat.has(t.chatId)) byChat.set(t.chatId, []);
    byChat.get(t.chatId).push(t);
  }
  const drop = new Set();
  for (const list of byChat.values()) {
    if (list.length < 2) continue;
    const pending = list.filter(t => t.enabled);
    const done = list.filter(t => !t.enabled).sort((a, b) => String(b.lastRun || '').localeCompare(String(a.lastRun || '')));
    // 대기 중 회차가 있으면 끝난 줄은 모두 정리, 없으면 가장 최근에 끝난 줄 하나만 남깁니다.
    const keep = pending.length ? pending[0] : done[0];
    for (const t of done) if (t !== keep) drop.add(t.id);
    keep.runs = (Number(keep.runs) || 0) + done.filter(t => t !== keep).length;
  }
  if (!drop.size) return 0;
  await writeJson(tasksFile, tasks.filter(t => !drop.has(t.id)));
  return drop.size;
}
// 실행 도중 앱이 꺼졌거나 사용자가 멈춘 예약의 "실행 중" 표시를 풉니다(그대로 두면 "지금 실행"이 계속 막힘).
export async function clearRunning(note = '중지됨') {
  const tasks = await listTasks();
  let n = 0;
  for (const t of tasks) if (t.lastResult === '실행 중') { t.lastResult = note; n++; }
  if (n) await writeJson(tasksFile, tasks);
  return n;
}
export async function getState() { return readJson(stateFile, {}); }
export async function setState(patch) { const s = {...await getState(), ...patch}; await writeJson(stateFile, s); return s; }
export {today};
