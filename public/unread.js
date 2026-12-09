// Unread alert counts per session: session-list pills and a "(N) " page-title prefix. Fed by notifyDetect (notify.js).

const unreadCounts = new Map(); // session id -> unread alerts

const unreadLooked = () => !document.hidden && document.hasFocus();

// Drops counts of sessions that no longer exist; returns the total.
function unreadTotal() {
  let total = 0;
  for (const [sid, n] of unreadCounts) {
    if (sessions.some((s) => s.id === sid)) total += n;
    else unreadCounts.delete(sid);
  }
  return total;
}

// Sets document.title from the active session plus the unread prefix; the only writer of the title.
function unreadApplyTitle() {
  const s = activeSession();
  const base = s ? `${sessionLabel(s)} · AIWeb` : "AIWeb";
  const total = unreadTotal();
  document.title = total ? `(${total}) ${base}` : base;
}

function unreadRender() {
  renderSessions();
  unreadApplyTitle();
}

function unreadAdd(a) {
  if (a.sid === activeId && unreadLooked()) return;
  unreadCounts.set(a.sid, (unreadCounts.get(a.sid) || 0) + 1);
  unreadRender();
}

// Clears the active session's count when the page is looked at; the caller re-renders (activate) or unreadOnLook does.
function unreadClear() {
  if (!unreadLooked() || !unreadCounts.delete(activeId)) return false;
  return true;
}

function unreadOnLook() {
  if (unreadClear()) unreadRender();
}

// Pill element for a session row (empty and hidden by CSS at 0).
function unreadPill(sid) {
  const n = unreadCounts.get(sid) || 0;
  const pill = el("span", "unread", n ? String(n) : "");
  if (n) {
    pill.title = `${n} unread`;
    pill.setAttribute("aria-label", `${n} unread`);
  }
  return pill;
}

window.addEventListener("focus", unreadOnLook);
document.addEventListener("visibilitychange", unreadOnLook);
