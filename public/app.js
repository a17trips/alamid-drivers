/* ===== ALAMID Drivers — frontend ===== */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var TYPES = ['بحر', 'مطار', 'جولة', 'أوفر داي', 'تجميعة'];
  var VEHICLES = ['كوستر', 'مكروباص', 'ليموزين', 'اتوبوس'];
  var TYPE_CLASS = { 'بحر': 'sea', 'مطار': 'air', 'جولة': 'tour', 'أوفر داي': 'over', 'تجميعة': 'group' };

  var state = { me: null, trips: [], drivers: [], showAll: false, type: null, vehicle: null, presence: 'فندق', editId: null, from: [], to: [], detailId: null };

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function todayISO() { var d = new Date(); var p = function (x) { return (x < 10 ? '0' : '') + x; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function addDays(n) { var d = new Date(Date.now() + n * 864e5); var p = function (x) { return (x < 10 ? '0' : '') + x; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function fmtDate(iso) {
    try { return new Date(iso + 'T12:00:00').toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }); }
    catch (e) { return iso || ''; }
  }
  function fmtDateTime(iso) {
    try { return new Date(iso).toLocaleString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return iso || ''; }
  }
  function normTime(v) {
    var raw = String(v == null ? '' : v).replace(/[^\d]/g, '');
    if (!raw) return '';
    var h, m;
    if (raw.length <= 2) { h = Number(raw); m = 0; }
    else if (raw.length === 3) { h = Number(raw.slice(0, 1)); m = Number(raw.slice(1)); }
    else { h = Number(raw.slice(0, raw.length - 2)); m = Number(raw.slice(-2)); }
    if (!(h >= 0 && h <= 23) || !(m >= 0 && m <= 59)) return '';
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }
  function toast(msg) {
    var t = $('#toast'); t.firstElementChild.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }
  function openSheet(sel) { var s = $(sel); if (!s) return; s.classList.add('open'); document.body.style.overflow = 'hidden'; }
  function closeSheet(sel) { var s = $(sel); if (s) s.classList.remove('open'); document.body.style.overflow = ''; }

  /* ---------- api ---------- */
  function api(method, path, body) {
    return fetch('/api' + path, {
      method: method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      if (r.status === 401) { showLogin(); throw new Error('auth'); }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || 'تعذّر تنفيذ الطلب');
        return j;
      });
    });
  }

  /* ---------- auth ---------- */
  function showLogin() { $('#loginScreen').classList.add('open'); }
  function hideLogin() { $('#loginScreen').classList.remove('open'); }

  function doLogin() {
    var id = $('#loginEmail').value.trim(), pass = $('#loginPass').value;
    var err = $('#loginErr'); err.classList.remove('show');
    api('POST', '/login', { email: id, password: pass }).then(function (j) {
      state.me = j.me; hideLogin(); renderIdentity(); return refresh();
    }).catch(function (e) {
      err.textContent = e.message === 'auth' ? 'بيانات الدخول غير صحيحة' : (e.message || 'تعذّر الدخول');
      err.classList.add('show');
    });
  }
  function doLogout() {
    api('POST', '/logout').catch(function () {}).then(function () {
      state.me = null; state.trips = []; state.drivers = [];
      closeSheet('#sheetDetail'); closeSheet('#sheetForm'); showLogin();
    });
  }

  function renderIdentity() {
    var me = state.me || {};
    $('#uName').textContent = me.name || '—';
    $('#idChip').title = me.roleLabel || '';
    $('#uAv').textContent = (me.name || '•').trim().charAt(0);
    var isOps = me.role === 'ops';
    $('#opsActions').hidden = !isOps;
    $('#drvActions').hidden = !isOps;
    $('#nav').hidden = me.role === 'driver';
    $('#heroWho').textContent = me.roleLabel || '';
  }

  /* ---------- refresh ---------- */
  function range() {
    if (state.showAll) return { all: '1' };
    if (state.me && state.me.role === 'driver') return { from: todayISO(), to: addDays(60) };
    return { from: addDays(-7), to: addDays(45) };
  }
  function refresh() {
    var r = range();
    var qs = state.showAll ? '?all=1' : ('?from=' + r.from + '&to=' + r.to);
    return api('GET', '/trips' + qs).then(function (j) {
      state.trips = j.trips || [];
      renderTrips();
      if (state.me && state.me.role !== 'driver' && !$('#pageDrivers').hidden) return loadDrivers();
    });
  }
  function loadDrivers() {
    return api('GET', '/drivers').then(function (j) { state.drivers = j.drivers || []; renderDrivers(); }).catch(function () {});
  }

  /* ---------- trips list ---------- */
  function tripsForView() {
    var q = ($('#q').value || '').trim().toLowerCase();
    var list = state.trips.slice();
    if (q) {
      list = list.filter(function (t) {
        return [t.type, t.hotel, t.driverName, t.driver, t.vehicle, t.presence, t.date,
          (t.fromPlaces || []).map(function (p) { return p.name; }).join(' '),
          (t.toPlaces || []).map(function (p) { return p.name; }).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
      });
    }
    return list;
  }
  function tripCard(t) {
    var cn = t.status === 'cancelled';
    var from = (t.fromPlaces || []).map(function (p) { return p.name; }).join('، ');
    var to = (t.toPlaces || []).map(function (p) { return p.name; }).join('، ');
    return '<button class="trip' + (cn ? ' cancelled' : '') + '" data-id="' + esc(t.id) + '">'
      + '<div class="t-time"><b>' + esc(t.time || '--:--') + '</b><span>' + esc(t.vehicle || '') + '</span></div>'
      + '<div class="t-main"><p class="t-hotel">' + esc(t.hotel || t.type || '—') + '</p>'
      + '<div class="t-meta">'
      + (cn ? '<span class="tag cancel">ملغية</span>' : '')
      + '<span class="tag ' + (TYPE_CLASS[t.type] || '') + '">' + esc(t.type || '—') + '</span>'
      + (t.presence ? '<span class="tag">تواجد: ' + esc(t.presence) + ' ' + esc(t.presenceTime || t.time || '') + '</span>' : '')
      + (t.returnTime ? '<span class="tag">عودة ' + esc(t.returnTime) + '</span>' : '')
      + '</div>'
      + '<div class="t-sub">'
      + (from ? '<i>من ' + esc(from) + '</i>' : '')
      + (to ? '<i>إلى ' + esc(to) + '</i>' : '')
      + (t.driverName ? '<i>' + esc(t.driverName) + '</i>' : '')
      + '</div></div></button>';
  }
  function renderTrips() {
    var list = tripsForView();
    var today = todayISO();
    var active = list.filter(function (t) { return t.status !== 'cancelled'; });
    $('#heroCount').innerHTML = list.length + ' <small>تشغيلة</small>';
    $('#heroToday').textContent = active.filter(function (t) { return t.date === today; }).length;
    $('#heroNext').textContent = active.filter(function (t) { return t.date > today; }).length;
    $('#heroCancelled').textContent = list.filter(function (t) { return t.status === 'cancelled'; }).length;
    $('#heroPeriod').textContent = state.showAll ? 'كل التواريخ' : (state.me && state.me.role === 'driver' ? 'اليوم والتشغيلات القادمة' : 'آخر أسبوع والقادم');

    var groups = {};
    list.forEach(function (t) { (groups[t.date] = groups[t.date] || []).push(t); });
    var dates = Object.keys(groups);
    var upcoming = dates.filter(function (d) { return d >= today; }).sort();
    var past = dates.filter(function (d) { return d < today; }).sort().reverse();
    var order = upcoming.concat(past);

    var html = '';
    order.forEach(function (d) {
      var arr = groups[d].slice().sort(function (a, b) { return (a.time || '').localeCompare(b.time || ''); });
      html += '<section class="day"><div class="day-head"><div class="day-top">'
        + '<div class="day-date"><b>' + esc(fmtDate(d)) + '</b><span>' + esc(d) + '</span></div>'
        + (d === today ? '<span class="today-pill">اليوم</span>' : '')
        + '</div></div>' + arr.map(tripCard).join('') + '</section>';
    });
    $('#days').innerHTML = html || '<div class="empty"><h3>لا توجد تشغيلات</h3><p>' + (state.me && state.me.role === 'driver' ? 'لا توجد تشغيلات مسجّلة على رقمك حتى الآن.' : 'أضف أول تشغيلة من الزر أعلى الصفحة.') + '</p></div>';
    $$('#days .trip').forEach(function (b) { b.onclick = function () { openDetail(b.dataset.id); }; });
  }

  /* ---------- drivers list ---------- */
  function renderDrivers() {
    var canWrite = state.me && state.me.role === 'ops';
    var html = state.drivers.map(function (d) {
      return '<div class="card" style="display:flex;align-items:center;gap:12px">'
        + '<div class="u-av" style="width:38px;height:38px;font-size:15px">' + esc((d.name || '•').charAt(0)) + '</div>'
        + '<div style="flex:1;min-width:0"><b style="display:block;font-size:14px">' + esc(d.name) + '</b>'
        + '<span class="hint" style="margin:0" dir="ltr">' + esc(d.phone) + '</span></div>'
        + '<span class="tag">' + d.trips + ' تشغيلة</span>'
        + (canWrite ? '<button class="btn btn-ghost" data-pass="' + esc(d.id) + '" data-name="' + esc(d.name) + '" style="padding:8px 10px;font-size:12px">كلمة مرور جديدة</button>' : '')
        + '</div>';
    }).join('');
    $('#driversList').innerHTML = html || '<div class="empty"><h3>لا يوجد سائقون</h3><p>أنشئ حساب أول سائق من الزر أعلى الصفحة.</p></div>';
    $$('#driversList [data-pass]').forEach(function (b) {
      b.onclick = function () {
        if (!confirm('إنشاء كلمة مرور جديدة لـ ' + b.dataset.name + '؟ الكلمة القديمة ستتوقف.')) return;
        api('POST', '/drivers/' + b.dataset.pass + '/password', {}).then(function (r) {
          showPassword(b.dataset.name, r.password);
        }).catch(function (e) { toast(e.message); });
      };
    });
  }

  /* ---------- password once ---------- */
  function showPassword(name, pass) {
    $('#passWho').textContent = name;
    $('#passValue').textContent = pass;
    $('#sheetPass').dataset.pass = pass;
    openSheet('#sheetPass');
  }

  /* ---------- form ---------- */
  function renderChips() {
    $('#vehicleChips').innerHTML = VEHICLES.map(function (v) {
      return '<button type="button" class="chip' + (state.vehicle === v ? ' on' : '') + '" data-veh="' + esc(v) + '">' + esc(v) + '</button>';
    }).join('');
    $$('#vehicleChips .chip').forEach(function (c) { c.onclick = function () { state.vehicle = c.dataset.veh; renderChips(); }; });
    $$('#segType .seg-btn').forEach(function (b) { b.classList.toggle('on', b.dataset.type === state.type); });
    $$('#presenceChips .chip').forEach(function (b) { b.classList.toggle('on', b.dataset.presence === state.presence); });
    var isRep = state.presence === 'مندوب';
    $('#presenceTimeWrap').hidden = !isRep;
    if (!isRep) $('#fPresenceTime').value = '';
    $('#presenceHint').textContent = isRep
      ? 'اكتب وقت التواجد بنظام 24 ساعة، مثال 11:30 — مطلوب قبل الحفظ.'
      : 'وقت التواجد هو وقت الذهاب نفسه: ' + (normTime($('#fTime').value) || '—');
    renderPlaces();
  }
  function renderPlaces() {
    var chip = function (name, i, kind) {
      return '<span class="from-chip">' + esc(name) + '<button type="button" data-kind="' + kind + '" data-i="' + i + '">✕</button></span>';
    };
    $('#fromChips').innerHTML = state.from.map(function (p, i) { return chip(p.name, i, 'from'); }).join('');
    $('#toChips').innerHTML = state.to.map(function (p, i) { return chip(p.name, i, 'to'); }).join('');
    $$('#fromChips button, #toChips button').forEach(function (b) {
      b.onclick = function () {
        var arr = b.dataset.kind === 'from' ? state.from : state.to;
        arr.splice(Number(b.dataset.i), 1);
        renderPlaces();
      };
    });
  }
  function addPlace(kind, value) {
    var name = String(value || '').trim();
    if (!name) return;
    var arr = kind === 'from' ? state.from : state.to;
    if (arr.length >= 12) { toast('الحد الأقصى ١٢ مكانًا'); return; }
    arr.push({ name: name });
    if (kind === 'from') $('#fFrom').value = ''; else $('#fTo').value = '';
    renderPlaces();
  }

  function openForm(trip) {
    state.editId = trip ? trip.id : null;
    state.type = trip ? trip.type : null;
    state.vehicle = trip ? trip.vehicle : null;
    state.presence = (trip && trip.presence) || 'فندق';
    state.from = trip && trip.fromPlaces ? trip.fromPlaces.slice() : [];
    state.to = trip && trip.toPlaces ? trip.toPlaces.slice() : [];
    $('#formTitle').textContent = trip ? 'تعديل التشغيلة' : 'تشغيلة جديدة';
    $('#btnSave').textContent = trip ? 'حفظ التعديل' : 'حفظ التشغيلة';
    $('#fDate').value = trip ? (trip.date || todayISO()) : todayISO();
    $('#fTime').value = trip ? (trip.time || '') : '';
    $('#fReturnTime').value = trip ? (trip.returnTime || '') : '';
    $('#fPresenceTime').value = trip && trip.presence === 'مندوب' ? (trip.presenceTime || '') : '';
    $('#fHotel').value = trip ? (trip.hotel || '') : '';
    $('#fDriverName').value = trip ? (trip.driverName || '') : '';
    $('#fDriver').value = trip ? (trip.driver || '') : '';
    $('#fFrom').value = ''; $('#fTo').value = '';
    renderChips();
    openSheet('#sheetForm');
  }

  function saveForm() {
    var body = {
      date: $('#fDate').value,
      time: normTime($('#fTime').value),
      returnTime: normTime($('#fReturnTime').value),
      type: state.type,
      hotel: $('#fHotel').value.trim(),
      vehicle: state.vehicle,
      fromPlaces: state.from.map(function (p) { return { name: p.name }; }),
      toPlaces: state.to.map(function (p) { return { name: p.name }; }),
      driverName: $('#fDriverName').value.trim(),
      driver: $('#fDriver').value.trim(),
      presence: state.presence,
      presenceTime: state.presence === 'مندوب' ? normTime($('#fPresenceTime').value) : normTime($('#fTime').value)
    };
    var missing = [];
    if (!body.date) missing.push('التاريخ');
    if (!body.time) missing.push('وقت الذهاب');
    if (!body.type) missing.push('اسم الرحلة');
    if (!body.hotel) missing.push('الفندق');
    if (!body.vehicle) missing.push('نوع العربية');
    if (!body.fromPlaces.length) missing.push('من');
    if (!body.toPlaces.length) missing.push('إلى');
    if (body.presence === 'مندوب' && !body.presenceTime) missing.push('وقت التواجد');
    if (missing.length) { toast('ناقص: ' + missing.join('، ')); return; }
    var req = state.editId ? api('PATCH', '/trips/' + state.editId, body) : api('POST', '/trips', body);
    req.then(function () {
      closeSheet('#sheetForm'); state.editId = null;
      return refresh();
    }).then(function () { toast('تم الحفظ'); }).catch(function (e) { toast(e.message); });
  }

  /* ---------- detail ---------- */
  function openDetail(id) {
    var t = state.trips.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    state.detailId = id;
    var cn = t.status === 'cancelled';
    var row = function (k, v) { return '<div class="dl"><span>' + esc(k) + '</span><b>' + v + '</b></div>'; };
    var from = (t.fromPlaces || []).map(function (p) { return p.name; }).join('، ');
    var to = (t.toPlaces || []).map(function (p) { return p.name; }).join('، ');
    var rows = row('التاريخ', esc(fmtDate(t.date)) + ' · ' + esc(t.date))
      + row('وقت الذهاب', esc(t.time || '—'))
      + (t.returnTime ? row('وقت العودة', esc(t.returnTime)) : '')
      + row('اسم الرحلة', esc(t.type || '—'))
      + (t.presence ? row('التواجد', esc(t.presence) + ' · ' + esc(t.presenceTime || t.time || '')) : '')
      + row('الفندق', esc(t.hotel || '—'))
      + (from ? row('من', esc(from)) : '')
      + (to ? row('إلى', esc(to)) : '')
      + row('نوع العربية', esc(t.vehicle || '—'))
      + row('اسم السائق', esc(t.driverName || '—'))
      + row('رقم السائق', t.driver ? '<a href="tel:' + esc(t.driver) + '" style="color:var(--brand);text-decoration:none">' + esc(t.driver) + '</a>' : '—');
    var hist = (t.history || []).slice().reverse().map(function (e) {
      var what;
      if (e.act === 'create') what = 'أُضيفت التشغيلة';
      else if (e.act === 'cancel') what = 'أُلغيت التشغيلة';
      else what = 'عُدّل: ' + ((e.fields && e.fields.length) ? e.fields.join('، ') : '—');
      return '<div class="hist-row' + (e.act === 'create' ? ' dim' : '') + '"><span class="hist-dot"></span><div class="hist-b"><b>' + esc(what) + '</b><span>' + esc(fmtDateTime(e.at)) + ' · ' + esc(e.by || '') + '</span></div></div>';
    }).join('');
    $('#detailBody').innerHTML =
      (cn ? '<div class="cancel-banner">هذه التشغيلة ملغية — ' + esc(t.cancelledBy || '') + ' · ' + esc(fmtDateTime(t.cancelledAt)) + '</div>' : '')
      + '<div class="detail-hero"><h3>' + esc(t.hotel || t.type || '—') + '</h3>'
      + '<p>' + esc(fmtDate(t.date)) + ' · ' + esc(t.time || '') + (t.returnTime ? ' ← ' + esc(t.returnTime) : '') + ' · ' + esc(t.type || '') + '</p></div>'
      + '<div class="card" style="padding:4px 14px">' + rows + '</div>'
      + '<div class="card"><p class="card-t">سجل التعديلات</p><div class="hist">' + (hist || '<p class="hint" style="margin:0">لا توجد تعديلات بعد.</p>') + '</div></div>';
    var canWrite = state.me && state.me.role === 'ops';
    $('#detailFoot').innerHTML = canWrite
      ? '<button class="btn btn-soft" id="btnEdit" style="flex:1">تعديل</button>'
        + '<button class="btn btn-ghost" id="btnWa" style="flex:0 0 auto">واتساب</button>'
        + '<button class="btn btn-ghost" id="btnCancelTrip" style="flex:0 0 auto;color:#b91c1c;border-color:#fecaca">' + (cn ? 'إرجاع' : 'إلغاء') + '</button>'
      : '<p class="hint" style="margin:0;text-align:center;width:100%">عرض فقط</p>';
    var be = $('#btnEdit'); if (be) be.onclick = function () { closeSheet('#sheetDetail'); setTimeout(function () { openForm(t); }, 180); };
    var bw = $('#btnWa'); if (bw) bw.onclick = function () { sendWhatsApp(t); };
    var bc = $('#btnCancelTrip');
    if (bc) bc.onclick = function () {
      if (!cn && !confirm('هل تريد إلغاء هذه التشغيلة؟ ستبقى ظاهرة ومعلّمة «ملغية».')) return;
      api('POST', '/trips/' + t.id + (cn ? '/restore' : '/cancel')).then(function () {
        closeSheet('#sheetDetail'); return refresh();
      }).then(function () { toast(cn ? 'رجعت التشغيلة' : 'أُلغيت التشغيلة'); }).catch(function (e) { toast(e.message); });
    };
    openSheet('#sheetDetail');
  }

  /* ---------- whatsapp ---------- */
  function waIntl(raw) {
    var d = String(raw == null ? '' : raw).replace(/[^\d+]/g, '').replace(/\+/g, '');
    if (d.indexOf('00') === 0) d = d.slice(2);
    if (/^0\d{10}$/.test(d)) return '20' + d.slice(1);
    if (/^1\d{9}$/.test(d)) return '20' + d;
    return d;
  }
  function waText(t) {
    var from = (t.fromPlaces || []).map(function (p) { return p.name; }).join('، ');
    var to = (t.toPlaces || []).map(function (p) { return p.name; }).join('، ');
    var lines = ['تشغيلة ALAMID Travel'];
    lines.push('التاريخ: ' + fmtDate(t.date) + (t.date ? ' ' + String(t.date).slice(0, 4) : ''));
    lines.push('اسم الرحلة: ' + (t.type || '—'));
    lines.push('من: ' + (from || '—'));
    lines.push('إلى: ' + (to || '—'));
    if (t.time) lines.push('وقت الذهاب: ' + t.time);
    if (t.returnTime) lines.push('وقت العودة: ' + t.returnTime);
    if (t.presence) lines.push('التواجد: ' + t.presence + ' ' + (t.presenceTime || t.time || ''));
    if (t.vehicle) lines.push('نوع العربية: ' + t.vehicle);
    if (t.driverName) lines.push('السائق: ' + t.driverName);
    lines.push(''); lines.push('ALAMID Travel');
    return lines.join('\n');
  }
  function sendWhatsApp(t) {
    var intl = waIntl(t.driver);
    if (!/^\d{10,15}$/.test(intl)) { toast('رقم السائق غير مكتمل — عدّله أولًا'); return; }
    window.open('https://wa.me/' + intl + '?text=' + encodeURIComponent(waText(t)), '_blank', 'noopener');
  }

  /* ---------- push ---------- */
  function urlBase64(s) {
    var p = '='.repeat((4 - s.length % 4) % 4);
    var b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'));
    var arr = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) arr[i] = b.charCodeAt(i);
    return arr;
  }
  function subscribePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { toast('هذا الهاتف لا يدعم الإشعارات'); return; }
    api('GET', '/push/key').then(function (k) {
      if (!k.key) { toast('الإشعارات غير مهيّأة على الخادم'); return; }
      return navigator.serviceWorker.register('/sw.js').then(function () { return navigator.serviceWorker.ready; })
        .then(function (reg) { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64(k.key) }); })
        .then(function (sub) { return api('POST', '/push/subscribe', sub.toJSON ? sub.toJSON() : sub); })
        .then(function () { toast('تم تشغيل الإشعارات على هذا الهاتف'); });
    }).catch(function () { toast('تعذّر تشغيل الإشعارات'); });
  }

  /* ---------- wiring ---------- */
  function wire() {
    $('#loginBtn').onclick = doLogin;
    $('#loginPass').addEventListener('keydown', function (e) { if (e.key === 'Enter') doLogin(); });
    $('#btnPush').onclick = subscribePush;
    $('#idChip').onclick = function () { if (confirm('تسجيل الخروج؟')) doLogout(); };
    $('#btnAdd').onclick = function () { openForm(null); };
    $('#btnShowAll').onclick = function () { state.showAll = !state.showAll; $('#btnShowAll').textContent = state.showAll ? 'آخر أسبوع والقادم' : 'كل التواريخ'; refresh(); };
    $('#q').addEventListener('input', renderTrips);
    $('#btnAddDriver').onclick = function () { $('#dName').value = ''; $('#dPhone').value = ''; $('#dErr').classList.remove('show'); openSheet('#sheetDriver'); };
    $('#btnSaveDriver').onclick = function () {
      var name = $('#dName').value.trim(), phone = $('#dPhone').value.trim();
      if (!name || !phone) { $('#dErr').textContent = 'الاسم والرقم مطلوبان'; $('#dErr').classList.add('show'); return; }
      api('POST', '/drivers', { name: name, phone: phone }).then(function (r) {
        closeSheet('#sheetDriver');
        loadDrivers();
        showPassword(r.driver.name, r.password);
      }).catch(function (e) { $('#dErr').textContent = e.message; $('#dErr').classList.add('show'); });
    };
    $('#btnCopyPass').onclick = function () {
      var v = $('#sheetPass').dataset.pass || '';
      var done = function () { toast('تم النسخ'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(done).catch(function () { toast('تعذّر النسخ'); });
      else toast('تعذّر النسخ على هذا المتصفح');
    };
    $('#btnPassDone').onclick = function () { closeSheet('#sheetPass'); };
    $$('[data-close]').forEach(function (el) { el.addEventListener('click', function () { var s = el.closest('.sheet'); if (s) closeSheet('#' + s.id); }); });
    $$('.nav-btn').forEach(function (b) {
      b.onclick = function () {
        var p = b.dataset.page;
        $('#pageTrips').hidden = p !== 'trips';
        $('#pageDrivers').hidden = p !== 'drivers';
        $$('.nav-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
        if (p === 'drivers') loadDrivers();
        window.scrollTo({ top: 0 });
      };
    });
    $('#segType').addEventListener('click', function (e) {
      var b = e.target.closest('.seg-btn'); if (!b) return;
      state.type = b.dataset.type; renderChips();
    });
    $('#presenceChips').addEventListener('click', function (e) {
      var b = e.target.closest('.chip'); if (!b) return;
      state.presence = b.dataset.presence; renderChips();
    });
    $('#fTime').addEventListener('input', function () { if (state.presence === 'فندق') renderChips(); });
    $('#fTime').addEventListener('blur', function () {
      var v = normTime($('#fTime').value);
      if ($('#fTime').value.trim() && !v) { toast('الوقت بنظام 24 ساعة، مثال 07:30'); $('#fTime').value = ''; return; }
      $('#fTime').value = v; renderChips();
    });
    ['#fReturnTime', '#fPresenceTime'].forEach(function (sel) {
      $(sel).addEventListener('blur', function () {
        var v = normTime($(sel).value);
        if ($(sel).value.trim() && !v) { toast('الوقت بنظام 24 ساعة، مثال 11:30'); $(sel).value = ''; return; }
        $(sel).value = v;
      });
    });
    $('#btnAddFrom').onclick = function () { addPlace('from', $('#fFrom').value); };
    $('#btnAddTo').onclick = function () { addPlace('to', $('#fTo').value); };
    $('#fFrom').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addPlace('from', $('#fFrom').value); } });
    $('#fTo').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addPlace('to', $('#fTo').value); } });
    $('#btnSave').onclick = saveForm;
  }

  /* ---------- boot ---------- */
  wire();
  api('GET', '/me').then(function (me) {
    state.me = me; hideLogin(); renderIdentity(); return refresh();
  }).catch(function () { showLogin(); });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data && e.data.type === 'a17-alert') { refresh(); }
    });
  }
})();
