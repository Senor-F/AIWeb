// Machine-wide notices (aiweb_notice, e.g. the nightly guard report): server record + web alert.
// Run: node tests/notice.test.mjs  (headless, < 1 s; exits 1 on failure)
import { readFileSync } from "node:fs";
import { noticeRecord } from "../sessions.mjs";

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> ${got}`}`); if (!ok) failed = 1; };

const r = noticeRecord({ type: "aiweb_notice", title: " Nightly ", text: "x".repeat(3000), session: "s" });
check("server record: trimmed, capped, no session", r.type === "aiweb_notice" && r.title === "Nightly" && r.text.length === 2000 && !r.sid, JSON.stringify(r).slice(0, 80));
check("server refuses no title / bad text", !noticeRecord({ title: " ", text: "a" }) && !noticeRecord({ title: "t", text: 5 }), "accepted");

const src = readFileSync(new URL("../public/notify.js", import.meta.url), "utf8");
const web = new Function("sessions", "activeId", "location", "$", `${src}; return { notifyDetect };`)([], null, { port: "" }, () => null);
const a = web.notifyDetect({ type: "aiweb_notice", title: "Nightly", text: "2 new" });
check("web: notice becomes a message alert with no session", a && a.sid === null && a.kind === "message" && a.body === "2 new", JSON.stringify(a));
check("web: other sessionless events stay silent", web.notifyDetect({ type: "agent_settled" }) === null, "alerted");
process.exit(failed);
