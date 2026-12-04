/**
 * 深耕年會 同步計時器 — Google Apps Script 後台
 * 部署：部署 → 新增部署作業 → 類型「網頁應用程式」
 *       執行身分：我　／　誰可以存取：所有人
 * 部署後把 /exec 結尾的網址貼到 index.html 的 CONFIG.GAS_URL。
 */

const CACHE_SEC = 21600;         // 快取最多 6 小時（同時也存一份在指令碼屬性）

/* 讀取狀態（所有螢幕每秒呼叫） */
function doGet(e) {
  const p = (e && e.parameter) || {};
  const room = cleanRoom_(p.room);
  return json_({ ok: true, now: Date.now(), state: load_(room) });
}

/* 送出指令（計時人員控制台呼叫；不需密碼） */
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'bad json', now: Date.now() }); }

  const room = cleanRoom_(body.room);
  const lock = LockService.getScriptLock();
  lock.waitLock(8000);
  try {
    const s = applyCmd(load_(room), body.c || {}, Date.now());
    save_(room, s);
    return json_({ ok: true, now: Date.now(), state: s });
  } finally {
    lock.releaseLock();
  }
}

/* 想把某會場整個清空時，在編輯器選這個函式按「執行」 */
function resetAllRooms() {
  PropertiesService.getScriptProperties().deleteAllProperties();
  ['A', 'B', 'C', 'D'].forEach(function (r) { CacheService.getScriptCache().remove('s_' + r); });
}

/* ---------- 儲存 ---------- */
function blank_() {
  return { rev: 0, idx: 0, dur: 600, status: 'idle', left: 600, endAt: 0, msg: '', msgAt: 0, agenda: null };
}
function load_(room) {
  const k = 's_' + room;
  const cache = CacheService.getScriptCache();
  let txt = cache.get(k);
  if (!txt) {
    txt = PropertiesService.getScriptProperties().getProperty(k);
    if (txt) cache.put(k, txt, CACHE_SEC);
  }
  try { return txt ? JSON.parse(txt) : blank_(); } catch (e) { return blank_(); }
}
function save_(room, s) {
  const k = 's_' + room, txt = JSON.stringify(s);
  CacheService.getScriptCache().put(k, txt, CACHE_SEC);
  try { PropertiesService.getScriptProperties().setProperty(k, txt); } catch (e) { /* 議程太長時只存快取 */ }
}
function cleanRoom_(r) { return (String(r || 'B').replace(/[^\w-]/g, '').slice(0, 20)) || 'B'; }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ---------- 計時邏輯（與 index.html 相同，修改時兩邊一起改） ---------- */
function clampSec(v) { v = Math.round(Number(v) || 600); return Math.min(6 * 3600, Math.max(1, v)); }
function cleanAgenda(a) {
  if (!Array.isArray(a) || !a.length) return null;
  return a.slice(0, 60).map(function (it) {
    return { time: String(it.time || '').slice(0, 20), title: String(it.title || '').slice(0, 80),
             who: String(it.who || '').slice(0, 60), min: Math.min(600, Math.max(0, Number(it.min) || 0)) };
  });
}
function cleanRules(r) {
  if (!r || typeof r !== 'object') return null;
  var sec = function (v) { v = Math.round(Number(v) || 0); return Math.min(3600, Math.max(0, v)); };
  return {
    yellowAt: sec(r.yellowAt), orangeAt: sec(r.orangeAt),
    mode: ['bell', 'sign', 'none'].indexOf(r.mode) >= 0 ? r.mode : 'bell',
    bells: [0, 1, 2].map(function (i) { return Math.min(9, Math.max(0, Math.round(Number((r.bells || [])[i]) || 0))); }),
    signs: [0, 1, 2].map(function (i) { return String((r.signs || [])[i] || '').slice(0, 20); }),
    best: r.best !== false,
    count: r.count === 'up' ? 'up' : 'down'
  };
}
function applyCmd(s, c, now) {
  s = JSON.parse(JSON.stringify(s));
  if (!s.rev && Number(c.initSec) > 0) { s.dur = s.left = clampSec(c.initSec); }
  var rem = s.status === 'running' ? (s.endAt - now) / 1000 : s.left;
  switch (c.cmd) {
    case 'start':   if (s.status !== 'running') { s.endAt = now + s.left * 1000; s.status = 'running'; } break;
    case 'pause':   if (s.status === 'running') { s.left = rem; s.status = 'paused'; } break;
    case 'reset':   s.status = 'idle'; s.left = s.dur; s.endAt = 0; break;
    case 'restart': s.status = 'running'; s.left = s.dur; s.endAt = now + s.dur * 1000; break;
    case 'adjust': {
      var d = Number(c.sec) || 0;
      if (s.status === 'running') s.endAt += d * 1000; else s.left += d;
      s.dur = Math.max(1, s.dur + d);
      break;
    }
    case 'goto':    s.idx = Math.max(0, Math.floor(Number(c.idx) || 0)); s.dur = s.left = clampSec(c.sec); s.status = 'idle'; s.endAt = 0; break;
    case 'setdur':  s.dur = s.left = clampSec(c.sec); s.status = 'idle'; s.endAt = 0; break;
    case 'msg':     s.msg = String(c.text || '').slice(0, 80); s.msgAt = now; break;
    case 'agenda':  s.agenda = cleanAgenda(c.agenda); if (s.agenda && s.idx >= s.agenda.length) s.idx = s.agenda.length - 1; break;
    case 'rules':   s.rules = cleanRules(c.rules); break;
    default: return s;
  }
  s.rev = (s.rev || 0) + 1; s.updatedAt = now;
  return s;
}
