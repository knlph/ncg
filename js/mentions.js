/* NiamChat @mentions (optional add-on), modelled on Discord:
   - typing "@" (at the start or after a space) opens a member list above the message box
   - keep typing to filter, ↑/↓ to move, Enter or Tab (or a click/tap) to pick, Esc to dismiss
   - @name in a message becomes a highlighted pill that opens that profile when clicked
   - messages that mention YOU get Discord's gold highlight and side bar
   Remove the <script src="js/mentions.js"> line from index.html to turn it off. */
(() => {
'use strict';
const A = window.NiamApp, H = window.NiamHooks;
if (!A || !H) return;
const { S, esc } = A;
const LV = { owner: 4, creator: 3, admin: 2, normal: 1 };
const BADGE = { owner: '👑', creator: '💎', admin: '🛡️', normal: '' };
const MENTION = /(^|[\s(\[{])@([A-Za-z0-9_]{3,20})(?![A-Za-z0-9_])/g;

/* ---------- lookups ---------- */
let mapSrc = null, nameMap = null;
const lookup = name => {
  if (mapSrc !== S.dir) { mapSrc = S.dir; nameMap = new Map([...S.dir.values()].map(u => [u.username.toLowerCase(), u])); }
  return nameMap.get(name.toLowerCase());
};

/* ---------- showing mentions inside messages ---------- */
H.decorateText = html => html.split(/(<a\b[^>]*>[\s\S]*?<\/a>)/g).map((seg, i) => i % 2 ? seg :
  seg.replace(MENTION, (all, pre, name) => {
    const u = lookup(name); if (!u) return all;
    return `${pre}<span class="mention${S.me && u.id === S.me.id ? ' self' : ''}" data-user="${u.id}">@${esc(u.username)}</span>`;
  })).join('');

H.isPing = m => {
  if (!S.me || m.kind !== 'text' || m.sender_id === S.me.id || !m.content) return false;
  const mine = S.me.username.toLowerCase(); let r; MENTION.lastIndex = 0;
  while ((r = MENTION.exec(m.content))) if (r[2].toLowerCase() === mine) return true;
  return false;
};

/* ---------- the "@" popup ---------- */
let pop = null, items = [], sel = 0, start = -1, ta = null, lastQ = null, dismissed = false, lastLoad = 0;
const isOpen = () => !!pop && pop.classList.contains('open');
H.mentionOpen = isOpen;

function ensurePop() {
  if (pop) return pop;
  pop = document.createElement('div'); pop.className = 'mpop glass'; pop.setAttribute('role', 'listbox');
  pop.addEventListener('mousedown', e => e.preventDefault());                 // keep the cursor in the message box
  pop.addEventListener('click', e => { const r = e.target.closest('.mrow'); if (r) choose(+r.dataset.i); });
  document.body.append(pop);
  return pop;
}
function candidates(q) {
  const room = S.rooms.find(r => r.id === S.room), minLv = room ? room.min_level : 1, lq = q.toLowerCase();
  return [...S.dir.values()]
    .filter(u => LV[u.rank] >= minLv && u.username.toLowerCase().includes(lq))
    .sort((a, b) => {
      const sa = a.username.toLowerCase().startsWith(lq) ? 0 : 1, sb = b.username.toLowerCase().startsWith(lq) ? 0 : 1;
      return sa - sb || (b.online ? 1 : 0) - (a.online ? 1 : 0) || LV[b.rank] - LV[a.rank] || a.username.localeCompare(b.username);
    }).slice(0, 10);
}
function paint(q) {
  ensurePop();
  pop.innerHTML = `<div class="mhead">Members${q ? ` matching <b>@${esc(q)}</b>` : ''}</div>` + items.map((u, i) => {
    const label = u.rank === 'owner' ? 'Niam | Owner' : u.username;
    return `<div class="mrow ${i === sel ? 'on' : ''}" data-i="${i}" role="option">
      <div class="av sm ${u.rank === 'owner' ? 'owner' : ''}">${u.rank === 'owner' ? '👑' : esc(u.username[0].toUpperCase())}<i class="dot ${u.online ? 'on' : ''}"></i></div>
      <span class="nm ${u.rank}">${BADGE[u.rank] ? `<span class="bdg">${BADGE[u.rank]}</span>` : ''}${esc(label)}</span>
      <span class="muted msub">${u.rank === 'owner' ? '@Niam' : u.online ? 'online' : ''}</span></div>`;
  }).join('') + '<div class="hint">↑ ↓ to navigate · Enter or Tab to select · Esc to dismiss</div>';
  const r = ta.getBoundingClientRect();
  pop.style.left = Math.max(8, r.left) + 'px';
  pop.style.width = Math.min(380, innerWidth - 16) + 'px';
  pop.style.maxHeight = Math.max(140, r.top - 24) + 'px';
  pop.classList.add('open');
  pop.style.top = Math.max(8, r.top - pop.offsetHeight - 10) + 'px';
  const on = pop.querySelector('.mrow.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
function close() { if (pop) pop.classList.remove('open'); lastQ = null; }

function update() {
  if (!ta || dismissed) return;
  const caret = ta.selectionStart, m = /(^|\s)@([A-Za-z0-9_]{0,20})$/.exec(ta.value.slice(0, caret));
  if (!m) return close();
  const q = m[2];
  start = caret - q.length - 1;
  if (Date.now() - lastLoad > 20000) { lastLoad = Date.now(); A.loadDir().then(() => { if (ta && document.activeElement === ta) { items = candidates(q); if (items.length) paint(q); } }).catch(() => {}); }
  items = candidates(q);
  if (!items.length) return close();
  if (q !== lastQ) sel = 0;
  lastQ = q; sel = Math.min(sel, items.length - 1);
  paint(q);
}
function choose(i) {
  const u = items[i]; if (!u || !ta) return;
  const before = ta.value.slice(0, start), after = ta.value.slice(ta.selectionStart);
  const insert = '@' + u.username + (after.startsWith(' ') ? '' : ' ');
  ta.value = before + insert + after;
  const pos = before.length + 1 + u.username.length + 1;
  ta.focus(); ta.setSelectionRange(pos, pos);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  close();
}

function attach() {
  const t = document.getElementById('mi'); if (!t || t.dataset.mentions) return;
  t.dataset.mentions = '1'; ta = t; dismissed = false; close();
  t.addEventListener('input', () => { dismissed = false; update(); });
  t.addEventListener('click', update);
  t.addEventListener('keyup', e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) update(); });
  t.addEventListener('blur', () => setTimeout(close, 120));
  t.addEventListener('keydown', e => {
    if (!isOpen() || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; paint(lastQ || ''); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); choose(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismissed = true; close(); }
  }, true);
}
const prevAfterComposer = H.afterComposer;
H.afterComposer = () => { if (prevAfterComposer) prevAfterComposer(); attach(); };
addEventListener('resize', () => { if (isOpen()) update(); });
if (S.me && document.getElementById('mi')) attach();
})();
