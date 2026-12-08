// Voice for the page: Android SpeechRecognizer (mic -> text events to window.aiwebVoice) and TextToSpeech (read replies aloud).
package io.github.aiweb.android;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import java.util.ArrayList;
import org.json.JSONException;
import org.json.JSONObject;

final class Voice {
    static final int ASK_MIC = 3;
    private final MainActivity act;
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private boolean ttsReady;
    private final ArrayList<String> pending = new ArrayList<>(); // chunks asked for before the engine was ready
    private int queued; // chunks handed to the engine and not finished yet

    Voice(MainActivity act) {
        this.act = act;
    }

    // Main thread. Asks for the microphone first if needed; the answer arrives in onPermission.
    void start() {
        if (Build.VERSION.SDK_INT >= 23 && act.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            act.requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, ASK_MIC);
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(act)) { send("error", "Speech recognition is not available on this device."); send("end", ""); return; }
        stop();
        recognizer = SpeechRecognizer.createSpeechRecognizer(act);
        recognizer.setRecognitionListener(new Listener(this));
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        recognizer.startListening(i);
    }

    void onPermission(int[] results) {
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) start();
        else { send("error", "Microphone permission was denied."); send("end", ""); }
    }

    void stop() {
        if (recognizer == null) return;
        recognizer.destroy();
        recognizer = null;
    }

    // Main thread. The page splits long text into chunks; each call queues one.
    void speak(String text, boolean replace) {
        if (replace) pending.clear();
        if (tts == null || !ttsReady) {
            pending.add(text);
            if (tts == null) tts = new TextToSpeech(act.getApplicationContext(), this::onTtsReady);
            return;
        }
        queued = replace ? 1 : queued + 1;
        tts.speak(text, replace ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, "aiweb");
    }

    private void onTtsReady(int status) {
        ttsReady = status == TextToSpeech.SUCCESS;
        if (!ttsReady) { pending.clear(); send("spoken", ""); return; }
        tts.setOnUtteranceProgressListener(new Progress(this));
        ArrayList<String> chunks = new ArrayList<>(pending);
        pending.clear();
        for (int i = 0; i < chunks.size(); i++) speak(chunks.get(i), i == 0);
    }

    // Engine thread: when the last queued chunk ends, tell the page (its button goes back to "Read aloud").
    void chunkDone() {
        act.runOnUiThread(() -> {
            if (queued > 0 && --queued == 0) send("spoken", "");
        });
    }

    void stopSpeaking() {
        pending.clear();
        queued = 0;
        if (tts != null && ttsReady) tts.stop();
    }

    void destroy() {
        stop();
        if (tts != null) tts.shutdown();
        tts = null;
    }

    void send(String type, String text) {
        try {
            String js = new JSONObject().put("type", type).put("text", text).toString();
            act.web.evaluateJavascript("window.aiwebVoice&&aiwebVoice(" + js + ")", null);
        } catch (JSONException ignored) {
            // cannot happen for plain strings
        }
    }

    private static final class Progress extends android.speech.tts.UtteranceProgressListener {
        private final Voice v;

        Progress(Voice v) {
            this.v = v;
        }

        @Override public void onStart(String id) { }
        @Override public void onDone(String id) { v.chunkDone(); }
        @Override @Deprecated public void onError(String id) { v.chunkDone(); }
    }

    // Static nested classes: javac 21 marks inner-class constructors in a way d8 34 cannot read.
    private static final class Listener implements RecognitionListener {
        private final Voice v;

        Listener(Voice v) {
            this.v = v;
        }

        @Override public void onPartialResults(Bundle b) { relay("partial", b); }
        @Override public void onResults(Bundle b) { relay("final", b); v.send("end", ""); }
        @Override public void onError(int code) {
            if (code != SpeechRecognizer.ERROR_NO_MATCH && code != SpeechRecognizer.ERROR_SPEECH_TIMEOUT) v.send("error", "Speech recognition failed (error " + code + ").");
            v.send("end", "");
        }
        private void relay(String type, Bundle b) {
            ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (r != null && !r.isEmpty()) v.send(type, r.get(0));
        }
        @Override public void onReadyForSpeech(Bundle b) { }
        @Override public void onBeginningOfSpeech() { }
        @Override public void onRmsChanged(float v) { }
        @Override public void onBufferReceived(byte[] b) { }
        @Override public void onEndOfSpeech() { }
        @Override public void onEvent(int t, Bundle b) { }
    }
}
