"use strict";

// ---------- @-mention: a message starting with "@<session> " goes to that session instead ----------

// Other open sessions that can be named: [{ s, key }] with key = name or id, longest first.
function mentionKeys() {
  const keys = [];
  for (const s of sessions) {
    if (s.id === activeId) continue;
    if (s.name) keys.push({ s, key: s.name });
    keys.push({ s, key: s.id });
  }
  return keys.sort((a, b) => b.key.length - a.key.length);
}

// "@Bee text", "@bee: text" -> { to, name, message }; null when no other session matches (normal prompt).
function parseMention(text) {
  if (!text.startsWith("@")) return null;
  const lower = text.toLowerCase();
  for (const { s, key } of mentionKeys()) {
    const k = `@${key.toLowerCase()}`;
    if (!lower.startsWith(k)) continue;
    const m = /^\s*[:,]?\s*([\s\S]+)$/.exec(text.slice(k.length));
    if (m && /^[\s:,]/.test(text.slice(k.length))) return { to: s.id, name: sessionLabel(s), message: m[1].trim() };
  }
  return null;
}

async function sendMention(mention) {
  if (pendingImages.length) return systemLine("Images can only go to this session", true);
  try {
    const r = await command({ type: "aiweb_mention", to: mention.to, message: mention.message });
    input.value = "";
    autosize();
    systemLine(`→ ${mention.name}: ${mention.message.slice(0, 80)} (${r.disposition})`);
    const line = log.lastElementChild;
    line.classList.add("link");
    line.title = `Switch to ${mention.name}`;
    line.addEventListener("click", () => activate(mention.to));
  } catch (err) {
    systemLine(err.message, true);
  }
  input.focus();
}

// ---------- autocomplete popup (typing "@" at the very start of the box) ----------

const mentionPop = el("ul", "mention-pop");
mentionPop.hidden = true;
$("composer").append(mentionPop);
let mentionChoices = [];
let mentionIndex = 0;

function mentionPick(i) {
  const c = mentionChoices[i];
  if (!c) return;
  input.value = `@${c.key} `;
  mentionClose();
  input.focus();
  autosize();
}

function mentionClose() {
  mentionPop.hidden = true;
  mentionChoices = [];
}

function mentionHighlight() {
  [...mentionPop.children].forEach((li, i) => li.classList.toggle("on", i === mentionIndex));
}

function mentionUpdate() {
  const q = input.value.slice(1).toLowerCase();
  const typed = input.value.startsWith("@") && !input.value.includes("\n");
  const seen = new Set();
  mentionChoices = typed
    ? sessions.filter((s) => s.id !== activeId && !seen.has(s.id) && seen.add(s.id))
        .map((s) => ({ s, key: s.name || s.id }))
        .filter((c) => c.key.toLowerCase().startsWith(q) || c.s.id.startsWith(q))
    : [];
  mentionPop.replaceChildren();
  mentionPop.hidden = !mentionChoices.length;
  mentionChoices.forEach((c, i) => {
    const li = el("li", "", `${c.key} · ${folderName(c.s.cwd)}`);
    li.addEventListener("mousedown", (e) => {
      e.preventDefault();
      mentionPick(i);
    });
    mentionPop.append(li);
  });
  mentionIndex = 0;
  mentionHighlight();
}

input.addEventListener("input", mentionUpdate);
input.addEventListener("blur", mentionClose);
input.addEventListener("keydown", (e) => {
  if (mentionPop.hidden) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) mentionIndex = (mentionIndex + step + mentionChoices.length) % mentionChoices.length;
  else if (e.key === "Tab" || e.key === "Enter") mentionPick(mentionIndex);
  else if (e.key === "Escape") mentionClose();
  else return;
  e.preventDefault();
  e.stopImmediatePropagation();
  mentionHighlight();
});
