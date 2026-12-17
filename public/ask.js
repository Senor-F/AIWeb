// Agent questions (pi extension UI dialogs) as in-page sheets. Unlike window.confirm they do not block
// the page, so a question answered on another device (aiweb_ui_closed) closes here too.

const openAsks = new Map(); // request id -> sheet element

// Shows the question; answer(fields) is called once with the extension_ui_response fields.
function askShow(r, answer) {
  const sheet = document.createElement("div");
  sheet.className = "picker";
  sheet.dataset.sid = r.sid || "";
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  const box = document.createElement("div");
  box.className = "sheet ask";
  sheet.append(box);
  const title = document.createElement("h2");
  title.textContent = r.title || "Agent question";
  box.append(title);
  if (r.message) {
    const text = document.createElement("p");
    text.className = "ask-text";
    text.textContent = r.message;
    box.append(text);
  }
  const done = (fields) => {
    if (!openAsks.has(r.id)) return;
    askDrop(r.id);
    answer(fields);
  };
  askBody(r, box, done);
  sheet.addEventListener("keydown", (e) => e.key === "Escape" && done({ cancelled: true }));
  openAsks.set(r.id, sheet);
  document.body.append(sheet);
  (box.querySelector("textarea, input, button.send") || box.querySelector("button"))?.focus();
}

function askButton(label, cls, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function askBody(r, box, done) {
  const foot = document.createElement("div");
  foot.className = "sheet-foot ask-foot";
  const cancel = askButton("Cancel", "ghost", () => done({ cancelled: true }));
  if (r.method === "confirm") {
    foot.append(askButton("No", "ghost", () => done({ confirmed: false })), askButton("Yes", "send", () => done({ confirmed: true })));
  } else if (r.method === "select") {
    const list = document.createElement("div");
    list.className = "ask-options";
    for (const option of r.options || []) list.append(askButton(option, "ghost", () => done({ value: option })));
    box.append(list);
    foot.append(cancel);
  } else {
    const field = document.createElement(r.method === "editor" ? "textarea" : "input");
    field.value = r.prefill || "";
    if (r.placeholder) field.placeholder = r.placeholder;
    if (r.method === "input") field.addEventListener("keydown", (e) => e.key === "Enter" && done({ value: field.value }));
    box.append(field);
    foot.append(cancel, askButton("OK", "send", () => done({ value: field.value })));
  }
  box.append(foot);
}

// Removes the sheet without answering: answered elsewhere, timed out, or the turn ended.
function askDrop(id) {
  const sheet = openAsks.get(id);
  openAsks.delete(id);
  sheet?.remove();
}
