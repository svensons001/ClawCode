// Tests for the Obsidian vault helpers: path handling and the daily note format.
// Run: node --test client/obsidian.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");

const obsidian = require("./obsidian.js");

test("candidates start with Clowys vault", () => {
  const list = obsidian.candidates("/home/example");
  assert.equal(list[0], "/home/example/Obsidian/OpenClaw-Memory");
  assert.ok(list.every((p) => path.isAbsolute(p)));
});

test("the daily note path is vault/folder/date.md", () => {
  const file = obsidian.dailyNotePath("/vault", "Journal", "2027-01-01");
  assert.equal(file, "/vault/Journal/2027-01-01.md");
});

test("an empty note gets a heading and the date", () => {
  const now = new Date("2027-01-01T09:05:00");
  const text = obsidian.appendEntry("", "Vault verlinkt", now);
  assert.equal(text, "# 2027-01-01\n\n- 09:05 Vault verlinkt\n");
});

test("an existing note only gets a new line, without doubling blank lines", () => {
  const now = new Date("2027-01-01T17:30:00");
  const before = "# 2027-01-01\n\n- 09:05 erster Eintrag\n\n\n";
  const after = obsidian.appendEntry(before, "zweiter Eintrag\n", now);
  assert.equal(after, "# 2027-01-01\n\n- 09:05 erster Eintrag\n- 17:30 zweiter Eintrag\n");
});

test("an empty text is refused by appendToDaily", () => {
  assert.throws(() => obsidian.appendToDaily("   "), /text required|no vault configured/u);
});

test("status survives a missing vault", () => {
  const before = obsidian.loadSettings();
  const status = (() => {
    try {
      return obsidian.status();
    } catch (error) {
      assert.fail(String(error));
    }
  })();
  assert.equal(typeof status.exists, "boolean");
  assert.ok(Array.isArray(status.recent));
  assert.equal(before.noteLimit, obsidian.loadSettings().noteLimit);
});

test("the settings file lives in the config dir", () => {
  assert.ok(obsidian.SETTINGS_FILE.endsWith(path.join(".config", "clawcode", "obsidian.json")));
  assert.ok(obsidian.SETTINGS_FILE.startsWith(os.homedir()));
});
