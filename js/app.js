(() => {
'use strict';
/* ===================== setup & helpers ===================== */
const cfg = window.NIAMCHAT_CONFIG || {};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LV = { owner: 4, creator: 3, admin: 2, normal: 1 };
const BADGE = { owner: '👑', creator: '💎', admin: '🛡️', normal: '' };
const THEMES = [['midnight', '🌌', 'Midnight Purple'], ['sakura', '🌸', 'Sakura Pink'], ['ocean', '🌊', 'Ocean Blue'], ['amoled', '🌑', 'AMOLED Dark'], ['crimson', '🔥', 'Crimson Red'], ['arctic', '🤍', 'Arctic White']];
const ICON = { public: '🌍', admin: '🛡️', creator: '💎' };
const S = { me: null, dir: new Map(), rooms: [], room: null, view: 'welcome', msgs: [], unread: {}, polls: new Map(), votes: new Map(), cp: null, booted: false, ch: null, tm: null };

const H = (window.NiamHooks = window.NiamHooks || {});   // optional add-ons (js/images.js) plug in here
if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes('YOUR-')) {
  document.body.innerHTML = '<p style="padding:2rem;font-family:sans-serif;color:#fff">Open <b>js/config.js</b> and paste your Supabase URL and anon key.</p>';
  return;
}
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
async function rpc(fn, args) { const { data, error } = await sb.rpc(fn, args || {}); if (error) throw new Error(error.message); return data; }
async function q(promise) { const { data, error } = await promise; if (error) throw new Error(error.message); return data; }
const safe = fn => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(e.message || String(e), 'err'); } };
const myLvl = () => (S.me ? (S.me.banned ? 0 : LV[S.me.eff_rank]) : 0);
const user = id => S.dir.get(id) || { id, username: 'Unknown', rank: 'normal' };
const fmtT = ts => { const d = new Date(ts), n = new Date(); const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === n.toDateString() ? t : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + t; };
const fmtD = ts => new Date(ts).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
const fmtDur = s => s == null ? 'permanent' : s >= 86400 ? `${+(s / 86400).toFixed(1)} day(s)` : s >= 3600 ? `${+(s / 3600).toFixed(1)} hour(s)` : `${Math.round(s / 60)} minute(s)`;
const linkify = t => t.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
function toast(msg, type) { const d = document.createElement('div'); d.className = 'toast-i glass ' + (type || ''); d.textContent = msg; $('#toasts').append(d); setTimeout(() => d.remove(), 5200); }
function showScreen(n) { $('#entry').classList.toggle('hidden', n !== 'entry'); $('#ban').classList.toggle('hidden', n !== 'ban'); $('#app').classList.toggle('hidden', n !== 'app'); }
function nameHTML(u) {
  const label = u.rank === 'owner' ? 'Niam | Owner' : u.username;
  return `<a class="nm ${u.rank}" data-user="${u.id}">${BADGE[u.rank] ? `<span class="bdg">${BADGE[u.rank]}</span>` : ''}${esc(label)}</a>`;
}
const avInner = u => u.avatar_path
  ? `<img class="av-img" src="${cfg.SUPABASE_URL}/storage/v1/object/public/avatars/${encodeURI(u.avatar_path)}" alt="" loading="lazy">`
  : (u.rank === 'owner' ? '👑' : esc((u.username || '?')[0].toUpperCase()));
const avHTML = (u, cls = '') => `<div class="av ${u.rank === 'owner' ? 'owner' : ''} ${cls}">${avInner(u)}${u.online != null ? `<i class="dot ${u.online ? 'on' : ''}"></i>` : ''}</div>`;

/* ===================== modal & dialog ===================== */
function openModal(title, html, cls = '') {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal glass ${cls}"><div class="row"><h3>${title}</h3><button class="btn ghost sm x" data-close aria-label="Close">✕</button></div><div class="mbody">${html}</div></div>`;
  const close = () => bg.remove();
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  $('[data-close]', bg).onclick = close;
  document.body.append(bg);
  return { el: bg, body: $('.mbody', bg), close };
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const m = $$('.modal-bg').pop(); if (m) m.remove(); } });

function fieldHTML(f) {
  const req = f.required ? 'required' : '';
  if (f.type === 'select') return `<label>${esc(f.label)}<select name="${f.name}">${f.options.map(o => `<option value="${esc(o[0])}">${esc(o[1])}</option>`).join('')}</select></label>`;
  if (f.type === 'textarea') return `<label>${esc(f.label)}<textarea name="${f.name}" rows="3" ${req} placeholder="${esc(f.ph || '')}"></textarea></label>`;
  if (f.type === 'duration') return `<label>${esc(f.label)}${f.hint ? ` <i>(${esc(f.hint)})</i>` : ''}<div class="dur"><input type="number" name="${f.name}_n" min="1" value="${f.def || 10}"><select name="${f.name}_u"><option value="60">minutes</option><option value="3600">hours</option><option value="86400">days</option></select></div></label>${f.perm ? `<label class="chk"><input type="checkbox" name="${f.name}_perm"> ${esc(f.permLabel || 'Permanent')}</label>` : ''}`;
  return `<label>${esc(f.label)}<input name="${f.name}" ${req} placeholder="${esc(f.ph || '')}" autocomplete="off"></label>`;
}
function dialog({ title, text = '', fields = [], ok = 'Confirm', danger = false }) {
  return new Promise(resolve => {
    const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.style.zIndex = 70;
    bg.innerHTML = `<form class="modal glass sm"><h3>${esc(title)}</h3>${text ? `<p class="muted" style="margin-bottom:.8rem">${esc(text)}</p>` : ''}${fields.map(fieldHTML).join('')}<div class="row end"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button></div></form>`;
    const form = $('form', bg), okb = $('[data-ok]', bg);
    const valid = () => { okb.disabled = fields.some(f => f.required && !(form.elements[f.name]?.value || '').trim()); };
    form.addEventListener('input', valid); valid();
    const done = v => { bg.remove(); resolve(v); };
    $('[data-x]', bg).onclick = () => done(null);
    bg.addEventListener('mousedown', e => { if (e.target === bg) done(null); });
    form.onsubmit = e => {
      e.preventDefault();
      const out = {};
      for (const f of fields) {
        if (f.type === 'duration') {
          const perm = form.elements[f.name + '_perm']?.checked;
          const secs = Math.round(+form.elements[f.name + '_n'].value * +form.elements[f.name + '_u'].value);
          if (!perm && f.max && secs > f.max) return toast(`Maximum is ${fmtDur(f.max)}`, 'err');
          out[f.name] = perm ? null : secs;
        } else out[f.name] = (form.elements[f.name].value || '').trim();
      }
      done(out);
    };
    document.body.append(bg); (form.querySelector('input,textarea,select') || okb).focus();
  });
}

/* ===================== background FX (per theme) ===================== */
const FX = (() => {
  const cv = $('#fx'), ctx = cv.getContext('2d'), reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let mode = 'midnight', P = [], W = 0, H = 0, shoot = null, raf = 0;
  const N = { midnight: 130, sakura: 34, ocean: 38, amoled: 45, crimson: 55, arctic: 70 };
  const rs = () => { W = cv.width = innerWidth; H = cv.height = innerHeight; };
  const mk = any => ({ x: Math.random() * W, y: any ? Math.random() * H : (mode === 'ocean' || mode === 'crimson' ? H + 20 : -20), s: Math.random() * 2 + .6, t: Math.random() * 6.28, r: Math.random() * 6.28, v: Math.random() * .6 + .3 });
  function init() { P = Array.from({ length: N[mode] }, () => mk(true)); }
  function col() { return getComputedStyle(document.documentElement).getPropertyValue('--fx').trim() || '#fff'; }
  function frame() {
    ctx.clearRect(0, 0, W, H); const c = col(); ctx.fillStyle = c; ctx.strokeStyle = c;
    for (const p of P) {
      if (!reduce) { p.t += .03; p.r += .02; }
      if (mode === 'midnight' || mode === 'amoled') { ctx.globalAlpha = (mode === 'amoled' ? .35 : .35) + .55 * Math.abs(Math.sin(p.t)); ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (mode === 'amoled' ? .6 : .8), 0, 6.28); ctx.fill(); }
      else if (mode === 'sakura') { if (!reduce) { p.y += p.v * 1.2; p.x += Math.sin(p.t) * .8; } ctx.globalAlpha = .8; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.beginPath(); ctx.ellipse(0, 0, p.s * 3.2, p.s * 1.7, 0, 0, 6.28); ctx.fill(); ctx.restore(); if (p.y > H + 20) Object.assign(p, mk(false)); }
      else if (mode === 'ocean') { if (!reduce) { p.y -= p.v * 1.1; p.x += Math.sin(p.t) * .4; } ctx.globalAlpha = .55; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(p.x, p.y, p.s * 3.5, 0, 6.28); ctx.stroke(); if (p.y < -20) Object.assign(p, mk(false)); }
      else if (mode === 'crimson') { if (!reduce) { p.y -= p.v * 1.4; p.x += Math.sin(p.t) * .5; } ctx.globalAlpha = .7; ctx.shadowColor = c; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(p.x, p.y, p.s * .9, 0, 6.28); ctx.fill(); ctx.shadowBlur = 0; if (p.y < -20) Object.assign(p, mk(false)); }
      else { if (!reduce) { p.y += p.v; p.x += Math.sin(p.t) * .5; } ctx.globalAlpha = .85; ctx.beginPath(); ctx.arc(p.x, p.y, p.s * 1.3, 0, 6.28); ctx.fill(); if (p.y > H + 10) Object.assign(p, mk(false)); }
    }
    if (mode === 'midnight' && !reduce) {   // occasional shooting star
      if (!shoot && Math.random() < .004) shoot = { x: Math.random() * W, y: Math.random() * H * .4, l: 0 };
      if (shoot) { ctx.globalAlpha = 1 - shoot.l / 60; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(shoot.x, shoot.y); ctx.lineTo(shoot.x - 90, shoot.y - 40); ctx.stroke(); shoot.x += 14; shoot.y += 6; if (++shoot.l > 60) shoot = null; }
    }
    ctx.globalAlpha = 1;
    if (!reduce) raf = requestAnimationFrame(frame);
  }
  addEventListener('resize', () => { const ow = W, oh = H; rs(); P.forEach(p => { p.x *= W / ow; p.y *= H / oh; }); if (reduce) frame(); });
  rs(); init(); frame();
  return { set(m) { if (m === mode && P.length) return; mode = m; cancelAnimationFrame(raf); init(); frame(); } };
})();
function setFavicon(t) {
  const c = { midnight: ['#c084fc', '#6d28d9'], sakura: ['#f9a8d4', '#db2777'], ocean: ['#67e8f9', '#0e7490'], amoled: ['#fafafa', '#8a8a8a'], crimson: ['#ff5c7a', '#9f1239'], arctic: ['#93c5fd', '#2563eb'] }[t] || ['#c084fc', '#6d28d9'];
  const ink = t === 'amoled' ? '#000' : '#fff', n = t === 'amoled' ? '#fff' : c[1];
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${c[0]}'/><stop offset='1' stop-color='${c[1]}'/></linearGradient></defs><rect width='64' height='64' rx='16' fill='url(#g)'/><rect x='10' y='13' width='44' height='31' rx='9' fill='${ink}'/><path d='M20 43v11l12-11z' fill='${ink}'/><path d='M23 37V21l18 16V21' fill='none' stroke='${n}' stroke-width='4.5' stroke-linecap='round' stroke-linejoin='round'/></svg>`;
  const l = document.getElementById('fav'); if (l) l.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
}
function applyTheme(t) { if (!THEMES.find(x => x[0] === t)) t = 'midnight'; document.documentElement.dataset.theme = t; localStorage.setItem('niam-theme', t); setFavicon(t); setTimeout(() => FX.set(t), 30); }
applyTheme(localStorage.getItem('niam-theme') || 'midnight');

/* ===================== boot & entry ===================== */
async function getMe() { return rpc('get_me'); }
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (session) { try { const me = await getMe(); if (me) { S.me = me; return enter(); } } catch (e) { console.warn(e); } }
  showScreen('entry');
}
$('#entry-form').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('#in-name').value.trim(), err = $('#entry-err'), btn = $('#in-go'); err.textContent = '';
  const isOwner = name.toLowerCase() === 'doneman123', pass = $('#in-pass');
  if (isOwner && pass.classList.contains('hidden')) { pass.classList.remove('hidden'); pass.focus(); err.textContent = 'Owner recognised — enter your passphrase.'; return; }
  btn.disabled = true;
  try {
    let { data: { session } } = await sb.auth.getSession();
    if (!session) { const r = await sb.auth.signInAnonymously(); if (r.error) throw new Error(r.error.message + ' (enable Anonymous sign-ins in Supabase)'); }
    S.me = await rpc('join_chat', { p_username: name, p_passphrase: isOwner ? pass.value : null });
    if (!S.me) throw new Error('Could not load your profile. Please try again.');
    $('#entry').classList.add('out'); setTimeout(() => { $('#entry').classList.remove('out'); enter(); }, 450);
  } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
});

async function enter() {
  applyTheme(S.me.theme);
  S.rooms = await q(sb.from('rooms').select('*').order('min_level'));
  await loadDir(); subscribe(); applyMe();
  setInterval(safe(async () => { await refreshMe(); await loadDir(); if (S.view === 'dir') renderDir(); }), 30000);
  setInterval(tick, 1000);
  if (H.onEnter) H.onEnter().catch(console.error);
}
// Key of the fields that matter for rank / mute / ban state (ignores last_seen and message_count)
const PK = m => [m.rank, m.prev_rank, m.username, m.ban_type, m.ban_reason, ...['rank_expires_at', 'staff_suspended_until', 'mute_until', 'ban_until'].map(k => m[k] ? Date.parse(m[k]) : 0)].join('|');
async function refreshMe() {
  const me = await getMe(); if (!me) return;
  const changed = !S.me || PK(me) !== PK(S.me) || me.banned !== S.me.banned || me.muted !== S.me.muted || me.eff_rank !== S.me.eff_rank;
  S.me = me; if (changed) applyMe();
}
const onSelf = async p => { if (p.new && S.me && PK(p.new) !== PK(S.me)) await refreshMe(); };
function applyMe() {
  if (S.me.banned) { showScreen('ban'); renderBan(); }
  else {
    showScreen('app');
    if (!S.booted) { S.booted = true; initApp(); } else { renderLeft(); renderTop(); renderRight(); if (S.view === 'room') paintRoom(true); }
  }
  clearTimeout(S.tm);
  const now = Date.now(), ts = ['mute_until', 'ban_until', 'rank_expires_at', 'staff_suspended_until'].map(k => S.me[k] && new Date(S.me[k]).getTime()).filter(t => t > now);
  if (ts.length) S.tm = setTimeout(safe(refreshMe), Math.min(Math.min(...ts) - now + 800, 2e9));
  showNotices();
}
async function loadDir() { const rows = await q(sb.from('public_profiles').select('*')); S.dir = new Map(rows.map(r => [r.id, r])); }
const ensureUser = async id => { if (id && !S.dir.has(id)) await loadDir(); };

/* ===================== ban screens ===================== */
function renderBan() {
  const m = S.me, perm = m.ban_type === 'perm';
  const el = $('#ban'); el.className = 'screen' + (perm ? '' : ' temp');
  el.innerHTML = `<div class="ban-card"><div class="caution">🚨</div><h1>You have been ${perm ? 'permanently' : 'temporarily'} banned from NiamChat by Niam.</h1>
    <div class="reason"><b>Reason</b><p>${esc(m.ban_reason || 'No reason provided')}</p></div>
    ${perm ? '' : '<div class="cd" id="cd"></div><p class="muted">Access returns automatically when the timer ends.</p>'}
    <button class="btn glow" id="ban-contact" style="margin-top:1rem">Contact Niam</button></div>`;
  $('#ban-contact').onclick = () => { const mo = openModal('Contact Niam — appeals', '<div id="cpane" class="cpane"></div>'); contactPane($('#cpane', mo.el), S.me.id); };
  tick();
}
function tick() {
  if (S.me?.banned && S.me.ban_type === 'temp') {
    const ms = new Date(S.me.ban_until) - Date.now();
    if (ms <= 0) return void refreshMe();
    const s = Math.floor(ms / 1000), cd = $('#cd');
    if (cd) cd.innerHTML = [['Days', Math.floor(s / 86400)], ['Hours', Math.floor(s % 86400 / 3600)], ['Minutes', Math.floor(s % 3600 / 60)], ['Seconds', s % 60]].map(([l, v]) => `<div><b>${v}</b>${l}</div>`).join('');
  }
  if (S.view === 'room') paintComposerState();
}

/* ===================== app shell ===================== */
function initApp() {
  const app = $('#app');
  $('#scrim').onclick = () => app.classList.remove('left-open', 'right-open');
  renderLeft(); renderTop(); renderRight(); go('welcome');
}
function renderLeft() {
  if (!S.me) return;
  const lv = myLvl(), rooms = S.rooms.filter(r => lv >= r.min_level), rk = S.me.eff_rank;
  $('#left').innerHTML = `<div class="brand">NiamChat</div>
    <div class="search"><input id="usearch" placeholder="Search users…" autocomplete="off"><div id="sres" class="sres glass hidden"></div></div>
    <h6>Chats</h6>${rooms.map(r => `<button class="nav ${S.view === 'room' && S.room === r.id ? 'on' : ''}" data-go="room" data-id="${r.id}">${ICON[r.id] || '💬'}<span>${esc(r.name)}</span>${r.locked ? '🔒' : ''}<b class="ub ${S.unread[r.id] ? '' : 'hidden'}">${S.unread[r.id] || ''}</b></button>`).join('')}
    <h6>People</h6><button class="nav ${S.view === 'dir' ? 'on' : ''}" data-go="dir">📖<span>User Directory</span></button>
    <h6>Help</h6><button class="nav ${S.view === 'contact' ? 'on' : ''}" data-go="contact">📨<span>${lv === 4 ? 'Inbox (Contact Niam)' : 'Contact Niam'}</span></button>
    ${lv >= 2 ? `<h6>Staff</h6><button class="nav" data-go="panel">${BADGE[rk]}<span>${{ owner: 'Owner Panel', creator: 'Creator Panel', admin: 'Admin Panel' }[rk]}</span></button>` : ''}`;
  const inp = $('#usearch');
  inp.oninput = () => {
    const v = inp.value.trim().toLowerCase(), box = $('#sres');
    if (!v) return box.classList.add('hidden');
    const hits = [...S.dir.values()].filter(u => u.username.toLowerCase().includes(v)).slice(0, 8);
    box.classList.remove('hidden');
    box.innerHTML = hits.length ? hits.map(u => `<div class="ucard" data-user="${u.id}">${avHTML(u)}<div>${nameHTML(u)}</div></div>`).join('') : '<p class="muted" style="padding:.6rem">No users found</p>';
  };
}
function renderTop() {
  if (!S.me) return;
  const m = S.me, u = user(m.id), title = { welcome: 'Welcome', dir: 'User Directory', contact: m.eff_rank === 'owner' ? 'Inbox' : 'Contact Niam', room: S.rooms.find(r => r.id === S.room)?.name || '' }[S.view] || '';
  $('#top').innerHTML = `<button class="btn ghost only-m" data-toggle="left" aria-label="Menu">☰</button><h2>${esc(title)}</h2><span class="grow"></span>
    <button class="chip-btn" data-toggle="right" aria-label="Open profile">${avHTML({ ...u, rank: m.eff_rank, username: m.eff_rank === 'owner' ? 'Niam' : m.username })}<span>${nameHTML({ id: m.id, rank: m.eff_rank, username: m.username })}</span></button>`;
}
function renderRight() {
  if (!S.me) return;
  const m = S.me, rank = m.eff_rank, label = rank === 'owner' ? 'Niam | Owner' : m.username;
  $('#right').innerHTML = `<div class="row"><b class="grow">My profile</b><button class="btn ghost sm" data-toggle="right">✕</button></div>
    ${avHTML({ rank, username: m.username, avatar_path: m.avatar_path }, 'lg')}<div style="text-align:center;margin:.6rem 0">${nameHTML({ id: m.id, rank, username: m.username })}<br><span class="rank-chip ${rank}">${BADGE[rank]} ${rank}</span></div>
    <div class="grid2"><div class="stat"><span class="muted">Joined</span><b>${fmtD(m.created_at)}</b></div><div class="stat"><span class="muted">Messages</span><b>${m.message_count}</b></div></div>
    ${rank === 'owner' ? '' : `<h6>Username</h6><form id="rename" class="row"><input id="newname" value="${esc(m.username)}" maxlength="20"><button class="btn sm primary">Save</button></form>`}
    <h6>Theme</h6><div class="themes">${THEMES.map(t => `<button data-theme="${t[0]}" class="${document.documentElement.dataset.theme === t[0] ? 'on' : ''}">${t[1]} ${t[2]}</button>`).join('')}</div>
    <button class="btn ghost" id="signout" style="margin-top:1rem">Sign out</button>`;
  const f = $('#rename'); if (f) f.onsubmit = safe(async e => { e.preventDefault(); S.me = await rpc('rename_me', { p_new: $('#newname').value }); await loadDir(); renderLeft(); renderTop(); renderRight(); toast('Username updated'); });
  if (H.afterRight) H.afterRight();
  $('#signout').onclick = async () => { if (confirm('Sign out? Non-owner accounts are tied to this device and cannot be recovered after signing out.')) { await sb.auth.signOut(); location.reload(); } };
}

/* ===================== navigation ===================== */
async function go(view, id) {
  S.view = view; $('#app').classList.remove('left-open');
  if (view === 'panel') { S.view = S.room ? 'room' : 'welcome'; return myLvl() === 4 ? ownerPanel() : staffPanel(); }
  if (view === 'room') await openRoom(id); else S.cp = null;
  if (view === 'welcome' && !(H.renderWelcome && H.renderWelcome())) $('#stage').innerHTML = `<div class="welcome glass"><div style="font-size:3rem">🌌</div><h1>Welcome to NiamChat</h1><p class="muted">Pick a chat on the left, or open the directory to find people. The night sky is yours.</p></div>`;
  if (view === 'dir') renderDir();
  if (view === 'contact') myLvl() === 4 ? renderInbox() : (S.cp = null, $('#stage').innerHTML = '<div class="room-head"><b>📨 Contact Niam</b><span class="muted">Reports, questions, appeals and staff rank requests.</span></div><div id="cpane" class="cpane" style="flex:1;display:flex;flex-direction:column;min-height:0"></div>', contactPane($('#cpane'), S.me.id));
  renderLeft(); renderTop();
}
document.addEventListener('click', safe(async e => {
  const t = e.target.closest('[data-user],[data-go],[data-toggle],button[data-theme],[data-act],[data-vote],[data-endpoll]'); if (!t) return;
  const d = t.dataset;
  if (d.user) { $('#sres')?.classList.add('hidden'); return openProfile(d.user); }
  if (d.go) return go(d.go, d.id);
  if (d.toggle) { $('#app').classList.toggle(d.toggle + '-open'); if (d.toggle === 'right') renderRight(); return; }
  if (d.theme) { applyTheme(d.theme); renderRight(); return rpc('set_theme', { p_theme: d.theme }); }
  if (d.vote) return rpc('vote_poll', { p_poll: +d.vote, p_option: +d.opt });
  if (d.endpoll) return rpc('end_poll', { p_poll: +d.endpoll });
  if (d.act) return msgAction(d.act, +d.id);
}));

/* ===================== rooms & messages ===================== */
async function openRoom(id) {
  S.room = id; S.unread[id] = 0; S.cp = null; S.painted = null;
  const room = S.rooms.find(r => r.id === id);
  $('#stage').innerHTML = `<div class="room-head glass" style="border:0"><div class="grow"><b id="rh-name"></b><div class="muted" id="rh-desc" style="font-size:.84rem"></div></div><span id="rh-flags"></span></div><div id="pin"></div><div class="list" id="list"></div><div id="comp"></div>`;
  S.msgs = (await q(sb.from('messages').select('*').eq('room_id', id).order('created_at', { ascending: false }).limit(100))).reverse();
  await Promise.all([...new Set(S.msgs.map(m => m.sender_id).filter(Boolean))].map(ensureUser));
  await loadPolls(S.msgs.filter(m => m.poll_id).map(m => m.poll_id));
  paintRoom(false, room);
}
async function loadPolls(ids) {
  if (!ids.length) return;
  (await q(sb.from('polls').select('*').in('id', ids))).forEach(p => S.polls.set(p.id, p));
  const vs = await q(sb.from('poll_votes').select('*').in('poll_id', ids));
  ids.forEach(i => S.votes.set(i, vs.filter(v => v.poll_id === i)));
}
function paintRoom(keepComposer) {
  const room = S.rooms.find(r => r.id === S.room); if (!room || !$('#list')) return;
  $('#rh-name').textContent = `${ICON[room.id] || '💬'} ${room.name}`; $('#rh-desc').textContent = room.description;
  $('#rh-flags').innerHTML = (room.locked ? '<span class="rank-chip">🔒 locked</span> ' : '') + (room.slow_seconds ? `<span class="rank-chip">🐢 slow ${room.slow_seconds}s</span>` : '');
  const pin = S.msgs.find(m => m.pinned);
  $('#pin').innerHTML = pin ? `<div class="pinbar">📌<span>${esc(pin.content)}</span></div>` : '';
  const list = $('#list'), near = list.scrollHeight - list.scrollTop - list.clientHeight < 140 || !list.children.length;
  list.innerHTML = (room.welcome ? `<div class="sysmsg">${esc(room.welcome)}</div>` : '') + S.msgs.map((m, i) => msgHTML(m, S.msgs[i - 1], !!S.painted && !S.painted.has(m.id))).join('');
  S.painted = new Set(S.msgs.map(m => m.id));
  if (near) list.scrollTop = list.scrollHeight;
  if (!keepComposer || !$('#comp textarea')) paintComposer();
  paintComposerState();
}
function msgHTML(m, prev, fresh) {
  if (m.kind === 'system') return `<div class="sysmsg">⚙️ ${esc(m.content)}</div>`;
  if (m.kind === 'announcement') return `<div class="announce">📢 <b>Announcement from Niam</b><p>${linkify(esc(m.content))}</p><time class="muted">${fmtT(m.created_at)}</time>${toolsHTML(m)}</div>`;
  const u = user(m.sender_id), cont = prev && prev.sender_id === m.sender_id && prev.kind !== 'system' && prev.kind !== 'announcement' && new Date(m.created_at) - new Date(prev.created_at) < 3e5;
  const body = m.kind === 'poll' ? pollHTML(m.poll_id) : m.kind === 'image' ? (H.imgHTML ? H.imgHTML(m) : '<span class="muted">[image]</span>') : (H.decorateText ? H.decorateText(linkify(esc(m.content)), m) : linkify(esc(m.content)));
  const spark = u.rank === 'owner' ? '<i class="sp" style="left:8%;top:20%"></i><i class="sp" style="right:10%;top:60%;animation-delay:.8s"></i><i class="sp" style="left:48%;bottom:12%;animation-delay:1.5s"></i>' : '';
  return `<div class="msg ${u.rank} ${m.sender_id === S.me.id ? 'me' : ''} ${cont ? 'cont' : ''} ${fresh ? 'new' : ''} ${H.isPing && H.isPing(m) ? 'ping' : ''}" data-mid="${m.id}">${avHTML(u)}<div class="mb"><div class="mh">${nameHTML(u)}<time>${fmtT(m.created_at)}</time>${m.pinned ? '📌' : ''}</div><div class="bub ${m.kind === 'poll' ? 'poll' : ''} ${m.kind === 'image' ? 'imgb' : ''}">${spark}${body}</div></div>${toolsHTML(m)}</div>`;
}
function pollHTML(pid) {
  const p = S.polls.get(pid); if (!p) return '<span class="muted">Loading poll…</span>';
  const vs = S.votes.get(pid) || [], total = vs.length, mine = vs.find(v => v.user_id === S.me.id)?.option_idx, closed = p.closed || (p.ends_at && new Date(p.ends_at) <= Date.now());
  return `<h4>📊 ${esc(p.question)}</h4>${p.options.map((o, i) => { const c = vs.filter(v => v.option_idx === i).length, pc = total ? Math.round(c * 100 / total) : 0; return `<button class="opt ${mine === i ? 'mine' : ''}" ${closed ? 'disabled' : ''} data-vote="${pid}" data-opt="${i}"><i style="width:${pc}%"></i><span><b>${esc(o)}</b><em>${c} · ${pc}%</em></span></button>`; }).join('')}
    <div class="muted" style="font-size:.78rem">${total} vote(s) · ${closed ? 'Ended' : p.ends_at ? 'Ends ' + fmtT(p.ends_at) : 'Open'} ${!closed && (myLvl() === 4 || p.creator_id === S.me.id) && myLvl() >= 2 ? `<button class="btn sm" data-endpoll="${pid}">End poll</button>` : ''}</div>`;
}
function toolsHTML(m) {
  const lv = myLvl(), me = S.me, u = m.sender_id ? user(m.sender_id) : null; let b = '';
  const can = lv >= 2 && (u ? (m.sender_id === me.id ? lv === 4 : lv > LV[u.rank]) : lv === 4);
  if (can) b += `<button title="Delete" data-act="del" data-id="${m.id}">🗑️</button>`;
  if (u && m.sender_id !== me.id && lv >= 2 && lv > LV[u.rank]) b += `<button title="Mute" data-act="mute" data-id="${m.id}">🔇</button>`;
  if (lv === 4 && m.kind !== 'system') b += `<button title="${m.pinned ? 'Unpin' : 'Pin'}" data-act="pin" data-id="${m.id}">📌</button>`;
  if (u && m.sender_id !== me.id && m.kind !== 'system') b += `<button title="Report" data-act="report" data-id="${m.id}">🚩</button>`;
  return b ? `<div class="tools glass">${b}</div>` : '';
}
async function msgAction(act, id) {
  const m = S.msgs.find(x => x.id === id); if (!m) return;
  if (act === 'del') { await rpc('mod_delete_message', { p_id: id }); if (m.image_path && H.removeFile) H.removeFile('chat-images', m.image_path); return; }
  if (act === 'pin') return rpc('owner_pin', { p_id: id, p_pinned: !m.pinned });
  if (act === 'report') return reportDialog(m.sender_id, id);
  if (act === 'mute') return muteDialog(m.sender_id);
}
function maxMute() { const r = S.me.eff_rank; return r === 'admin' ? 300 : r === 'creator' ? 43200 : null; }
async function muteDialog(uid) {
  const u = user(uid), mx = maxMute();
  const v = await dialog({ title: `Mute ${u.username}`, text: mx ? `Your maximum mute is ${fmtDur(mx)}.` : 'Owner mutes have no maximum.', fields: [{ name: 'd', type: 'duration', label: 'Duration', def: mx === 300 ? 5 : 10, max: mx, hint: mx ? 'max ' + fmtDur(mx) : null }, { name: 'reason', label: 'Reason (optional)' }], ok: 'Mute' });
  if (v) { await rpc('mod_mute', { p_target: uid, p_seconds: v.d, p_reason: v.reason || null }); toast(`${u.username} muted for ${fmtDur(v.d)}`); }
}
async function reportDialog(uid, mid) {
  const v = await dialog({ title: `Report ${user(uid).username}`, fields: [{ name: 'r', label: 'What happened?', type: 'textarea', required: true }], ok: 'Send report' });
  if (v) { await rpc('report_user', { p_target: uid, p_message: mid || null, p_reason: v.r }); toast('Report sent to staff'); }
}
function paintComposer() {
  $('#comp').innerHTML = `<div class="composer"><textarea id="mi" rows="1" placeholder="Message…  (Enter to send, Shift+Enter for a new line)"></textarea><button class="btn primary" id="send">Send</button></div><div class="notice-bar hidden" id="nb"></div>`;
  const ta = $('#mi');
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 150) + 'px'; });
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !(H.mentionOpen && H.mentionOpen())) { e.preventDefault(); send(); } });
  $('#send').onclick = send;
  if (H.afterComposer) H.afterComposer();
}
const send = safe(async () => {
  const ta = $('#mi'), v = ta.value.trim(); if (!v || ta.disabled) return;
  ta.value = ''; ta.style.height = 'auto';
  try { await rpc('send_message', { p_room: S.room, p_content: v }); } catch (e) { ta.value = v; throw e; }
  S.me.message_count++;
});
function paintComposerState() {
  const ta = $('#mi'); if (!ta) return;
  const room = S.rooms.find(r => r.id === S.room), muted = S.me.mute_until && new Date(S.me.mute_until) > Date.now(), locked = room?.locked && S.me.eff_rank !== 'owner';
  let msg = '';
  if (muted) { const s = Math.ceil((new Date(S.me.mute_until) - Date.now()) / 1000); msg = `🔇 You are muted — you can still read. ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left.`; }
  else if (locked) msg = '🔒 This room is locked by Niam.';
  ta.disabled = !!msg; $('#send').disabled = !!msg;
  const nb = $('#nb'); nb.classList.toggle('hidden', !msg); nb.textContent = msg;
  if (S.me.mute_until && !muted && S.me.muted) refreshMe();
}

/* ===================== realtime ===================== */
function subscribe() {
  if (S.ch) return;
  const on = (table, cb, filter) => ({ ev: { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, cb });
  let ch = sb.channel('niamchat');
  [on('messages', onMsg), on('profiles', safe(onSelf), `id=eq.${S.me.id}`), on('rooms', safe(onRoom)),
   on('polls', safe(async p => { if (p.new?.id) { S.polls.set(p.new.id, p.new); repaintPoll(p.new.id); } })),
   on('poll_votes', safe(async p => { const id = (p.new?.poll_id) ?? (p.old?.poll_id); if (id && S.polls.has(id)) { const vs = await q(sb.from('poll_votes').select('*').eq('poll_id', id)); S.votes.set(id, vs); repaintPoll(id); } })),
   on('notices', safe(showNotices), `user_id=eq.${S.me.id}`), on('contact_messages', onContact)
  ].forEach(x => { ch = ch.on('postgres_changes', x.ev, x.cb); });
  ch.subscribe(); S.ch = ch;
}
function repaintPoll(id) { const m = S.msgs.find(x => x.poll_id === id); if (m && S.view === 'room') paintRoom(true); }
const onRoom = async () => { S.rooms = await q(sb.from('rooms').select('*').order('min_level')); renderLeft(); if (S.view === 'room') paintRoom(true); };
const onMsg = safe(async p => {
  if (p.eventType === 'DELETE') { S.msgs = S.msgs.filter(m => m.id !== p.old.id); if (S.view === 'room') paintRoom(true); return; }
  const m = p.new;
  if (p.eventType === 'UPDATE') { const i = S.msgs.findIndex(x => x.id === m.id); if (i > -1) { S.msgs[i] = m; if (S.view === 'room' && S.room === m.room_id) paintRoom(true); } return; }
  await ensureUser(m.sender_id); if (m.poll_id) await loadPolls([m.poll_id]);
  if (H.onEvent) H.onEvent('message', m);
  if (m.kind === 'announcement') toast('📢 Announcement: ' + m.content.slice(0, 140));
  if (S.view === 'room' && S.room === m.room_id) { S.msgs.push(m); paintRoom(true); }
  else if (m.sender_id !== S.me.id) { S.unread[m.room_id] = (S.unread[m.room_id] || 0) + 1; renderLeft(); }
});
async function showNotices() {
  if (!S.me || S.me.banned) return;
  const ns = await q(sb.from('notices').select('*').eq('seen', false).order('created_at'));
  for (const n of ns) { if (H.onEvent) H.onEvent('notice', n); toast((n.kind === 'warning' ? '⚠️ Official warning: ' : '💠 ') + n.body, n.kind === 'warning' ? 'err' : ''); await sb.from('notices').update({ seen: true }).eq('id', n.id); }
}

/* ===================== contact niam ===================== */
async function contactPane(box, threadId) {
  box.innerHTML = `<div class="list" id="clist"></div><div class="composer"><textarea id="ci" rows="1" placeholder="Write to Niam…  (Enter to send)"></textarea><button class="btn primary" id="csend">Send</button></div>`;
  const list = $('#clist', box); S.cp = { threadId, list };
  const rows = await q(sb.from('contact_messages').select('*').eq('thread_user', threadId).order('created_at'));
  await Promise.all([...new Set(rows.map(r => r.sender_id))].map(ensureUser));
  const row = r => { const u = user(r.sender_id); return `<div class="msg ${u.rank} ${r.sender_id === S.me.id ? 'me' : ''}">${avHTML(u)}<div class="mb"><div class="mh">${nameHTML(u)}<time>${fmtT(r.created_at)}</time></div><div class="bub">${linkify(esc(r.content))}</div></div></div>`; };
  S.cp.row = row;
  list.innerHTML = rows.length ? rows.map(row).join('') : '<p class="muted" style="margin:auto">Only you and Niam can see this conversation.</p>';
  list.scrollTop = list.scrollHeight;
  const ta = $('#ci', box), sendC = safe(async () => { const v = ta.value.trim(); if (!v) return; ta.value = ''; try { await rpc('contact_send', { p_thread: threadId, p_content: v }); } catch (e) { ta.value = v; throw e; } });
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendC(); } };
  $('#csend', box).onclick = sendC;
}
const onContact = safe(async p => {
  if (p.eventType !== 'INSERT') return; const r = p.new; await ensureUser(r.sender_id);
  if (H.onEvent) H.onEvent('contact', r);
  if (S.cp && S.cp.threadId === r.thread_user && document.body.contains(S.cp.list)) {
    if (S.cp.list.querySelector('p.muted')) S.cp.list.innerHTML = '';
    S.cp.list.insertAdjacentHTML('beforeend', S.cp.row(r)); S.cp.list.scrollTop = S.cp.list.scrollHeight;
  } else if (r.sender_id !== S.me.id) toast(myLvl() === 4 ? `📨 New message from ${user(r.sender_id).username}` : '📨 Niam replied to you');
});
async function renderInbox() {
  const ts = await rpc('contact_threads'); S.cp = null;
  $('#stage').innerHTML = `<div class="room-head"><b>📨 Inbox</b><span class="muted">Reports, appeals and rank requests</span></div><div class="pad" id="inbox">${ts.length ? ts.map(t => `<div class="ucard" data-thread="${t.uid}"><div class="av">${esc(t.uname[0].toUpperCase())}</div><div class="grow"><b>${esc(t.uname)}</b><div class="muted" style="font-size:.85rem">${esc(t.last_text.slice(0, 90))}</div></div><time class="muted">${fmtT(t.last_at)}</time></div>`).join('') : '<p class="muted">No messages yet.</p>'}</div>`;
  $$('[data-thread]').forEach(el => el.onclick = () => {
    const id = el.dataset.thread; $('#stage').innerHTML = `<div class="room-head"><button class="btn sm ghost" id="back">← Inbox</button><b>${esc(user(id).username)}</b></div><div id="cpane" class="cpane" style="flex:1;display:flex;flex-direction:column;min-height:0"></div>`;
    $('#back').onclick = renderInbox; contactPane($('#cpane'), id);
  });
}

/* ===================== directory & profiles ===================== */
const DF = { q: '', rank: 'all', st: 'all' };
function renderDir() {
  $('#stage').innerHTML = `<div class="pad glass" style="border:0"><input id="dq" placeholder="Search by username…" value="${esc(DF.q)}">
    <div class="chips" id="dr">${['all', 'owner', 'creator', 'admin', 'normal'].map(r => `<button data-r="${r}" class="${DF.rank === r ? 'on' : ''}">${r === 'all' ? 'All ranks' : (BADGE[r] + ' ' + r).trim()}</button>`).join('')}</div>
    <div class="chips" id="ds">${['all', 'online', 'offline'].map(s => `<button data-s="${s}" class="${DF.st === s ? 'on' : ''}">${s}</button>`).join('')}</div><div id="dl"></div></div>`;
  const paint = () => {
    const rows = [...S.dir.values()].filter(u => (!DF.q || u.username.toLowerCase().includes(DF.q)) && (DF.rank === 'all' || u.rank === DF.rank) && (DF.st === 'all' || (DF.st === 'online') === u.online))
      .sort((a, b) => LV[b.rank] - LV[a.rank] || a.username.localeCompare(b.username));
    $('#dl').innerHTML = rows.map(u => `<div class="ucard" data-user="${u.id}">${avHTML(u)}<div class="grow">${nameHTML(u)}<div class="muted" style="font-size:.78rem">${u.online ? 'Online' : 'Last seen ' + fmtT(u.last_seen)}</div></div>${u.rank !== 'normal' ? `<span class="rank-chip ${u.rank}">${u.rank}</span>` : ''}</div>`).join('') || '<p class="muted">No users match.</p>';
  };
  paint();
  $('#dq').oninput = e => { DF.q = e.target.value.trim().toLowerCase(); paint(); };
  $$('#dr button').forEach(b => b.onclick = () => { DF.rank = b.dataset.r; renderDir(); });
  $$('#ds button').forEach(b => b.onclick = () => { DF.st = b.dataset.s; renderDir(); });
}

async function openProfile(id) {
  await loadDir(); const u = user(id), me = S.me, isOwner = myLvl() === 4;
  const mo = openModal('Profile', `<div style="text-align:center">${avHTML(u, 'lg')}<div style="margin:.5rem 0">${nameHTML(u)}<br><span class="rank-chip ${u.rank}">${(BADGE[u.rank] + ' ' + u.rank).trim()}</span></div></div>
    <div class="grid2"><div class="stat"><span class="muted">User ID</span><b style="font-size:.7rem;word-break:break-all">${u.id}</b></div><div class="stat"><span class="muted">Status</span><b>${u.online ? '🟢 Online' : '⚪ Offline'}</b></div><div class="stat"><span class="muted">Joined</span><b>${fmtD(u.created_at)}</b></div><div class="stat"><span class="muted">Messages</span><b>${u.message_count}</b></div><div class="stat"><span class="muted">Last activity</span><b>${fmtT(u.last_seen)}</b></div></div>
    <div class="row" style="margin-top:1rem">${id !== me.id ? '<button class="btn sm" id="p-report">🚩 Report</button>' : ''}</div><div id="owner-sec"></div>`);
  const rb = $('#p-report', mo.el); if (rb) rb.onclick = () => reportDialog(id, null);
  if (isOwner && id !== me.id && u.rank !== 'owner') ownerSection(mo, id);
}
async function ownerSection(mo, id) {
  const sec = $('#owner-sec', mo.el), u = user(id);
  const [raw, log, del] = await Promise.all([q(sb.from('profiles').select('*').eq('id', id).single()), q(sb.from('mod_log').select('*').eq('target_id', id).order('created_at', { ascending: false }).limit(100)), q(sb.from('deleted_messages').select('*').eq('sender_id', id).order('deleted_at', { ascending: false }).limit(15))]);
  const now = Date.now(), active = [];
  if (raw.mute_until && new Date(raw.mute_until) > now) active.push(`🔇 Muted until ${fmtT(raw.mute_until)}${raw.mute_reason ? ' — ' + esc(raw.mute_reason) : ''}`);
  if (raw.ban_type === 'perm') active.push(`⛔ Permanently banned — ${esc(raw.ban_reason)}`);
  else if (raw.ban_type === 'temp' && new Date(raw.ban_until) > now) active.push(`⏳ Banned until ${fmtT(raw.ban_until)} — ${esc(raw.ban_reason)}`);
  if (raw.rank_expires_at && new Date(raw.rank_expires_at) > now) active.push(`🕒 Temporary ${raw.rank} rank until ${fmtT(raw.rank_expires_at)}`);
  if (raw.staff_suspended_until && new Date(raw.staff_suspended_until) > now) active.push(`⏸️ Staff powers suspended until ${fmtT(raw.staff_suspended_until)}`);
  const cnt = a => log.filter(l => l.action === a).length;
  sec.innerHTML = `<hr style="border:0;border-top:1px solid var(--line);margin:1rem 0"><h3>👑 Management (private)</h3>
    <div class="grid2"><div class="stat"><span class="muted">Warnings</span><b>${cnt('warn')}</b></div><div class="stat"><span class="muted">Mutes</span><b>${cnt('mute')}</b></div><div class="stat"><span class="muted">Bans</span><b>${cnt('ban')}</b></div></div>
    <p style="margin:.7rem 0">${active.length ? active.join('<br>') : '<span class="muted">No active punishments.</span>'}</p>
    <div class="row" style="flex-wrap:wrap">${[['mute', '🔇 Mute'], ['unmute', 'Unmute'], ['tban', '⏳ Temp ban'], ['pban', '⛔ Perma ban'], ['unban', 'Unban'], ['warn', '⚠️ Warn'], ['purge', '🧹 Purge msgs'], ['rank', '💠 Set rank'], ['suspend', '⏸️ Suspend staff'], ['unsuspend', 'Lift suspension']].map(a => `<button class="btn sm ${a[0].includes('ban') && a[0] !== 'unban' ? 'danger' : ''}" data-oa="${a[0]}">${a[1]}</button>`).join('')}</div>
    <h4 style="margin:1rem 0 .4rem">Moderation history</h4>${log.map(l => `<div class="logline"><time>${fmtT(l.created_at)}</time>${logText(l)}</div>`).join('') || '<p class="muted">Clean record.</p>'}
    ${del.length ? `<h4 style="margin:1rem 0 .4rem">Deleted messages (retained)</h4>${del.map(d => `<div class="logline"><time>${fmtT(d.deleted_at)}</time>${esc(d.content.slice(0, 160))}</div>`).join('')}` : ''}`;
  $$('[data-oa]', sec).forEach(b => b.onclick = safe(async () => { if (await ownerAction(b.dataset.oa, u)) { toast('Done'); await loadDir(); ownerSection(mo, id); } }));
  if (H.afterOwnerSection) H.afterOwnerSection(sec, u, () => ownerSection(mo, id));
}
async function ownerAction(a, u) {
  const id = u.id, perm = { d: { name: 'd', type: 'duration', label: 'Duration', def: 1, perm: true } };
  if (a === 'mute') { const v = await dialog({ title: `Mute ${u.username}`, fields: [{ name: 'd', type: 'duration', label: 'Duration', def: 10 }, { name: 'r', label: 'Reason (optional)' }] }); if (!v) return; await rpc('mod_mute', { p_target: id, p_seconds: v.d, p_reason: v.r || null }); return true; }
  if (a === 'unmute') { await rpc('mod_unmute', { p_target: id }); return true; }
  if (a === 'tban' || a === 'pban') {
    const f = a === 'tban' ? [{ name: 'd', type: 'duration', label: 'Ban length', def: 1 }] : [];
    const v = await dialog({ title: `${a === 'tban' ? 'Temporarily' : 'Permanently'} ban ${u.username}`, text: 'A reason is required and is shown to the user.', fields: [...f, { name: 'r', label: 'Ban reason (required)', type: 'textarea', required: true }], ok: 'Ban', danger: true });
    if (!v) return; await rpc('owner_ban', { p_target: id, p_seconds: a === 'tban' ? v.d : null, p_reason: v.r }); return true;
  }
  if (a === 'unban') { await rpc('owner_unban', { p_target: id }); return true; }
  if (a === 'warn') { const v = await dialog({ title: `Warn ${u.username}`, fields: [{ name: 'r', label: 'Warning reason', type: 'textarea', required: true }], ok: 'Issue warning' }); if (!v) return; await rpc('owner_warn', { p_target: id, p_reason: v.r }); return true; }
  if (a === 'purge') { if (!confirm(`Delete all of ${u.username}'s messages?`)) return; const cl = H.prePurge ? await H.prePurge(id) : null; const n = await rpc('mod_purge_user', { p_target: id }); if (cl) cl(); toast(`${n} messages purged`); return true; }
  if (a === 'rank') {
    const v = await dialog({ title: `Set rank for ${u.username}`, fields: [{ name: 'rank', type: 'select', label: 'Rank', options: [['creator', '💎 Creator'], ['admin', '🛡️ Admin'], ['normal', '👤 Normal (demote)']] }, { ...perm.d, permLabel: 'Permanent (otherwise temporary: previous rank returns)' }], ok: 'Apply' });
    if (!v) return; await rpc('owner_set_rank', { p_target: id, p_rank: v.rank, p_seconds: v.d }); return true;
  }
  if (a === 'suspend') { const v = await dialog({ title: `Suspend staff powers of ${u.username}`, fields: [{ name: 'd', type: 'duration', label: 'Duration', def: 1 }] }); if (!v) return; await rpc('owner_suspend_staff', { p_target: id, p_seconds: v.d }); return true; }
  if (a === 'unsuspend') { await rpc('owner_suspend_staff', { p_target: id, p_seconds: 0 }); return true; }
}
function logText(l) {
  const who = `[${(l.actor_rank || 'system').toUpperCase()}] ${esc(l.actor_name || 'System')}`, t = esc(l.target_name || ''), d = l.seconds ? ` for ${fmtDur(l.seconds)}` : '', r = l.reason ? ` — ${esc(l.reason)}` : '';
  const m = {
    mute: `${who} muted ${t}${d}${r}`, unmute: `${who} unmuted ${t}`, delete_message: `${who} deleted ${t}'s message${l.detail ? ': “' + esc(l.detail) + '”' : ''}`, purge: `${who} purged ${t}'s messages (${esc(l.detail || '')})`,
    ban: `${who} ${l.seconds ? 'temporarily' : 'permanently'} banned ${t}${d}${r}`, unban: `${who} unbanned ${t}`, warn: `${who} warned ${t}${r}`,
    rank_set: `${who} changed ${t}'s rank (${esc(l.detail || '')})${d}`, rank_expire: `${esc(l.detail || '')} — ${t}`, suspend: `${who} suspended ${t}'s staff powers${d}`, unsuspend: `${who} lifted ${t}'s suspension`,
    announce: `${who} announced: ${esc(l.detail || '')}`, pin: `${who} pinned ${esc(l.detail || '')}`, unpin: `${who} unpinned ${esc(l.detail || '')}`, clear_room: `${who} cleared room ${esc(l.detail || '')}`, lock_room: `${who} set ${esc(l.detail || '')}`, room_update: `${who} updated room ${esc(l.detail || '')}`
  };
  return m[l.action] || `${who} ${esc(l.action)} ${t}`;
}

/* ===================== staff panel (Creator / Admin) ===================== */
function staffPanel() {
  const mo = openModal(`${BADGE[S.me.eff_rank]} ${S.me.eff_rank === 'creator' ? 'Creator' : 'Admin'} Panel`, `<div class="tabs"><button data-t="tools" class="on">Moderation</button><button data-t="polls">Polls</button><button data-t="reports">Reports</button></div><div id="tb"></div>`);
  const tabs = {
    tools: async () => {
      const lv = myLvl(), targets = [...S.dir.values()].filter(u => LV[u.rank] < lv).sort((a, b) => a.username.localeCompare(b.username));
      const mutes = await rpc('my_mutes'), opts = targets.map(u => `<option value="${u.id}">${esc(u.username)} (${u.rank})</option>`).join(''), rooms = S.rooms.filter(r => lv >= r.min_level);
      $('#tb', mo.el).innerHTML = `<p class="muted">Delete messages from the chat with the 🗑️ button. Max mute: <b>${fmtDur(maxMute())}</b>.</p><h4 style="margin:.8rem 0 .4rem">Mute a user</h4><label>User<select id="m-u">${opts}</select></label><button class="btn primary" id="m-go">Mute…</button>
        <h4 style="margin:1rem 0 .4rem">Mutes you issued</h4>${mutes.map(m => `<div class="ucard">${esc(m.username)} <span class="muted grow">until ${fmtT(m.mute_until)}</span><button class="btn sm" data-um="${m.id}">Unmute</button></div>`).join('') || '<p class="muted">None active.</p>'}
        <h4 style="margin:1rem 0 .4rem">Purge a user's messages</h4><label>User<select id="p-u">${opts}</select></label><label>Room<select id="p-r"><option value="">All rooms I can access</option>${rooms.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></label><button class="btn danger" id="p-go">Purge</button>`;
      $('#m-go', mo.el).onclick = safe(() => muteDialog($('#m-u', mo.el).value).then(tabs.tools));
      $$('[data-um]', mo.el).forEach(b => b.onclick = safe(async () => { await rpc('mod_unmute', { p_target: b.dataset.um }); tabs.tools(); }));
      $('#p-go', mo.el).onclick = safe(async () => { if (!confirm('Purge these messages?')) return; const cl = H.prePurge ? await H.prePurge($('#p-u', mo.el).value, $('#p-r', mo.el).value || null) : null; const n = await rpc('mod_purge_user', { p_target: $('#p-u', mo.el).value, p_room: $('#p-r', mo.el).value || null }); if (cl) cl(); toast(`${n} messages purged`); });
    },
    polls: () => pollForm($('#tb', mo.el)),
    reports: () => reportsTab($('#tb', mo.el))
  };
  tabBar(mo, tabs);
}
function tabBar(mo, tabs) {
  if (H.ownerTabs && $('[data-t="images"]', mo.el)) Object.assign(tabs, H.ownerTabs(mo, () => $('#tb', mo.el))); $$('.tabs button', mo.el).forEach(b => b.onclick = safe(async () => { $$('.tabs button', mo.el).forEach(x => x.classList.toggle('on', x === b)); await tabs[b.dataset.t](); })); safe(tabs[Object.keys(tabs)[0]])(); }
function pollForm(box) {
  const rooms = S.rooms.filter(r => myLvl() >= r.min_level);
  box.innerHTML = `<label>Room<select id="pl-r">${rooms.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></label><label>Question<input id="pl-q" maxlength="300"></label><label>Options (one per line, 2-6)<textarea id="pl-o" rows="4"></textarea></label><label>Ends after (minutes, blank = until ended)<input id="pl-m" type="number" min="1"></label><button class="btn primary" id="pl-go">Create poll</button>`;
  $('#pl-go', box).onclick = safe(async () => { await rpc('create_poll', { p_room: $('#pl-r', box).value, p_question: $('#pl-q', box).value, p_options: $('#pl-o', box).value.split('\n').map(s => s.trim()).filter(Boolean), p_minutes: +$('#pl-m', box).value || null }); toast('Poll created'); });
}
async function reportsTab(box) {
  const rs = await q(sb.from('reports').select('*').order('created_at', { ascending: false }).limit(100)); await loadDir();
  box.innerHTML = rs.map(r => `<div class="stat" style="margin-bottom:.6rem"><div class="row"><b>${esc(user(r.target_id).username)}</b><span class="muted">reported by ${esc(user(r.reporter_id).username)} · ${fmtT(r.created_at)}</span><span class="grow"></span>${r.status === 'open' ? `<button class="btn sm" data-rs="${r.id}">Resolve</button>` : '<span class="rank-chip">resolved</span>'}</div><p>${esc(r.reason)}</p>${r.excerpt ? `<p class="muted">“${esc(r.excerpt)}”</p>` : ''}</div>`).join('') || '<p class="muted">No reports.</p>';
  $$('[data-rs]', box).forEach(b => b.onclick = safe(async () => { await rpc('resolve_report', { p_id: +b.dataset.rs }); reportsTab(box); }));
}

/* ===================== owner panel ===================== */
function ownerPanel() {
  const mo = openModal('👑 Owner Panel', `<div class="tabs">${[['users', 'Users'], ['staff', 'Staff'], ['logs', 'Action logs'], ['reports', 'Reports'], ['rooms', 'Rooms'], ['bcast', 'Broadcast'], ['polls', 'Polls'], ['auto', 'Warnings'], ...(H.tabLabels || [])].map((t, i) => `<button data-t="${t[0]}" class="${i ? '' : 'on'}">${t[1]}</button>`).join('')}</div><div id="tb"></div>`);
  const box = () => $('#tb', mo.el);
  const userTable = rows => `<input id="ut-q" placeholder="Filter…" style="margin-bottom:.6rem"><table><tr><th>User</th><th>Rank</th><th>Status</th><th>Joined</th></tr>${rows.map(p => {
    const st = []; if (p.ban_type === 'perm' || (p.ban_type === 'temp' && new Date(p.ban_until) > Date.now())) st.push('⛔ banned'); if (p.mute_until && new Date(p.mute_until) > Date.now()) st.push('🔇 muted'); if (p.rank_expires_at && new Date(p.rank_expires_at) > Date.now()) st.push('🕒 temp rank'); if (p.staff_suspended_until && new Date(p.staff_suspended_until) > Date.now()) st.push('⏸️ suspended');
    return `<tr class="click" data-user="${p.id}" data-n="${esc(p.username.toLowerCase())}"><td>${esc(p.rank === 'owner' ? 'Niam | Owner' : p.username)}</td><td>${BADGE[p.rank]} ${p.rank}</td><td>${st.join(' ') || '—'}</td><td>${fmtD(p.created_at)}</td></tr>`;
  }).join('')}</table>`;
  const wireFilter = () => { const i = $('#ut-q', box()); i.oninput = () => $$('tr[data-n]', box()).forEach(r => r.classList.toggle('hidden', !r.dataset.n.includes(i.value.toLowerCase()))); };
  const tabs = {
    users: async () => { box().innerHTML = userTable(await q(sb.from('profiles').select('*').order('created_at', { ascending: false }))); wireFilter(); },
    staff: async () => { box().innerHTML = `<p class="muted">Click a staff member to promote, demote, set a temporary rank or suspend. To promote someone, open them from the Users tab.</p>` + userTable((await q(sb.from('profiles').select('*').neq('rank', 'normal').order('rank'))).filter(p => p.rank !== 'owner' || true)); wireFilter(); },
    logs: async () => {
      box().innerHTML = `<select id="lf"><option value="all">All actions</option><option value="o">Owner actions</option><option value="c">Creator actions</option><option value="a">Admin actions</option><option value="mute">Mutes</option><option value="del">Message deletions</option><option value="rank">Rank changes</option><option value="ban">Bans</option><option value="warn">Warnings</option></select><div id="ll" style="margin-top:.8rem"></div>`;
      const logs = await q(sb.from('mod_log').select('*').order('created_at', { ascending: false }).limit(400));
      const F = { all: () => true, o: l => l.actor_rank === 'owner', c: l => l.actor_rank === 'creator', a: l => l.actor_rank === 'admin', mute: l => ['mute', 'unmute'].includes(l.action), del: l => ['delete_message', 'purge', 'clear_room'].includes(l.action), rank: l => ['rank_set', 'rank_expire', 'suspend', 'unsuspend'].includes(l.action), ban: l => ['ban', 'unban'].includes(l.action), warn: l => l.action === 'warn' };
      const paint = () => { $('#ll', box()).innerHTML = logs.filter(F[$('#lf', box()).value]).map(l => `<div class="logline"><time>${fmtT(l.created_at)}</time>${logText(l)}</div>`).join('') || '<p class="muted">Nothing here yet.</p>'; };
      $('#lf', box()).onchange = paint; paint();
    },
    reports: () => reportsTab(box()),
    polls: () => pollForm(box()),
    bcast: () => {
      box().innerHTML = `<h4>📢 Global announcement (Public Chat)</h4><textarea id="an" rows="3"></textarea><button class="btn primary" id="an-go" style="margin:.5rem 0 1.2rem">Send announcement</button><h4>⚙️ System message</h4><label>Room<select id="sy-r">${S.rooms.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></label><textarea id="sy" rows="2"></textarea><button class="btn" id="sy-go" style="margin-top:.5rem">Send system message</button>`;
      $('#an-go', box()).onclick = safe(async () => { await rpc('owner_announce', { p_text: $('#an', box()).value }); $('#an', box()).value = ''; toast('Announcement sent'); });
      $('#sy-go', box()).onclick = safe(async () => { await rpc('owner_system', { p_room: $('#sy-r', box()).value, p_text: $('#sy', box()).value }); $('#sy', box()).value = ''; toast('System message sent'); });
    },
    rooms: () => {
      box().innerHTML = S.rooms.map(r => `<div class="stat" style="margin-bottom:.8rem" data-room="${r.id}"><h4>${ICON[r.id]} ${esc(r.name)} ${r.locked ? '🔒' : ''}</h4>
        <label>Name<input class="r-n" value="${esc(r.name)}"></label><label>Description<input class="r-d" value="${esc(r.description)}"></label><label>Slow mode cooldown (seconds, 0 = off)<input class="r-s" type="number" min="0" value="${r.slow_seconds}"></label><label>Welcome message<input class="r-w" value="${esc(r.welcome)}"></label><label>Blocked words (comma separated)<input class="r-b" value="${esc(r.blocked_words.join(', '))}"></label>
        <div class="row" style="flex-wrap:wrap"><button class="btn sm primary" data-rs>Save</button><button class="btn sm" data-rl>${r.locked ? 'Unlock chat' : 'Lock chat'}</button><button class="btn sm danger" data-rc>Clear entire chat</button></div></div>`).join('');
      $$('[data-room]', box()).forEach(el => {
        const id = el.dataset.room, v = c => $(c, el).value;
        $('[data-rs]', el).onclick = safe(async () => { await rpc('owner_update_room', { p_room: id, p_name: v('.r-n'), p_desc: v('.r-d'), p_slow: +v('.r-s') || 0, p_welcome: v('.r-w'), p_blocked: v('.r-b').split(',').map(s => s.trim()).filter(Boolean) }); toast('Room saved'); });
        $('[data-rl]', el).onclick = safe(async () => { const r = S.rooms.find(x => x.id === id); await rpc('owner_lock_room', { p_room: id, p_locked: !r.locked }); setTimeout(tabs.rooms, 400); });
        $('[data-rc]', el).onclick = safe(async () => { if (confirm('Delete every message in this room?')) { await rpc('owner_clear_room', { p_room: id }); toast('Chat cleared'); } });
      });
    },
    auto: async () => {
      const s = (await q(sb.from('settings').select('value').eq('key', 'auto_punish').single())).value, t = s.tiers;
      box().innerHTML = `<p class="muted">1 warning = official notice. Automatic punishments below are optional and fully customisable.</p><label class="chk"><input type="checkbox" id="ap-on" ${s.enabled ? 'checked' : ''}> Enable automatic punishments</label>
        <label>2 warnings → mute (seconds)<input id="ap2" type="number" value="${t['2'].s}"></label><label>3 warnings → mute (seconds)<input id="ap3" type="number" value="${t['3'].s}"></label><label>4+ warnings → temporary ban (seconds)<input id="ap4" type="number" value="${t['4'].s}"></label><button class="btn primary" id="ap-go">Save</button>`;
      $('#ap-go', box()).onclick = safe(async () => { await rpc('owner_update_settings', { p_value: { enabled: $('#ap-on', box()).checked, tiers: { 2: { a: 'mute', s: +$('#ap2', box()).value }, 3: { a: 'mute', s: +$('#ap3', box()).value }, 4: { a: 'ban', s: +$('#ap4', box()).value } } } }); toast('Saved'); });
    }
  };
  tabBar(mo, tabs);
}

async function refreshUI() {
  await loadDir(); const me = await getMe(); if (me) S.me = me;
  renderLeft(); renderTop(); renderRight(); if (S.view === 'room') paintRoom(true);
}
window.NiamApp = { sb, S, cfg, rpc, q, toast, esc, dialog, openModal, loadDir, refreshUI, myLvl, user, fmtT, go };
boot();
})();
