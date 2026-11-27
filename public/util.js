"use strict";

// ---------- helpers ----------

const $ = (id) => document.getElementById(id);
const log = $("log");
const input = $("input");
const sendBtn = $("send");
const stopBtn = $("stop");
const statusDot = $("statusDot");
const subtitle = $("subtitle");
const thinkingSelect = $("thinking");
const modelSelect = $("modelSelect");
const attachmentsEl = $("attachments");

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
};

// Carry over what this browser saved before the rename from PiWeb (token, recent folders, choices).
try {
  for (const key of ["token", "recent", "active", "auth", "engine"]) {
    const before = localStorage.getItem(`piweb-${key}`);
    if (before !== null && localStorage.getItem(`aiweb-${key}`) === null) localStorage.setItem(`aiweb-${key}`, before);
    localStorage.removeItem(`piweb-${key}`);
  }
} catch {
  // storage unavailable: nothing to carry over
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Plain http on another device is not a secure context: fall back.
    const ta = el("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

function copyButton(getText, label = "Copy") {
  const b = el("button", "ghost", label);
  b.type = "button";
  b.addEventListener("click", async () => {
    b.textContent = (await copyText(getText())) ? "Copied" : "Copy failed";
    setTimeout(() => (b.textContent = label), 1500);
  });
  return b;
}

// ---------- minimal, safe markdown ----------

function inline(s) {
  const codes = [];
  s = s.replace(/\u0000/g, "");
  s = s.replace(/`([^`\n]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = escapeHtml(s);
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(codes[i])}</code>`);
  return s;
}

function markdown(src) {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push(`<pre><code>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
      i++;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(
        `<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>` +
          rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("") +
          "</tbody></table>",
      );
      continue;
    }
    const listMatch = line.match(/^\s*([-*+]|\d+[.)])\s+/);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[1]);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
        if (m) items.push(m[2]);
        else if (lines[i].match(/^\s{2,}\S/) && items.length) items[items.length - 1] += " " + lines[i].trim();
        else break;
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<blockquote>${markdown(quote.join("\n"))}</blockquote>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(\s*(```|~~~|#{1,4}\s|>|[-*+]\s|\d+[.)]\s))/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    out.push(`<p>${para.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}

function renderMarkdownInto(node, text) {
  node.innerHTML = markdown(text);
  for (const pre of node.querySelectorAll("pre")) {
    const b = copyButton(() => pre.querySelector("code").textContent);
    b.classList.add("copy-code");
    pre.append(b);
  }
  linkFilePaths(node);
}

// A path to a file: absolute, ~/..., ./... or a/b.ext, ending in an extension; not a URL.
const PATH_RE = /(?:~\/|\.{1,2}\/|\/)?(?:[\w.@+-]+\/)*[\w@+-][\w.@+-]*\.[A-Za-z0-9]{1,8}/g;
const isFilePath = (t) => !/^[a-z]+:\/\//i.test(t) && (t.includes("/") || /\.(png|jpe?g|gif|webp|svg|pdf|html?|md|txt|json|log|csv|mp4|webm|mp3|wav|ogg)$/i.test(t));

function fileLink(path, label = path) {
  const a = el("span", "file-link", label);
  a.title = `Open ${path}`;
  a.addEventListener("click", () => openFile(path));
  return a;
}

// Inline code that is a path becomes tappable; so do paths in plain text.
function linkFilePaths(node) {
  for (const code of node.querySelectorAll("code")) {
    if (code.closest("pre")) continue;
    const t = code.textContent.trim();
    if (/^[^\s]+$/.test(t) && t.match(PATH_RE)?.[0] === t && isFilePath(t)) {
      code.classList.add("file-link");
      code.title = `Open ${t}`;
      code.addEventListener("click", () => openFile(t));
    }
  }
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest("code, pre, a, .file-link") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const tn of texts) {
    const str = tn.nodeValue;
    const parts = [];
    let last = 0;
    for (const m of str.matchAll(PATH_RE)) {
      const before = str[m.index - 1];
      if ((before && /[\w:]/.test(before)) || !isFilePath(m[0]) || !(m[0].startsWith("/") || m[0].startsWith("~/") || m[0].includes("/"))) continue;
      parts.push(document.createTextNode(str.slice(last, m.index)), fileLink(m[0]));
      last = m.index + m[0].length;
    }
    if (!parts.length) continue;
    parts.push(document.createTextNode(str.slice(last)));
    tn.replaceWith(...parts);
  }
}

