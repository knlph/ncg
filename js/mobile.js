/* NiamChat phone UI (optional add-on, only active on screens up to 700px wide).
   Adds a bottom tab bar, a Chats home list, back-button handling, tap-to-reveal message tools and keyboard fitting.
   Remove the <script src="js/mobile.js"> and mobile.css lines from index.html to turn it all off. */
(() => {
'use strict';
const A = window.NiamApp, H = window.NiamHooks;
if (!A || !H) return;
const { S, esc } = A;
const $ = s => document.querySelector(s);
const mq = matchMedia('(max-width: 700px)');
const isPhone = () => mq.matches;
const ICON = { public: '🌍', admin: '🛡️', creator: '💎' };
const COLORS = { midnight: '#0c0524', sakura: '#ffe0ef', ocean: '#041c3d', amoled: '#000000', crimson: '#1b0207', arctic: '#e9f0fb' };

const tab = document.createElement('nav'); tab.id = 'tabbar'; tab.hidden = true; tab.setAttribute('aria-label', 'Main');
document.body.append(tab);
let lastView = 'welcome';

/* ---------- Chats home (replaces the desktop welcome card on phones) ---------- */
H.renderWelcome = () => {
  if (!isPhone()) return false;
  const lv = A.myLvl(), rooms = S.rooms.filter(r => lv >= r.min_level);
  $('#stage').innerHTML = `<div class="pad"><div class="home-h">Chats</div>${rooms.map(r =>
    `<div class="roomcard" data-go="room" data-id="${r.id}"><div class="ic">${ICON[r.id] || '💬'}</div>
     <div class="grow"><b>${esc(r.name)}</b>${r.locked ? ' 🔒' : ''}<div class="muted" style="font-size:.84rem">${esc(r.description)}</div></div>
     ${S.unread[r.id] ? `<b class="ub">${S.unread[r.id]}</b>` : ''}<span class="muted">›</span></div>`).join('')}</div>`;
  return true;
};

/* ---------- keep body classes, tab bar and top bar in sync with the app ---------- */
function sync() {
  const phone = isPhone(), v = S.view, conv = v === 'room' || v === 'contact';
  const appOn = !$('#app').classList.contains('hidden');
  document.body.classList.toggle('phone', phone);
  document.body.classList.toggle('in-conv', phone && conv);
  tab.hidden = !(phone && appOn && S.me && !S.me.banned);
  if (tab.hidden) return;

  const lvl = A.myLvl(), right = $('#app').classList.contains('right-open');
  const unread = Object.values(S.unread).reduce((a, b) => a + (b || 0), 0);
  const items = [
    ['go', 'welcome', '💬', 'Chats', v === 'welcome' || v === 'room', unread],
    ['go', 'dir', '👥', 'People', v === 'dir'],
    ['go', 'contact', '📨', lvl === 4 ? 'Inbox' : 'Contact', v === 'contact'],
    ...(lvl >= 2 ? [['go', 'panel', '⚙️', 'Staff', false]] : []),
    ['toggle', 'right', '👤', 'Me', right]
  ];
  tab.innerHTML = items.map(([k, val, ic, label, on, n]) =>
    `<button class="${on && (!right || k === 'toggle') ? 'on' : ''}" data-${k}="${val}"><span class="ic">${ic}</span>${label}${n ? `<b class="ub">${n}</b>` : ''}</button>`).join('');

  const top = $('#top');
  if (top && conv && !top.querySelector('.back')) top.insertAdjacentHTML('afterbegin', '<button class="btn ghost back" aria-label="Back">‹</button>');
  if (v === 'welcome' && $('#stage .home-h')) H.renderWelcome();      // refresh unread badges on the chat list

  if (conv && lastView !== 'room' && lastView !== 'contact') history.pushState({ niam: 1 }, '');
  lastView = v;
}
const obs = new MutationObserver(() => { obs.disconnect(); try { sync(); } finally { watch(); } });
function watch() {
  ['#top', '#left', '#right'].forEach(s => { const el = $(s); if (el) obs.observe(el, { childList: true }); });
  const app = $('#app'); if (app) obs.observe(app, { attributes: true, attributeFilter: ['class'] });
}
watch();
mq.addEventListener('change', () => { sync(); if (S.me && !S.me.banned && S.view === 'welcome') A.go('welcome'); });

/* ---------- back button / Android back gesture ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('.back'); if (!b) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (history.state && history.state.niam) history.back(); else A.go('welcome');
}, true);
addEventListener('popstate', () => { if (isPhone() && (S.view === 'room' || S.view === 'contact')) A.go('welcome'); });

/* ---------- tap a message to reveal its tools (no hover on phones) ---------- */
document.addEventListener('click', e => {
  if (!isPhone()) return;
  const m = e.target.closest('.msg');
  document.querySelectorAll('.msg.tapped').forEach(x => { if (x !== m) x.classList.remove('tapped'); });
  if (m && !e.target.closest('a,button,.opt')) m.classList.toggle('tapped');
});

/* ---------- fit the app to the visible area when the keyboard opens ---------- */
const vv = window.visualViewport;
function fit() {
  if (!vv || !isPhone()) return;
  document.documentElement.style.setProperty('--vvh', vv.height + 'px');
  const l = document.getElementById('list');
  if (l && document.activeElement && document.activeElement.tagName === 'TEXTAREA') l.scrollTop = l.scrollHeight;
  window.scrollTo(0, 0);
}
if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit(); }

/* ---------- iOS look + Glass control (Clear / Default / Tinted, like iOS 27's transparency setting) ---------- */
if (/iPhone|iPad|iPod/.test(navigator.userAgent)) document.body.classList.add('ios');
const applyGlass = g => { document.documentElement.dataset.glass = g; localStorage.setItem('niam-glass', g); };
applyGlass(localStorage.getItem('niam-glass') || 'default');
const prevAfterRight = H.afterRight;
H.afterRight = () => {
  if (prevAfterRight) prevAfterRight();
  const out = document.getElementById('signout'); if (!out || !isPhone() || document.getElementById('glass-box')) return;
  const d = document.createElement('div'); d.id = 'glass-box';
  d.innerHTML = '<h6>Glass</h6><div class="seg"><button data-g="clear">Clear</button><button data-g="default">Default</button><button data-g="tinted">Tinted</button></div>';
  out.before(d);
  const mark = () => d.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === document.documentElement.dataset.glass));
  d.querySelectorAll('button').forEach(b => b.onclick = () => { applyGlass(b.dataset.g); mark(); });
  mark();
};

/* ---------- browser/status-bar colour follows the theme ---------- */
const meta = document.querySelector('meta[name=theme-color]');
const applyColor = () => { if (meta) meta.content = COLORS[document.documentElement.dataset.theme] || COLORS.midnight; };
new MutationObserver(applyColor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
applyColor();
})();
