"use strict";

// Message times: each user message and each reply with text shows its clock time (full date and
// time on hover), and a date line ("Today", "Yesterday", "Fri, 27 Nov 2026") marks where the day
// changes. Messages carry `timestamp` in ms; old ones without it simply show no time.

let lastStampDay = null;

// Call whenever the chat log is cleared.
function resetStamps() {
  lastStampDay = null;
}

function dayLabel(d) {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  const opts = { weekday: "short", day: "numeric", month: "short" };
  if (d.getFullYear() !== today.getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString([], opts);
}

// Put a date line before `node` (already in the log) when its day differs from the previous one.
function markDay(node, ts) {
  if (!ts) return;
  const d = new Date(ts);
  if (d.toDateString() === lastStampDay) return;
  lastStampDay = d.toDateString();
  const line = document.createElement("div");
  line.className = "day-line";
  line.textContent = dayLabel(d);
  node.before(line);
}

// A small <time> element with the clock time, or null when the message has no time.
function timeTag(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  const t = document.createElement("time");
  t.className = "stamp";
  t.dateTime = d.toISOString();
  t.title = d.toLocaleString([], { dateStyle: "full", timeStyle: "medium" });
  t.textContent = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return t;
}
