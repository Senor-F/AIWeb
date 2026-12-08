"use strict";

// ---------- file viewer ----------

const viewer = $("viewer");
const viewerBody = $("viewerBody");
let viewerUrl = null;
let viewerFile = null; // { blob, name, path } of what the viewer shows

const humanSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function base64Blob(data, type) {
  const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
  return new Blob([bytes], { type });
}

function closeViewer() {
  viewer.hidden = true;
  viewerBody.replaceChildren();
  $("viewerModes").replaceChildren();
  if (viewerUrl) URL.revokeObjectURL(viewerUrl);
  viewerUrl = null;
  viewerFile = null;
}
$("viewerClose").addEventListener("click", closeViewer);
// A tap on the empty area around the picture (or other content) closes the viewer too.
viewerBody.addEventListener("click", (e) => {
  if (e.target === viewerBody) closeViewer();
});

const TYPE_EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "image/bmp": ".bmp", "image/avif": ".avif", "image/svg+xml": ".svg" };

// File name to save under, with an extension the phone's gallery recognises.
function saveName(name, type) {
  const base = (name.split("/").pop() || "file").replace(/[\\/:*?"<>|]/g, "_");
  return /\.\w{1,5}$/.test(base) || !TYPE_EXT[type] ? base : base + TYPE_EXT[type];
}

// Download through a short-lived server link answered as an attachment: phones save that to
// Downloads/Files, where a blob link often does nothing.
$("viewerDownload").addEventListener("click", async (e) => {
  if (!viewerFile) return;
  const { blob, name, path } = viewerFile;
  e.target.disabled = true;
  try {
    const res = path
      ? await fetch(`download?${new URLSearchParams({ path, base: cwd })}`, { method: "POST", headers: { "X-AIWeb-Token": token } })
      : await fetch("download", {
          method: "POST",
          headers: { "X-AIWeb-Token": token, "Content-Type": blob.type || "application/octet-stream", "X-File-Name": encodeURIComponent(saveName(name, blob.type)) },
          body: blob,
        });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    const a = el("a");
    a.href = data.url;
    a.download = saveName(name, blob.type);
    document.body.append(a);
    a.click();
    a.remove();
  } catch (err) {
    systemLine(`Download failed: ${err.message}`, true);
  } finally {
    e.target.disabled = false;
  }
});

// Share sheet (save to Photos, send to another app or device). Browsers offer it only on HTTPS or localhost.
function shareableFile() {
  if (!viewerFile || !navigator.canShare) return null;
  const file = new File([viewerFile.blob], saveName(viewerFile.name, viewerFile.blob.type), { type: viewerFile.blob.type });
  return navigator.canShare({ files: [file] }) ? file : null;
}
$("viewerShare").addEventListener("click", async () => {
  const file = shareableFile();
  if (!file) return;
  try {
    await navigator.share({ files: [file], title: file.name });
  } catch (err) {
    if (err.name !== "AbortError") systemLine(`Share failed: ${err.message}`, true);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !viewer.hidden) closeViewer();
});

function setModes(modes) {
  const box = $("viewerModes");
  box.replaceChildren();
  if (modes.length < 2) return modes[0]?.show();
  const buttons = modes.map((m) => {
    const b = el("button", "ghost", m.label);
    b.type = "button";
    b.addEventListener("click", () => {
      buttons.forEach((x) => x.classList.toggle("on", x === b));
      m.show();
    });
    return b;
  });
  box.append(...buttons);
  buttons[0].click();
}

async function showText(blob) {
  const limit = 1024 * 1024;
  const text = await blob.slice(0, limit).text();
  const pre = el("pre", "", text + (blob.size > limit ? `\n\n… (first ${humanSize(limit)} of ${humanSize(blob.size)} shown; use Download for all)` : ""));
  viewerBody.replaceChildren(pre);
}

// Show any blob: images, HTML (scripts off), PDF, audio/video, text; otherwise offer the download.
// `path` is set when the blob is a file on the server, so Download need not upload it again.
async function openBlob(blob, name, info = "", path = null) {
  closeViewer();
  viewerUrl = URL.createObjectURL(blob);
  viewerFile = { blob, name, path };
  $("viewerName").textContent = name.split("/").pop() || name;
  $("viewerInfo").textContent = [info, humanSize(blob.size)].filter(Boolean).join(" · ");
  $("viewerShare").hidden = !shareableFile();
  viewer.hidden = false;
  const type = blob.type;
  if (type.startsWith("image/")) {
    const img = el("img");
    img.src = viewerUrl;
    img.alt = name;
    img.addEventListener("click", () => img.classList.toggle("actual"));
    viewerBody.replaceChildren(img);
  } else if (type === "text/html") {
    setModes([
      {
        label: "Page",
        show: () => {
          const frame = el("iframe");
          frame.setAttribute("sandbox", ""); // no scripts, no access to AIWeb
          frame.title = name;
          frame.src = viewerUrl;
          viewerBody.replaceChildren(frame);
        },
      },
      { label: "Source", show: () => showText(blob) },
    ]);
  } else if (type === "application/pdf") {
    const frame = el("iframe");
    frame.title = name;
    frame.src = viewerUrl;
    viewerBody.replaceChildren(frame);
  } else if (type.startsWith("video/") || type.startsWith("audio/")) {
    const media = el(type.startsWith("video/") ? "video" : "audio");
    media.controls = true;
    media.src = viewerUrl;
    viewerBody.replaceChildren(media);
  } else {
    // Unknown type: show it as text if it looks like text.
    const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
    const binary = head.some((b) => b === 0);
    if (!binary) await showText(blob);
    else viewerBody.replaceChildren(el("div", "vnote", "No preview for this kind of file. Use Download to save it."));
  }
}

async function openFile(path) {
  try {
    const res = await fetch(`file?${new URLSearchParams({ path, base: cwd })}`, { headers: { "X-AIWeb-Token": token } });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`${path}: ${err.error || res.statusText}`);
    }
    const full = decodeURIComponent(res.headers.get("X-File-Path") || path);
    await openBlob(await res.blob(), full, shortPath(full.split("/").slice(0, -1).join("/") || "/"), full);
  } catch (err) {
    systemLine(err.message, true);
  }
}

// ---------- files panel ----------

const filesSheet = $("filesSheet");
let filesAt = null;

function addButton(path) {
  const add = el("button", "sheet-add", "+");
  add.type = "button";
  add.title = add.ariaLabel = "Add path to message";
  add.addEventListener("click", () => {
    addPathToInput(path);
    input.focus();
  });
  return add;
}

async function listFiles(path) {
  const params = new URLSearchParams({ path });
  if ($("filesHidden").checked) params.set("hidden", "1");
  const res = await fetch(`files?${params}`, { headers: { "X-AIWeb-Token": token } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Cannot open folder");
  filesAt = data;
  $("filesPath").textContent = shortPath(data.path);
  $("filesUp").disabled = !data.parent;
  const list = $("filesList");
  list.replaceChildren();
  for (const d of data.dirs) {
    const li = el("li", "dir");
    const b = el("button");
    b.type = "button";
    b.append(el("span", "fname", d.name));
    b.addEventListener("click", () => listFiles(`${data.path}/${d.name}`).catch((err) => systemLine(err.message, true)));
    li.append(b, addButton(`${data.path}/${d.name}`));
    list.append(li);
  }
  for (const f of data.files) {
    const li = el("li");
    const b = el("button");
    b.type = "button";
    b.append(el("span", "fname", f.name), el("span", "fmeta", `${humanSize(f.size)} · ${ago(f.modified)}`));
    b.addEventListener("click", () => openFile(`${data.path}/${f.name}`));
    li.append(b, addButton(`${data.path}/${f.name}`));
    list.append(li);
  }
  if (!data.dirs.length && !data.files.length) list.append(el("li", "empty", "This folder is empty."));
  $("filesCount").textContent = `${data.dirs.length} folders · ${data.files.length} files`;
  list.scrollTop = 0;
}

$("filesBtn").addEventListener("click", async () => {
  if (window.fileTreeToggle?.()) return;
  try {
    await listFiles(cwd);
    filesSheet.hidden = false;
  } catch (err) {
    systemLine(err.message, true);
  }
});
$("filesClose").addEventListener("click", () => (filesSheet.hidden = true));
filesSheet.addEventListener("click", (e) => {
  if (e.target === filesSheet) filesSheet.hidden = true;
});
$("filesUp").addEventListener("click", () => filesAt?.parent && listFiles(filesAt.parent).catch(() => {}));
$("filesHidden").addEventListener("change", () => filesAt && listFiles(filesAt.path).catch(() => {}));

