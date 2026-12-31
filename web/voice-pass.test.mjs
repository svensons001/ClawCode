// Tests for the voice pass. No network, no real model: `generate` is injected.
// Run: node --test web/voice-pass.test.mjs
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "voice-test-"));
process.env.CLAWCODE_VOICE_SETTINGS = join(dir, "voice.json");
process.env.CLAWCODE_VOICE_CACHE = join(dir, "cache.json");

const voice = await import("./voice-pass.mjs");

before(() => {
  voice.saveSettings({ mode: "voice", model: "test/model", budgetMs: 2000, maxRewriteChars: 400, maxPerRequest: 3 });
  voice.resetPause();
});

const settings = () => voice.loadSettings();

test("settings round trip", () => {
  const s = settings();
  assert.equal(s.mode, "voice");
  assert.equal(s.model, "test/model");
  assert.equal(voice.enabled(s), true);
});

test("guards keep code, tables, links and long text verbatim", () => {
  assert.equal(voice.guardReason("Hier ist Code:\n```js\nx()\n```", settings()), "code-block");
  assert.equal(voice.guardReason("| a | b |\n| 1 | 2 |", settings()), "table");
  assert.equal(voice.guardReason("a https://x.y b https://x.z c https://x.w", settings()), "many-links");
  assert.equal(voice.guardReason("", settings()), "empty");
  assert.equal(voice.guardReason("x".repeat(500), settings()), "too-long");
  assert.equal(voice.guardReason("Ein kurzer Satz ohne Sonderfaelle.", settings()), null);
});

test("facts must survive the rewrite", () => {
  const original = "Der Lauf dauerte 42 Minuten und schrieb 7 Dateien nach /tmp/out.";
  assert.equal(voice.keepsFacts(original, "Der Lauf dauerte 42 Minuten und schrieb 7 Dateien nach /tmp/out."), true);
  assert.equal(voice.keepsFacts(original, "Der Lauf dauerte lange und schrieb Dateien nach /tmp/out."), false);
});

test("rewrites and caches one answer", async () => {
  let calls = 0;
  const generate = async () => {
    calls++;
    return "Kurz gesagt: es funktioniert.";
  };
  const first = await voice.rewrite({ text: "Im Kern funktioniert die Sache gut, wie wir gesehen haben.", settings: settings(), generate });
  assert.equal(first.changed, true);
  assert.equal(first.text, "Kurz gesagt: es funktioniert.");
  const second = await voice.rewrite({ text: "Im Kern funktioniert die Sache gut, wie wir gesehen haben.", settings: settings(), generate });
  assert.equal(second.reason, "cached");
  assert.equal(calls, 1, "second call comes from the cache");
});

test("fails open and pauses after a failure", async () => {
  voice.resetPause();
  const draft = "Ein anderer Satz, der umformuliert werden soll.";
  const broken = await voice.rewrite({ text: draft, settings: settings(), generate: async () => { throw new Error("boom"); } });
  assert.equal(broken.changed, false);
  assert.equal(broken.text, draft);
  assert.equal(voice.paused(), true);
  const duringPause = await voice.rewrite({ text: "Noch ein Satz fuer den Test.", settings: settings(), generate: async () => "egal" });
  assert.equal(duringPause.reason, "paused");
  voice.resetPause();
});

test("keeps the draft when the model changes facts", async () => {
  const draft = "Der Bau dauerte 12 Minuten.";
  const out = await voice.rewrite({ text: draft, settings: settings(), generate: async () => "Der Bau dauerte eine Weile." });
  assert.equal(out.changed, false);
  assert.equal(out.reason, "facts-changed");
});

test("only finished assistant text parts are touched", async () => {
  const messages = [
    { type: "assistant", time: { completed: 1 }, content: [{ type: "text", text: "Fertiger Satz mit Inhalt fuer den Pass." }] },
    { type: "assistant", time: {}, content: [{ type: "text", text: "Laufender Satz, der nicht angefasst wird." }] },
    { type: "user", time: { completed: 1 }, content: [{ type: "text", text: "Frage des Nutzers bleibt." }] },
  ];
  const count = await voice.rewriteMessages(messages, {
    settings: settings(),
    generate: async () => "Umformuliert.",
  });
  assert.equal(count, 1);
  assert.equal(messages[0].content[0].voice, true);
  assert.equal(messages[0].content[0].original, "Fertiger Satz mit Inhalt fuer den Pass.");
  assert.equal(messages[1].content[0].text, "Laufender Satz, der nicht angefasst wird.");
  assert.equal(messages[2].content[0].text, "Frage des Nutzers bleibt.");
});
