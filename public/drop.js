"use strict";

// Files from drag and drop, the attach button or paste. Images attach to the message (the agent
// sees them); any other file is uploaded to the session folder (.aiweb-uploads/) and its path is
// added to the message box, so the agent can open it. Loaded after app.js.

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // the server's request limit

function addPathToInput(path) {
  const v = input.value;
  input.value = v + (v && !/\s$/.test(v) ? "\n" : "") + path;
  autosize();
}

async function uploadFile(file) {
  if (!activeId) throw new Error("Start a session before adding files");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(`${file.name} is larger than 25 MB`);
  const res = await fetch(`upload?session=${encodeURIComponent(activeId)}`, {
    method: "POST",
    headers: { "X-AIWeb-Token": token, "X-File-Name": encodeURIComponent(file.name), "Content-Type": "application/octet-stream" },
    body: file,
  });
  if (res.status === 401) {
    showGate();
    throw new Error("Bad token");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.path) throw new Error(data.error || `Upload of ${file.name} failed`);
  return data.path;
}

function addFiles(files) {
  const list = [...files];
  addImages(list.filter((f) => f.type.startsWith("image/")));
  for (const file of list.filter((f) => !f.type.startsWith("image/"))) {
    $("hint").textContent = `Uploading ${file.name}…`;
    uploadFile(file)
      .then(addPathToInput)
      .catch((err) => systemLine(err.message, true))
      .finally(() => {
        $("hint").textContent = "Enter to send · Shift+Enter for a new line";
        input.focus();
      });
  }
}

// Drag and drop anywhere on the page; a frame and label show while files are over it.
const carriesFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
let dragDepth = 0;

window.addEventListener("dragenter", (e) => {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  if (dragDepth++ === 0) document.body.classList.add("dragging");
});
window.addEventListener("dragover", (e) => {
  if (!carriesFiles(e)) return;
  e.preventDefault(); // allow dropping instead of the browser opening the file
  e.dataTransfer.dropEffect = "copy";
});
window.addEventListener("dragleave", (e) => {
  if (!carriesFiles(e)) return;
  if (--dragDepth <= 0) {
    dragDepth = 0;
    document.body.classList.remove("dragging");
  }
});
window.addEventListener("drop", (e) => {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("dragging");
  if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
});
