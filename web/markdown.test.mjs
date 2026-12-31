// Tests for the markdown renderer. Pure functions, no DOM.
// Run: node --test web/markdown.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { markdown } from "./markdown.js";

test("escapes html", () => {
  const html = markdown('Ein <script>alert("x")</script> Text');
  assert.ok(!html.includes("<script>"), "raw script must not survive");
  assert.ok(html.includes("&lt;script&gt;"));
});

test("headings shift down so the session title stays h1", () => {
  assert.match(markdown("# Titel"), /<h2>Titel<\/h2>/);
  assert.match(markdown("## Abschnitt"), /<h3>Abschnitt<\/h3>/);
});

test("paragraphs and line breaks", () => {
  const html = markdown("Zeile eins\nZeile zwei\n\nNeuer Absatz");
  assert.match(html, /<p>Zeile eins<br \/>Zeile zwei<\/p>/);
  assert.match(html, /<p>Neuer Absatz<\/p>/);
});

test("lists", () => {
  assert.match(markdown("- eins\n- zwei"), /<ul><li>eins<\/li><li>zwei<\/li><\/ul>/);
  assert.match(markdown("1. eins\n2. zwei"), /<ol><li>eins<\/li><li>zwei<\/li><\/ol>/);
});

test("code block and inline code", () => {
  const block = markdown("```js\nconst a = 1 < 2;\n```");
  assert.match(block, /<pre class="code" data-lang="js"><code>const a = 1 &lt; 2;<\/code><\/pre>/);
  assert.match(markdown("ein `befehl` hier"), /<code>befehl<\/code>/);
});

test("table", () => {
  const html = markdown("| A | B |\n| --- | --- |\n| 1 | 2 |");
  assert.match(html, /<table>/);
  assert.match(html, /<th>A<\/th>/);
  assert.match(html, /<td>2<\/td>/);
});

test("links open in a new tab", () => {
  const html = markdown("Siehe [Repo](https://example.org/x).");
  assert.match(html, /<a href="https:\/\/example.org\/x" target="_blank" rel="noopener">Repo<\/a>/);
});

test("quotes and rules", () => {
  assert.match(markdown("> zitiert"), /<blockquote><p>zitiert<\/p><\/blockquote>/);
  assert.match(markdown("---"), /<hr \/>/);
});

test("emphasis", () => {
  assert.match(markdown("**fett** und ~~weg~~"), /<strong>fett<\/strong>/);
  assert.match(markdown("~~weg~~"), /<del>weg<\/del>/);
});

test("empty input is harmless", () => {
  assert.equal(markdown(""), "");
  assert.equal(markdown(null), "");
});
