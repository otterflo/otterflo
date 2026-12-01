#!/usr/bin/env node
// Checks an update's signature the way the app's updater does (src-tauri/src/updates.rs; Tauri's updater plugin with
// `requireSignedVersion`): a minisign signature by the update key, over the archive, with the release's version in its
// trusted comment. Any OS, Node only, so a release can be checked where it is signed (scripts/release-feed.sh) as well
// as on a Mac.
//
// Usage: verify-update.mjs <archive> <archive.sig> <public key> <version>
//   <public key>  as tauri.conf.json's plugins.updater.pubkey holds it (base64 of the minisign .pub file)
//   <archive.sig> as `tauri signer sign` writes it (base64 of the minisign .sig file)
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function lines(base64) {
  return Buffer.from(base64.trim(), "base64").toString("utf8").split("\n").map((line) => line.trimEnd());
}

function publicKey(pubkey) {
  const raw = Buffer.from(lines(pubkey)[1] ?? "", "base64");
  if (raw.length !== 42 || raw.subarray(0, 2).toString() !== "Ed") throw new Error("not a minisign public key");
  const key = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: raw.subarray(10).toString("base64url") },
    format: "jwk",
  });
  return { id: raw.subarray(2, 10), key };
}

/**
 * Throws unless `signature` (the .sig file's text) signs `archive` (bytes) with `pubkey` for `version`.
 * Returns the trusted comment.
 */
export function verifyUpdate(archive, signature, pubkey, version) {
  const { id, key } = publicKey(pubkey);
  const [, encoded, comment, encodedGlobal] = lines(signature);
  const raw = Buffer.from(encoded ?? "", "base64");
  if (raw.length !== 74) throw new Error("not a minisign signature");
  const algorithm = raw.subarray(0, 2).toString();
  if (algorithm !== "ED" && algorithm !== "Ed") throw new Error(`unknown signature algorithm ${algorithm}`);
  if (!raw.subarray(2, 10).equals(id)) throw new Error("signed with another key than the app's");
  // "ED": the signature is over the archive's BLAKE2b-512 (minisign's prehashed form, which Tauri writes).
  const message = algorithm === "ED" ? createHash("blake2b512").update(archive).digest() : archive;
  if (!verify(null, message, key, raw.subarray(10))) throw new Error("the signature doesn't match the archive");
  const prefix = "trusted comment: ";
  if (!comment?.startsWith(prefix)) throw new Error("the signature has no trusted comment");
  const trusted = comment.slice(prefix.length);
  const global = Buffer.from(encodedGlobal ?? "", "base64");
  if (!verify(null, Buffer.concat([raw.subarray(10), Buffer.from(trusted)]), key, global)) {
    throw new Error("the trusted comment isn't signed");
  }
  if (!trusted.split("\t").includes(`version:${version}`)) {
    throw new Error(`the signature isn't for version ${version} (${trusted})`);
  }
  return trusted;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [archive, sig, pubkey, version] = process.argv.slice(2);
  if (!version) {
    console.error("usage: verify-update.mjs <archive> <archive.sig> <public key> <version>");
    process.exit(2);
  }
  try {
    verifyUpdate(readFileSync(archive), readFileSync(sig, "utf8"), pubkey, version);
    console.log(`verify-update: ${archive} is signed by the app's update key for ${version}`);
  } catch (error) {
    console.error(`verify-update: ${archive}: ${error.message}`);
    process.exit(1);
  }
}
