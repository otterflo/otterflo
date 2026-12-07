// The live interop harness's stand-in for the product API's key set (contracts/access-token.md,
// "Keys"): one Ed25519 key, served as a JWK Set at /.well-known/jwks.json. Its private key goes to
// KEY_FILE ({ kid, pem }) for the tests to sign access tokens with. Development only.
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.env.JWKS_PORT ?? 5604);
const keyFile = process.env.KEY_FILE;
if (!keyFile) throw new Error("KEY_FILE is not set");

const kid = "live-interop-1";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "EdDSA", use: "sig" };

createServer((request, response) => {
  if (request.url === "/.well-known/jwks.json") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ keys: [jwk] }));
    return;
  }
  response.writeHead(404);
  response.end();
}).listen(port, "127.0.0.1", () => {
  writeFileSync(keyFile, JSON.stringify({ kid, pem: privateKey.export({ format: "pem", type: "pkcs8" }) }), { mode: 0o600 });
  console.log(`jwks on ${port}`);
});
