// AIWeb Android app: turns server events into notifications - a finished reply, a message from another
// session, a question waiting for an answer. Silent while the app is on screen.
package io.github.aiweb.android;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class Alerts {
    private static final String AGENT_PREFIX = "[Message from AIWeb session ";
    private static final int ID_REPLY = 1; // per session (tag = session id); a message shares it, questions do not
    private static final int ID_QUESTION = 2;
    private static final int ID_NOTICE = 3; // machine-wide notices (nightly report); tag NOTICE_TAG
    private static final String NOTICE_TAG = "aiweb-notice";
    private static final int MAX_TEXT = 600;

    private final Context ctx;
    private final Map<String, String> names = new HashMap<>(); // session id -> label
    private final Map<String, String> lastReply = new HashMap<>(); // session id -> last assistant text

    Alerts(Context ctx) {
        this.ctx = ctx;
    }

    void onEvent(String json) {
        if (json.startsWith("{\"type\":\"message_update\"")) return; // streaming deltas: the bulk of the traffic
        try {
            JSONObject e = new JSONObject(json);
            String sid = e.optString("sid", null);
            switch (e.optString("type")) {
                case "aiweb_sessions": readNames(e.optJSONArray("sessions")); break;
                case "message_end": rememberReply(sid, e.optJSONObject("message")); break;
                case "message_start": onUserMessage(sid, e.optJSONObject("message")); break;
                case "agent_settled": onSettled(sid, e.optBoolean("aborted")); break;
                case "extension_ui_request": onQuestion(sid, e); break;
                case "aiweb_notice": onNotice(e); break;
                case "aiweb_ui_closed": if (sid != null) ctx.getSystemService(NotificationManager.class).cancel(sid, ID_QUESTION); break; // answered elsewhere
                default: break;
            }
        } catch (JSONException ignored) {
            // not an event we understand
        }
    }

    private void readNames(JSONArray list) {
        if (list == null) return;
        for (int i = 0; i < list.length(); i++) {
            JSONObject s = list.optJSONObject(i);
            if (s == null) continue;
            String name = s.optString("name");
            if (name.isEmpty()) {
                String cwd = s.optString("cwd").replaceAll("[/\\\\]+$", "");
                name = cwd.substring(Math.max(cwd.lastIndexOf('/'), cwd.lastIndexOf('\\')) + 1);
            }
            names.put(s.optString("id"), name.isEmpty() ? s.optString("id") : name);
        }
    }

    private void rememberReply(String sid, JSONObject m) {
        if (sid == null || m == null || !"assistant".equals(m.optString("role"))) return;
        String text = text(m);
        if (!text.isEmpty()) lastReply.put(sid, text);
    }

    private void onSettled(String sid, boolean aborted) {
        String reply = lastReply.remove(sid);
        if (sid == null || aborted || !NotifySettings.on(ctx, NotifySettings.KEY_REPLIES)) return;
        post(sid, ID_REPLY, ctx.getString(R.string.alert_reply, label(sid)), reply != null ? reply : ctx.getString(R.string.alert_done));
    }

    private void onUserMessage(String sid, JSONObject m) {
        if (sid == null || m == null || !"user".equals(m.optString("role"))) return;
        String text = text(m);
        if (!text.startsWith(AGENT_PREFIX) || !NotifySettings.on(ctx, NotifySettings.KEY_MESSAGES)) return;
        int q1 = text.indexOf('"'), q2 = text.indexOf('"', q1 + 1), body = text.indexOf("]\n\n");
        String from = q1 > 0 && q2 > q1 && q2 < body ? text.substring(q1 + 1, q2) : ctx.getString(R.string.alert_other_session);
        post(sid, ID_REPLY, ctx.getString(R.string.alert_message, label(sid), from), body > 0 ? text.substring(body + 3) : text);
    }

    private void onQuestion(String sid, JSONObject r) {
        String method = r.optString("method");
        boolean asks = method.equals("confirm") || method.equals("select") || method.equals("input") || method.equals("editor");
        if (sid == null || !asks || !NotifySettings.on(ctx, NotifySettings.KEY_QUESTIONS)) return;
        String q = (r.optString("title") + "\n" + r.optString("message")).trim();
        post(sid, ID_QUESTION, ctx.getString(R.string.alert_question, label(sid)), q);
    }

    // A notice has no session: shown under the "messages" switch, tap opens the app.
    private void onNotice(JSONObject e) {
        if (!NotifySettings.on(ctx, NotifySettings.KEY_MESSAGES)) return;
        post(null, NOTICE_TAG, ID_NOTICE, e.optString("title", "AIWeb"), e.optString("text"));
    }

    private String label(String sid) {
        String n = names.get(sid);
        return n != null ? n : sid;
    }

    // Text parts of a message, joined.
    private static String text(JSONObject m) {
        Object content = m.opt("content");
        if (content instanceof String) return ((String) content).trim();
        if (!(content instanceof JSONArray)) return "";
        JSONArray parts = (JSONArray) content;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.length(); i++) {
            JSONObject p = parts.optJSONObject(i);
            if (p != null && "text".equals(p.optString("type"))) sb.append(p.optString("text")).append('\n');
        }
        return sb.toString().trim();
    }

    private void post(String sid, int id, String title, String text) {
        post(sid, sid, id, title, text);
    }

    private void post(String sid, String tag, int id, String title, String text) {
        if (Watcher.appVisible) return;
        if (text.length() > MAX_TEXT) text = text.substring(0, MAX_TEXT) + "…";
        Notification n = new Notification.Builder(ctx, Watcher.CHANNEL_ALERTS)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(Watcher.openApp(ctx, sid))
            .build();
        ctx.getSystemService(NotificationManager.class).notify(tag, id, n);
    }
}
