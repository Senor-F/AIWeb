"use strict";

// ---------- composer ----------

function autosize() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}
input.addEventListener("input", autosize);

const touch = matchMedia("(pointer: coarse)").matches;
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !touch && !e.isComposing) {
    e.preventDefault();
    $("composer").requestSubmit();
  }
});

// Wait until the active session reports idle (Claude Code's stop returns before it settles).
async function waitIdle(ms = 15000) {
  const end = Date.now() + ms;
  while (busy && Date.now() < end) await new Promise((r) => setTimeout(r, 200));
}

// now=false: send, or steer if Pi is busy. now=true: stop the current work first, then send.
async function sendMessage(now) {
  let message = input.value.trim();
  if (!message && !pendingImages.length) return;
  const mention = parseMention(message);
  if (mention) return sendMention(mention);
  const cmd = { type: "prompt", message };
  if (pendingImages.length) cmd.images = pendingImages.map(({ data, mimeType }) => ({ type: "image", data, mimeType }));
  sendBtn.disabled = true;
  $("sendNow").disabled = true;
  try {
    if (now && busy) {
      // Earlier queued messages go first, so nothing typed is lost.
      const queued = await command({ type: "clear_queue" });
      const earlier = [...(queued?.steering || []), ...(queued?.followUp || [])];
      if (earlier.length) cmd.message = message = [...earlier, message].filter(Boolean).join("\n\n");
      await command({ type: "abort" });
      await waitIdle();
    }
    if (busy) cmd.streamingBehavior = "steer";
    const result = await command(cmd);
    input.value = "";
    pendingImages = [];
    attachmentsEl.replaceChildren();
    autosize();
    if (result?.command) return; // a /command: its result arrives as an aiweb_command_result event
    if (result?.disposition === "started") setBusy(true);
    const current = activeSession();
    if (chatIsEmpty && message && current && !current.name) {
      chatIsEmpty = false;
      command({ type: "set_session_name", name: message.replace(/\s+/g, " ").slice(0, 48) }).catch(() => {});
    }
  } catch (err) {
    const s = activeSession();
    if (/No API key found/.test(err.message) && s?.engine === "pi") {
      systemLine(
        s.auth === "subscription"
          ? "Claude plan is not logged in. In a terminal run: PI_CODING_AGENT_DIR=~/.pi/agent-subscription pi auth login anthropic, or switch Billing to API credits."
          : "API credits are not set up. In a terminal run: pi auth login anthropic --api-key, or switch Billing to Claude plan.",
        true,
      );
    } else systemLine(err.message, true);
  } finally {
    sendBtn.disabled = false;
    $("sendNow").disabled = false;
    input.focus();
  }
}

$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  sendMessage(false);
});
$("sendNow").addEventListener("click", () => sendMessage(true));

stopBtn.addEventListener("click", async () => {
  stopBtn.disabled = true;
  try {
    const queued = await command({ type: "clear_queue" });
    const restored = [...(queued?.steering || []), ...(queued?.followUp || [])].join("\n");
    if (restored) {
      input.value = restored + (input.value ? `\n${input.value}` : "");
      autosize();
    }
    await command({ type: "abort" });
  } catch (err) {
    systemLine(err.message, true);
  } finally {
    stopBtn.disabled = false;
  }
});

$("newChat").addEventListener("click", async () => {
  if (busy && !window.confirm("Pi is still working. Stop and start a new chat?")) return;
  try {
    if (busy) await command({ type: "abort" });
    const r = await command({ type: "new_session" });
    if (r?.cancelled) return systemLine("New chat was cancelled by an extension.");
    await refreshState();
    await loadHistory();
  } catch (err) {
    systemLine(err.message, true);
  }
});

modelSelect.addEventListener("change", async () => {
  const key = modelSelect.value;
  const cut = key.indexOf("/");
  try {
    await command({ type: "set_model", provider: key.slice(0, cut), modelId: key.slice(cut + 1) });
    await refreshState(); // name and thinking levels follow the model
  } catch (err) {
    systemLine(err.message, true);
    if (model) modelSelect.value = modelKey(model);
  }
});

thinkingSelect.addEventListener("change", () => {
  command({ type: "set_thinking_level", level: thinkingSelect.value }).catch((err) => systemLine(err.message, true));
});

function addImages(files) {
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    const reader = new FileReader();
    reader.onload = () => {
      const [, data] = String(reader.result).split(",");
      const item = { data, mimeType: file.type };
      pendingImages.push(item);
      const thumb = el("div", "thumb");
      const img = el("img");
      img.src = reader.result;
      img.alt = file.name;
      const remove = el("button", "", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove image");
      remove.addEventListener("click", () => {
        pendingImages = pendingImages.filter((p) => p !== item);
        thumb.remove();
      });
      thumb.append(img, remove);
      attachmentsEl.append(thumb);
    };
    reader.readAsDataURL(file);
  }
}
$("fileInput").addEventListener("change", (e) => {
  addFiles(e.target.files);
  e.target.value = "";
});
input.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});

// ---------- start ----------

token = readToken();
if (token) connect();
else showGate();
