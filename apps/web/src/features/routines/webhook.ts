/*
 * "Try it" on a webhook routine (W52): how a sender signs a request, in curl, Node and Python,
 * as contracts/routines.md ("Webhook") says: `Otterflo-Signature: t=<unix seconds>,v1=<hex>`,
 * where v1 is HMAC-SHA256 with the secret over `<t>.<raw body>`. The secret is never written
 * into a snippet: each reads it from OTTERFLO_WEBHOOK_SECRET, so a copied snippet holds none.
 */

export type SnippetLanguage = "curl" | "node" | "python";

export const SNIPPET_LANGUAGES: ReadonlyArray<{ id: SnippetLanguage; label: string }> = [
  { id: "curl", label: "curl" },
  { id: "node", label: "Node" },
  { id: "python", label: "Python" },
];

export const SECRET_VARIABLE = "OTTERFLO_WEBHOOK_SECRET";
export const SIGNATURE_HEADER = "Otterflo-Signature";
/** What a sender may send at most. */
export const MAX_BODY_BYTES = 256 * 1024;

const SAMPLE = '{"event":"test","message":"Hello from Otterflo"}';

/** A shell word in single quotes. */
function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export function signingSnippet(language: SnippetLanguage, url: string): string {
  switch (language) {
    case "curl":
      return [
        `BODY=${shellQuote(SAMPLE)}`,
        "TS=$(date +%s)",
        `SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$${SECRET_VARIABLE}" -r | cut -d' ' -f1)`,
        "",
        `curl -X POST ${shellQuote(url)} \\`,
        `  -H "Content-Type: application/json" \\`,
        `  -H "${SIGNATURE_HEADER}: t=$TS,v1=$SIG" \\`,
        `  -d "$BODY"`,
      ].join("\n");
    case "node":
      return [
        'import { createHmac } from "node:crypto";',
        "",
        `const body = JSON.stringify({ event: "test", message: "Hello from Otterflo" });`,
        "const t = Math.floor(Date.now() / 1000);",
        `const v1 = createHmac("sha256", process.env.${SECRET_VARIABLE}).update(\`\${t}.\${body}\`).digest("hex");`,
        "",
        `await fetch(${JSON.stringify(url)}, {`,
        '  method: "POST",',
        `  headers: { "Content-Type": "application/json", "${SIGNATURE_HEADER}": \`t=\${t},v1=\${v1}\` },`,
        "  body,",
        "});",
      ].join("\n");
    case "python":
      return [
        "import hashlib, hmac, json, os, time, urllib.request",
        "",
        'body = json.dumps({"event": "test", "message": "Hello from Otterflo"}).encode()',
        "t = str(int(time.time()))",
        `secret = os.environ["${SECRET_VARIABLE}"].encode()`,
        'v1 = hmac.new(secret, f"{t}.".encode() + body, hashlib.sha256).hexdigest()',
        "",
        `request = urllib.request.Request(${JSON.stringify(url)}, data=body, method="POST", headers={`,
        '    "Content-Type": "application/json",',
        `    "${SIGNATURE_HEADER}": f"t={t},v1={v1}",`,
        "})",
        "urllib.request.urlopen(request)",
      ].join("\n");
  }
}

/** What each answer from the hook means, for the deliveries' Status column. */
export const DELIVERY_STATUS: Record<202 | 429, { label: string; tone: "success" | "warning" }> = {
  202: { label: "202", tone: "success" },
  429: { label: "429", tone: "warning" },
};
