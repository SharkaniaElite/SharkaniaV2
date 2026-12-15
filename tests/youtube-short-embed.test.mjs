import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/youtube-short-embed.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { getYouTubeShortEmbedUrl } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
const id = "v80K6MqcZzE";
const expected = "https://www.youtube-nocookie.com/embed/" + id;

test("YouTube Shorts accept official HTTPS share URLs and drop tracking parameters", () => {
  assert.equal(getYouTubeShortEmbedUrl("https://youtube.com/shorts/" + id + "?si=rerjB2IJS0jyxmFu"), expected);
  assert.equal(getYouTubeShortEmbedUrl("https://www.youtube.com/shorts/" + id), expected);
  assert.equal(getYouTubeShortEmbedUrl("https://www.youtube.com/shorts/" + id + "/"), expected);
});

test("YouTube Shorts reject arbitrary origins, invalid IDs, paths, and markup", () => {
  for (const value of [undefined, "", "http://youtube.com/shorts/" + id, "https://youtube.com.evil.example/shorts/" + id, "https://youtube.com@evil.example/shorts/" + id, "https://user@youtube.com/shorts/" + id, "https://youtube.com:444/shorts/" + id, "https://youtube.com/shorts/tooShort", "https://youtube.com/shorts/" + id + "/extra", "https://youtube.com/shorts/" + id + "?autoplay=1", "https://youtube.com/shorts/" + id + "#foo", "https://rumble.com/embed/vabc/?pub=123", "<iframe src='https://youtube.com/shorts/" + id + "'></iframe>"]) {
    assert.equal(getYouTubeShortEmbedUrl(value), null, String(value));
  }
});

test("article renderer preserves vertical aspect ratio, fallback link and existing Rumble branch", () => {
  const page = readFileSync(new URL("../src/pages/blog-post.tsx", import.meta.url), "utf8");
  assert.ok(page.includes("getYouTubeShortEmbedUrl(block.value)"));
  assert.ok(page.includes("aspect-[9/16]"));
  assert.ok(page.includes("Ver en YouTube"));
  assert.ok(page.includes("getRumbleEmbedUrl(block.value)"));
});
