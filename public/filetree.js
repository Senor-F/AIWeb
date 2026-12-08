"use strict";
// Persistent file tree panel on wide screens: lazy folders via GET files, open file, add path to message, F8 toggle.

const filesPanel = $("filesPanel");
const treeEl = $("fileTree");
const wideQuery = matchMedia("(min-width: 1000px)");
const expanded = new Set();
let treeRoot = "";
let panelOpen = store.get("aiweb-filesPanel") === "1";

async function fetchDir(path) {
  const params = new URLSearchParams({ path });
  if ($("treeHidden").checked) params.set("hidden", "1");
  const res = await fetch(`files?${params}`, { headers: { "X-AIWeb-Token": token } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Cannot open");
  return data;
}

function treeNote(text, depth) {
  const li = el("li", "tree-note", text);
  li.style.setProperty("--depth", depth);
  return li;
}

function treeRow(path, depth, icon, name, title, onClick) {
  const li = el("li");
  const row = el("div", "tree-row");
  row.style.setProperty("--depth", depth);
  const main = el("button", "tree-main");
  main.type = "button";
  main.title = title;
  main.append(el("span", "", icon), el("span", "fname", name));
  main.addEventListener("click", onClick);
  const add = el("button", "tree-add", "+");
  add.type = "button";
  add.title = add.ariaLabel = "Add path to message";
  add.addEventListener("click", () => {
    addPathToInput(path);
    input.focus();
  });
  row.append(main, add);
  li.append(row);
  return li;
}

async function fillDir(ul, path, depth) {
  ul.replaceChildren();
  try {
    const data = await fetchDir(path);
    for (const d of data.dirs) ul.append(folderRow(`${path}/${d.name}`, d.name, depth));
    for (const f of data.files) {
      const full = `${path}/${f.name}`;
      const title = `${full}\n${humanSize(f.size)} · ${ago(f.modified)}`;
      ul.append(treeRow(full, depth, "📄", f.name, title, () => openFile(full)));
    }
    if (!data.dirs.length && !data.files.length) ul.append(treeNote("empty", depth));
  } catch {
    ul.append(treeNote("Cannot open", depth));
  }
}

function folderRow(path, name, depth) {
  const sub = el("ul");
  let loaded = false;
  const li = treeRow(path, depth, "", name, path, async () => {
    if (expanded.has(path)) expanded.delete(path);
    else expanded.add(path);
    await syncFolder();
  });
  const arrow = li.querySelector(".tree-main span");
  async function syncFolder() {
    const open = expanded.has(path);
    arrow.textContent = `${open ? "▾" : "▸"} 📁`;
    sub.hidden = !open;
    if (open && !loaded) {
      loaded = true;
      await fillDir(sub, path, depth + 1);
    }
  }
  li.append(sub);
  syncFolder();
  return li;
}

async function rebuildTree() {
  treeRoot = cwd;
  $("treePath").textContent = shortPath(cwd);
  $("treePath").title = cwd;
  await fillDir(treeEl, cwd, 0);
}

function setPanel(open) {
  panelOpen = open;
  store.set("aiweb-filesPanel", open ? "1" : "0");
  syncPanel();
}

function syncPanel() {
  const show = panelOpen && wideQuery.matches;
  filesPanel.hidden = !show;
  document.body.classList.toggle("files-open", show);
  if (wideQuery.matches) $("filesBtn").setAttribute("aria-pressed", String(panelOpen));
  else $("filesBtn").removeAttribute("aria-pressed");
  if (show && cwd && treeRoot !== cwd) rebuildTree();
}

window.fileTreeToggle = () => {
  if (!wideQuery.matches) return false;
  setPanel(!panelOpen);
  return true;
};

$("treeClose").addEventListener("click", () => setPanel(false));
$("treeRefresh").addEventListener("click", () => cwd && rebuildTree());
$("treeHidden").addEventListener("change", () => cwd && rebuildTree());
wideQuery.addEventListener("change", syncPanel);
document.addEventListener("aiweb:cwd", (e) => {
  if (e.detail !== treeRoot) expanded.clear();
  syncPanel();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "F8" || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  if (document.querySelector(".picker:not([hidden]), .viewer:not([hidden])")) return;
  e.preventDefault();
  if (!window.fileTreeToggle()) $("filesBtn").click();
});
syncPanel();
