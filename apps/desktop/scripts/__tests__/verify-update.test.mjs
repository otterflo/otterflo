import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { verifyUpdate } from "../verify-update.mjs";

// The updater tests' stand-in release (src-tauri/tests/updates_feed.rs): signed for 0.2.0 with a throwaway key.
const fixtures = new URL("../../src-tauri/tests/fixtures/updates/", import.meta.url);
const archive = readFileSync(new URL("Otterflo.app.tar.gz", fixtures));
const signature = readFileSync(new URL("Otterflo.app.tar.gz.sig", fixtures), "utf8");
const key = readFileSync(new URL("update.key.pub", fixtures), "utf8");
const other = readFileSync(new URL("other.key.pub", fixtures), "utf8");

test("an update signed with the app's key for its version checks out", () => {
  assert.match(verifyUpdate(archive, signature, key, "0.2.0"), /version:0\.2\.0/);
});

test("another key is refused", () => {
  assert.throws(() => verifyUpdate(archive, signature, other, "0.2.0"), /another key/);
});

test("another version is refused", () => {
  assert.throws(() => verifyUpdate(archive, signature, key, "0.2.1"), /isn't for version 0\.2\.1/);
});

test("a changed archive is refused", () => {
  const changed = Buffer.from(archive);
  changed[changed.length - 1] ^= 1;
  assert.throws(() => verifyUpdate(changed, signature, key, "0.2.0"), /doesn't match the archive/);
});

test("a changed trusted comment is refused", () => {
  const text = Buffer.from(signature.trim(), "base64").toString("utf8").replace("version:0.2.0", "version:9.9.9");
  assert.throws(
    () => verifyUpdate(archive, Buffer.from(text).toString("base64"), key, "9.9.9"),
    /trusted comment isn't signed/,
  );
});
