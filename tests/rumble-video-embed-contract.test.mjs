import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("Rumble URL validator allows only the exact trusted iframe host and path", () => {
  const inputs = [
    "https://rumble.com/embed/v7h8wg0/?pub=4par2u",
    " https://rumble.com/embed/v7h8wg0/?pub=4par2u ",
    "https://rumble.com/embed/v7h8wg0/",
    "http://rumble.com/embed/v7h8wg0/?pub=4par2u",
    "https://evil.example/embed/v7h8wg0/?pub=4par2u",
    "https://rumble.com.evil.example/embed/v7h8wg0/?pub=4par2u",
    "https://rumble.com/embed/v7h8wg0/?pub=4par2u&autoplay=1",
    "https://rumble.com/embed/../../dashboard/?pub=4par2u",
    "https://rumble.com/v7jf9di-wpt-global-video.html",
    "javascript:alert(1)",
    "https://rumble.com/embed/v7h8wg0/?pub=<img>",
  ];
  const script = 'import { getRumbleEmbedUrl } from "./src/lib/rumble-embed.ts"; console.log(JSON.stringify(JSON.parse(process.argv[1]).map(getRumbleEmbedUrl)))';
  const result = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", script, JSON.stringify(inputs)], {
    cwd: new URL("../", import.meta.url),
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), [
    "https://rumble.com/embed/v7h8wg0/?pub=4par2u",
    "https://rumble.com/embed/v7h8wg0/?pub=4par2u",
    null, null, null, null, null, null, null, null, null,
  ]);
});

test("The public article and admin editor keep native videos while allowing Rumble embeds", () => {
  const article = read("src/pages/blog-post.tsx");
  const editor = read("src/components/admin/blog-editor.tsx");
  assert.match(article, /getRumbleEmbedUrl\(block\.value\)/);
  assert.match(article, /<iframe/);
  assert.match(article, /allowFullScreen/);
  assert.match(article, /className="block w-full aspect-video"/);
  assert.match(article, /<source src=\{block\.value\}/);
  assert.match(editor, /getRumbleEmbedUrl\(block\.value\)/);
  assert.match(editor, /<iframe/);
  assert.match(editor, /<source src=\{block\.value\}/);
});
