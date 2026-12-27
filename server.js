'use strict';
/*
  ALAMID Drivers — a separate, smaller app for drivers.
  Node 18+, no framework, one JSON document (Postgres when DATABASE_URL is set).
  Roles: ops (writes) | viewer (reads everything) | driver (reads only his trips)
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PORT = process.env.PORT || 8080;

const db = require('./db');
let DATA = { users: [], trips: [], subs: [], vapid: null, sessions: {}, sessionSecret: null };

function saveData() { return db.save(DATA); }
function nowISO() { return new Date().toISOString(); }
function uid(p) { return p + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'); }

/* ---------------- passwords & sessions ---------------- */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + crypto.scryptSync(String(pw), salt, 64).toString('hex');
}
function checkPassword(pw, stored) {
  try {
    const [, salt, h] = String(stored).split('$');
    const calc = crypto.scryptSync(String(pw), salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(calc, 'hex'));
  } catch (e) { return false; }
}
const SESSION_DAYS = 30;
function sessionSecret() {
  if (!DATA.sessionSecret) { DATA.sessionSecret = crypto.randomBytes(32).toString('hex'); saveData(); }
  return DATA.sessionSecret;
}
function signToken(t) { return crypto.createHmac('sha256', sessionSecret()).update(t).digest('base64url'); }
function pruneSessions() {
  const now = Date.now();
  const all = DATA.sessions || (DATA.sessions = {});
  Object.keys(all).forEach((k) => { if (!all[k] || all[k].exp < now) delete all[k]; });
}
function newSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  DATA.sessions = DATA.sessions || {};
  pruneSessions();
  DATA.sessions[token] = { userId, exp: Date.now() + SESSION_DAYS * 864e5, at: nowISO() };
  saveData();
  return token + '.' + signToken(token);
}
function readSessionId(cookie) {
  if (!cookie) return null;
  const i = cookie.lastIndexOf('.');
  if (i < 0) return null;
  const token = cookie.slice(0, i), sig = cookie.slice(i + 1);
  const want = signToken(token);
  if (sig.length !== want.length) return null;
  try { if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null; } catch (e) { return null; }
  return token;
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function sessionUser(req) {
  const token = readSessionId(parseCookies(req)['sid']);
  if (!token) return null;
  const s = (DATA.sessions || {})[token];
  if (!s) return null;
  if (s.exp < Date.now()) { delete DATA.sessions[token]; saveData(); return null; }
  return DATA.users.find((u) => u.id === s.userId) || null;
}

/* ---------------- helpers ---------------- */
const ROLE_LABEL = { ops: 'الأوبريشن', viewer: 'مشاهدة', driver: 'سائق' };
const CAN_WRITE = { ops: true, viewer: false, driver: false };
const VEHICLES = ['كوستر', 'مكروباص', 'ليموزين', 'اتوبوس'];
const TYPES = ['بحر', 'مطار', 'جولة', 'أوفر داي', 'تجميعة'];

/* one phone normaliser for trips, driver accounts and login */
function normKey(v) {
  let d = String(v == null ? '' : v)
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0))
    .replace(/[^\d+]/g, '').replace(/\+/g, '');
  if (d.indexOf('00') === 0) d = d.slice(2);
  if (/^0\d{10}$/.test(d)) return '20' + d.slice(1);   /* 01001234567 -> 201001234567 */
  if (/^1\d{9}$/.test(d)) return '20' + d;             /* 1001234567  -> 201001234567 */
  return d;                                            /* already international       */
}
function normTime(v) {
  const raw = String(v == null ? '' : v).replace(/[^\d]/g, '');
  if (!raw) return '';
  let h, m;
  if (raw.length <= 2) { h = Number(raw); m = 0; }
  else if (raw.length === 3) { h = Number(raw.slice(0, 1)); m = Number(raw.slice(1)); }
  else { h = Number(raw.slice(0, raw.length - 2)); m = Number(raw.slice(-2)); }
  if (!(h >= 0 && h <= 23) || !(m >= 0 && m <= 59)) return '';
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}
function normPlaces(list) {
  if (!Array.isArray(list)) return [];
  return list.map((p) => {
    const name = String((p && p.name) || p || '').trim();
    return name ? { name } : null;
  }).filter(Boolean).slice(0, 12);
}
function publicUser(u) { return { id: u.id, name: u.name, role: u.role, roleLabel: ROLE_LABEL[u.role] || u.role, phone: u.phone || '' }; }
function json(res, code, obj, extra) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  }, extra || {}));
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function genPassword() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += a[crypto.randomInt(a.length)];
  return s;
}
function canSee(trip, user) {
  if (user.role === 'driver') return !!trip.driverKey && trip.driverKey === user.driverKey;
  return true;
}

/* ---------------- push ---------------- */
let webpush = null;
try { webpush = require('web-push'); } catch (e) { webpush = null; }
function ensureVapid() {
  if (DATA.vapid) return DATA.vapid;
  if (!webpush) return null;
  const keys = webpush.generateVAPIDKeys();
  DATA.vapid = { publicKey: keys.publicKey, privateKey: keys.privateKey };
  saveData();
  return DATA.vapid;
}
const KIND_TITLE = { create: 'تشغيلة جديدة', edit: 'تعديل تشغيلة', cancel: 'إلغاء تشغيلة' };
function pushToDriver(trip, kind) {
  if (!webpush || !DATA.vapid || !trip.driverKey) return;
  const targets = DATA.users.filter((u) => u.role === 'driver' && u.driverKey === trip.driverKey);
  if (!targets.length) return;
  const ids = targets.map((u) => u.id);
  const subs = DATA.subs.filter((s) => ids.indexOf(s.userId) >= 0);
  if (!subs.length) return;
  webpush.setVapidDetails('mailto:ops@alamid.local', DATA.vapid.publicKey, DATA.vapid.privateKey);
  const body = [
    (trip.type || '') + (trip.presence ? ' · التواجد ' + trip.presence + ' ' + (trip.presenceTime || trip.time || '') : ''),
    trip.date + ' · ' + (trip.time || '') + (trip.returnTime ? ' ← ' + trip.returnTime : ''),
    trip.vehicle || '',
    (trip.fromPlaces || []).map((p) => p.name).join('، ') + (trip.toPlaces && trip.toPlaces.length ? ' → ' + trip.toPlaces.map((p) => p.name).join('، ') : ''),
  ].filter(Boolean).join('\n');
  subs.forEach((sub) => {
    webpush.sendNotification(sub, JSON.stringify({ title: KIND_TITLE[kind] || 'تشغيلة', body, tripId: trip.id }))
      .catch(() => { DATA.subs = DATA.subs.filter((s) => s.endpoint !== sub.endpoint); saveData(); });
  });
}

/* ---------------- api ---------------- */
const api = {};

api['POST /api/login'] = async (req, res) => {
  const b = await readBody(req);
  const id = String(b.email || b.phone || '').trim();
  const key = normKey(id);
  const user = DATA.users.find((u) => (u.email && u.email.toLowerCase() === id.toLowerCase()) ||
    (u.role === 'driver' && key && u.driverKey === key));
  if (!user || !checkPassword(b.password || '', user.pass)) return json(res, 401, { error: 'بيانات الدخول غير صحيحة' });
  const token = newSession(user.id);
  const secure = (req.socket && req.socket.encrypted) || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || process.env.SECURE_COOKIE === '1';
  json(res, 200, { ok: true, me: publicUser(user) }, {
    'Set-Cookie': 'sid=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (SESSION_DAYS * 86400) + (secure ? '; Secure' : ''),
  });
};

api['POST /api/logout'] = async (req, res) => {
  const token = readSessionId(parseCookies(req)['sid']);
  if (token && DATA.sessions[token]) { delete DATA.sessions[token]; await saveData(); }
  json(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
};

api['GET /api/me'] = async (req, res, user) => json(res, 200, publicUser(user));

api['GET /api/trips'] = async (req, res, user, params, query) => {
  const from = query.from || '';
  const to = query.to || '';
  const all = query.all === '1';
  let trips = DATA.trips.slice();
  if (!all) {
    if (from) trips = trips.filter((t) => (t.date || '') >= from);
    if (to) trips = trips.filter((t) => (t.date || '') <= to);
  }
  trips = trips.filter((t) => canSee(t, user));
  trips.sort((a, b) => ((a.date || '') + (a.time || '')).localeCompare((b.date || '') + (b.time || '')));
  json(res, 200, { trips, canWrite: !!CAN_WRITE[user.role] });
};

function tripFromBody(b, prev) {
  const t = prev ? Object.assign({}, prev) : {};
  if ('date' in b) t.date = String(b.date || '').slice(0, 10);
  if ('time' in b) t.time = normTime(b.time);
  if ('returnTime' in b) t.returnTime = normTime(b.returnTime);
  if ('type' in b) t.type = TYPES.indexOf(b.type) >= 0 ? b.type : String(b.type || '');
  if ('hotel' in b) t.hotel = String(b.hotel || '').trim();
  if ('vehicle' in b) t.vehicle = VEHICLES.indexOf(b.vehicle) >= 0 ? b.vehicle : String(b.vehicle || '');
  if ('fromPlaces' in b) t.fromPlaces = normPlaces(b.fromPlaces);
  if ('toPlaces' in b) t.toPlaces = normPlaces(b.toPlaces);
  if ('driverName' in b) t.driverName = String(b.driverName || '').trim().slice(0, 60);
  if ('driver' in b) { t.driver = String(b.driver || '').trim().slice(0, 24); t.driverKey = normKey(t.driver); }
  if ('presence' in b) t.presence = (b.presence === 'مندوب' || b.presence === 'فندق') ? b.presence : 'فندق';
  if ('presenceTime' in b) t.presenceTime = normTime(b.presenceTime);
  if (t.presence === 'فندق') t.presenceTime = normTime(t.time);
  return t;
}

api['POST /api/trips'] = async (req, res, user) => {
  if (!CAN_WRITE[user.role]) return json(res, 403, { error: 'غير مسموح' });
  const b = await readBody(req);
  const t = tripFromBody(b, null);
  if (!t.date || !t.time || !t.type) return json(res, 400, { error: 'التاريخ والوقت واسم الرحلة مطلوبة' });
  if (t.presence === 'مندوب' && !t.presenceTime) return json(res, 400, { error: 'وقت التواجد مطلوب' });
  t.id = uid('t');
  t.status = 'active';
  t.createdAt = nowISO(); t.createdBy = user.name;
  t.updatedAt = t.createdAt; t.updatedBy = user.name;
  t.history = [{ at: t.createdAt, by: user.name, act: 'create' }];
  DATA.trips.push(t);
  await saveData();
  pushToDriver(t, 'create');
  json(res, 201, { trip: t });
};

api['PATCH /api/trips/:id'] = async (req, res, user, params) => {
  if (!CAN_WRITE[user.role]) return json(res, 403, { error: 'غير مسموح' });
  const t = DATA.trips.find((x) => x.id === params.id);
  if (!t) return json(res, 404, { error: 'التشغيلة غير موجودة' });
  const b = await readBody(req);
  const before = JSON.parse(JSON.stringify(t));
  const next = tripFromBody(b, t);
  if (next.presence === 'مندوب' && !next.presenceTime) return json(res, 400, { error: 'وقت التواجد مطلوب' });
  const LABELS = { date: 'التاريخ', time: 'وقت الذهاب', returnTime: 'وقت العودة', type: 'اسم الرحلة', hotel: 'الفندق', vehicle: 'نوع العربية', driverName: 'اسم السائق', driver: 'رقم السائق', presence: 'التواجد', presenceTime: 'وقت التواجد' };
  const fields = [];
  Object.keys(LABELS).forEach((k) => { if (k in b && JSON.stringify(before[k]) !== JSON.stringify(next[k])) fields.push(LABELS[k]); });
  if ('fromPlaces' in b && JSON.stringify(before.fromPlaces || []) !== JSON.stringify(next.fromPlaces || [])) fields.push('من');
  if ('toPlaces' in b && JSON.stringify(before.toPlaces || []) !== JSON.stringify(next.toPlaces || [])) fields.push('إلى');
  if (before.presence === 'فندق' && before.time !== next.time && fields.indexOf('وقت التواجد') < 0) fields.push('وقت التواجد');
  Object.assign(t, next);
  if (fields.length) {
    t.updatedAt = nowISO(); t.updatedBy = user.name;
    t.history = (t.history || []).concat([{ at: t.updatedAt, by: user.name, act: 'edit', fields }]);
    await saveData();
    pushToDriver(t, 'edit');
  }
  json(res, 200, { trip: t, changed: fields });
};

api['POST /api/trips/:id/cancel'] = async (req, res, user, params) => {
  if (!CAN_WRITE[user.role]) return json(res, 403, { error: 'غير مسموح' });
  const t = DATA.trips.find((x) => x.id === params.id);
  if (!t) return json(res, 404, { error: 'التشغيلة غير موجودة' });
  const at = nowISO();
  t.status = 'cancelled'; t.cancelledAt = at; t.cancelledBy = user.name;
  t.updatedAt = at; t.updatedBy = user.name;
  t.history = (t.history || []).concat([{ at, by: user.name, act: 'cancel' }]);
  await saveData();
  pushToDriver(t, 'cancel');
  json(res, 200, { trip: t });
};

api['POST /api/trips/:id/restore'] = async (req, res, user, params) => {
  if (!CAN_WRITE[user.role]) return json(res, 403, { error: 'غير مسموح' });
  const t = DATA.trips.find((x) => x.id === params.id);
  if (!t) return json(res, 404, { error: 'التشغيلة غير موجودة' });
  const at = nowISO();
  t.status = 'active'; t.restoredAt = at; t.restoredBy = user.name;
  t.updatedAt = at; t.updatedBy = user.name;
  t.history = (t.history || []).concat([{ at, by: user.name, act: 'restore' }]);
  await saveData();
  json(res, 200, { trip: t });
};

api['GET /api/drivers'] = async (req, res, user) => {
  if (user.role === 'driver') return json(res, 403, { error: 'غير مسموح' });
  const list = DATA.users.filter((u) => u.role === 'driver').map((u) => ({
    id: u.id, name: u.name, phone: u.phone || '', key: u.driverKey || '',
    trips: DATA.trips.filter((t) => t.driverKey && t.driverKey === u.driverKey && t.status !== 'cancelled').length,
    createdAt: u.createdAt || '',
  }));
  json(res, 200, { drivers: list, canWrite: !!CAN_WRITE[user.role] });
};

api['POST /api/drivers'] = async (req, res, user) => {
  if (!CAN_WRITE[user.role]) return json(res, 403, { error: 'غير مسموح' });
  const b = await readBody(req);
  const name = String(b.name || '').trim().slice(0, 40);
  const phone = String(b.phone || '').trim().slice(0, 24);
  const key = normKey(phone);
  if (!name) return json(res, 400, { error: 'اسم السائق مطلوب' });
  if (!key || key.length < 10) return json(res, 400, { error: 'رقم التليفون غير مكتمل' });
  if (DATA.users.some((u) => u.role === 'driver' && u.driverKey === key)) return json(res, 409, { error: 'في سائق مسجّل بالرقم ده بالفعل' });
  const password = b.password ? String(b.password) : genPassword();
  const u = { id: uid('u'), name, role: 'driver', phone, driverKey: key, pass: hashPassword(password), createdAt: nowISO(), createdBy: user.name };
  DATA.users.push(u);
  await saveData();
  json(res, 201, { driver: { id: u.id, name: u.name, phone: u.phone, key: u.driverKey }, password });
};

api['POST /api/drivers/:id/password'] = async (req, res, user, params) => {
  if (!CAN_WRITE[user.role]) return json(res, 403, { error: 'غير مسموح' });
  const u = DATA.users.find((x) => x.id === params.id && x.role === 'driver');
  if (!u) return json(res, 404, { error: 'السائق غير موجود' });
  const b = await readBody(req);
  const password = b.password ? String(b.password) : genPassword();
  u.pass = hashPassword(password);
  await saveData();
  json(res, 200, { ok: true, password });
};

api['GET /api/push/key'] = async (req, res) => { const v = ensureVapid(); json(res, 200, { key: v ? v.publicKey : null }); };

api['POST /api/push/subscribe'] = async (req, res, user) => {
  const sub = await readBody(req);
  if (!sub || !sub.endpoint) return json(res, 400, { error: 'bad subscription' });
  DATA.subs = DATA.subs.filter((s) => s.endpoint !== sub.endpoint);
  DATA.subs.push(Object.assign({ userId: user.id, user: user.name, at: nowISO() }, sub));
  await saveData();
  json(res, 200, { ok: true });
};

/* ---------------- static ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, pathname) {
  const p = pathname === '/' ? '/index.html' : pathname;
  const file = path.join(PUBLIC, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('no'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('غير موجود'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

/* ---------------- router ---------------- */
const server = http.createServer(async (req, res) => {
  const { pathname } = url.parse(req.url);
  try {
    if (pathname.startsWith('/api/')) {
      const user = sessionUser(req);
      const key = Object.keys(api).find((k) => {
        const [m, p] = k.split(' ');
        if (m !== req.method) return false;
        return new RegExp('^' + p.replace(/:[a-zA-Z]+/g, '([^/]+)') + '$').test(pathname);
      });
      if (!key) return json(res, 404, { error: 'not found' });
      const [, p] = key.split(' ');
      const m = pathname.match(new RegExp('^' + p.replace(/:[a-zA-Z]+/g, '([^/]+)') + '$'));
      const params = {};
      (p.match(/:[a-zA-Z]+/g) || []).forEach((ph, i) => { params[ph.slice(1)] = decodeURIComponent(m[i + 1]); });
      if (key !== 'POST /api/login' && !user) return json(res, 401, { error: 'يجب تسجيل الدخول' });
      const query = Object.fromEntries(new URL(req.url, 'http://x').searchParams.entries());
      return await api[key](req, res, user, params, query);
    }
    serveStatic(req, res, pathname);
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'حدث خطأ في الخادم' });
  }
});

(async function main() {
  await db.init();
  DATA = await db.load();
  server.listen(PORT, () => console.log('ALAMID Drivers on ' + PORT + (db.usingPostgres ? ' (postgres)' : ' (json file)')));
})();
