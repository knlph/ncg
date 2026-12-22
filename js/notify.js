/* NiamChat notifications (optional add-on).
   - While NiamChat is open in the background: desktop/Android notifications work with no server setup.
   - When it is fully closed (and on iPhone): needs the push setup in NOTIFICATIONS-SETUP.md.
   Remove the <script src="js/notify.js"> line from index.html to turn all of this off. */
(() => {
'use strict';
const A = window.NiamApp, H = window.NiamHooks;
if (!A || !H) return;
const { S, cfg, rpc, toast, esc } = A;
const KEY = cfg.VAPID_PUBLIC_KEY || '';
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const canNotify = 'serviceWorker' in navigator && 'Notification' in window;
const getMode = () => localStorage.getItem('niam-notify-mode') || 'all';
let reg = null, sub = null, unread = 0;

const b64 = s => { const r = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map(c => c.charCodeAt(0))); };
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(e.message || String(e), 'err'); } };

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js')
    .then(r => { reg = r; return r.pushManager ? r.pushManager.getSubscription() : null; })
    .then(s => { sub = s; })
    .catch(e => console.warn('service worker:', e));
}

async function subscribe() {
  reg = reg || await navigator.serviceWorker.ready;
  if (!KEY || !reg.pushManager) return false;
  sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(KEY) });
  const j = sub.toJSON();
  await rpc('save_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_mode: getMode() === 'off' ? 'all' : getMode() });
  return true;
}
async function enable() {
  if (iOS && !standalone) throw new Error('On iPhone: tap Share → Add to Home Screen, open NiamChat from your home screen, then turn notifications on.');
  if (!canNotify) throw new Error('This browser does not support notifications.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser settings.');
  if (getMode() === 'off') localStorage.setItem('niam-notify-mode', 'all');
  try { await subscribe(); } catch (e) { console.warn('push subscribe failed, using local notifications only:', e); }
}
async function setMode(m) {
  localStorage.setItem('niam-notify-mode', m);
  if (sub) { try { if (m === 'off') await rpc('remove_push', { p_endpoint: sub.endpoint }); else await rpc('save_push', { p_endpoint: sub.endpoint, p_p256dh: sub.toJSON().keys.p256dh, p_auth: sub.toJSON().keys.auth, p_mode: m }); } catch (e) { console.warn(e); } }
}

/* ---------- foreground fallback: notify when the tab is in the background ---------- */
function bump() { unread++; document.title = `(${unread}) NiamChat`; if (navigator.setAppBadge) navigator.setAppBadge(unread).catch(() => {}); }
function clear() { unread = 0; document.title = 'NiamChat'; if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {}); }
addEventListener('focus', clear);
document.addEventListener('visibilitychange', () => { if (!document.hidden) clear(); });

H.onEvent = (type, d) => {
  const mode = getMode();
  if (mode === 'off' || !S.me) return;
  let title = 'NiamChat', body = '', tag = type, important = true;
  if (type === 'message') {
    if (d.sender_id === S.me.id || d.kind === 'system') return;
    const room = S.rooms.find(r => r.id === d.room_id), u = A.user(d.sender_id);
    const mention = (d.content || '').toLowerCase().includes('@' + S.me.username.toLowerCase());
    important = d.kind === 'announcement' || mention;
    title = d.kind === 'announcement' ? '📢 Announcement from Niam' : d.kind === 'poll' ? '📊 New poll in ' + (room?.name || '') : `${u.rank === 'owner' ? 'Niam | Owner' : u.username} · ${room?.name || ''}`;
    body = (d.content || '').slice(0, 140); tag = 'room-' + d.room_id;
  } else if (type === 'contact') {
    if (d.sender_id === S.me.id) return;
    title = A.myLvl() === 4 ? '📨 New message from ' + A.user(d.sender_id).username : '📨 Niam replied to you'; body = (d.content || '').slice(0, 140);
  } else if (type === 'notice') {
    title = d.kind === 'warning' ? '⚠️ Official warning' : '💠 NiamChat'; body = d.body;
  }
  if (mode === 'important' && !important) return;
  if (!document.hidden) return;                    // you're looking at the app: the in-app toast is enough
  bump();
  if (sub) return;                                 // a real push for this event is on its way from the server
  if (Notification.permission === 'granted' && reg) reg.showNotification(title, { body, tag, renotify: true, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url: './' } });
};

/* ---------- re-link this device to the signed-in profile ---------- */
const prevOnEnter = H.onEnter;
H.onEnter = async () => {
  if (prevOnEnter) await prevOnEnter();
  try { if (canNotify && Notification.permission === 'granted' && getMode() !== 'off') await subscribe(); } catch (e) { console.warn(e); }
};

/* ---------- settings panel in the right sidebar ---------- */
const prevAfterRight = H.afterRight;
H.afterRight = () => {
  if (prevAfterRight) prevAfterRight();
  const out = document.getElementById('signout'); if (!out || document.getElementById('nt-box')) return;
  const box = document.createElement('div'); box.id = 'nt-box';
  const perm = canNotify ? Notification.permission : 'unsupported';
  let status;
  if (iOS && !standalone) status = 'On iPhone, first tap Share → Add to Home Screen and open NiamChat from there.';
  else if (!canNotify) status = 'This browser does not support notifications.';
  else if (perm === 'denied') status = 'Blocked in your browser settings. Allow notifications for this site to use them.';
  else if (perm === 'granted' && sub) status = 'On. You get notifications even when NiamChat is closed.';
  else if (perm === 'granted') status = KEY ? 'On while NiamChat is open in the background.' : 'On while NiamChat is open in the background. (Closed-app push is not set up yet.)';
  else status = 'Off. Turn them on to get messages and alerts.';
  const showEnable = canNotify && perm !== 'granted' && perm !== 'denied' || (iOS && !standalone ? false : false);
  box.innerHTML = `<h6>Notifications</h6><p class="muted" style="font-size:.82rem;margin-bottom:.5rem">${esc(status)}</p>
    ${showEnable || (iOS && !standalone) ? '<button class="btn sm primary" id="nt-on">Enable notifications</button>' : ''}
    ${perm === 'granted' ? `<select id="nt-mode"><option value="all">All messages and alerts</option><option value="important">Mentions &amp; important only</option><option value="off">Off</option></select><button class="btn sm" id="nt-test" style="margin-top:.5rem">Send a test</button>` : ''}`;
  out.before(box);
  const on = box.querySelector('#nt-on'), sel = box.querySelector('#nt-mode'), test = box.querySelector('#nt-test');
  if (on) on.onclick = guard(async () => { await enable(); toast('Notifications enabled'); A.refreshUI ? A.refreshUI() : null; });
  if (sel) { sel.value = getMode(); sel.onchange = guard(async () => { await setMode(sel.value); toast('Saved'); }); }
  if (test) test.onclick = guard(async () => { reg = reg || await navigator.serviceWorker.ready; await reg.showNotification('NiamChat', { body: 'Notifications are working 🎉', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png' }); });
};
if (S.me && typeof H.afterRight === 'function') H.afterRight();
})();
