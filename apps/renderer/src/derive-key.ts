// Prints the renderer's key for a service token read from stdin, so the token itself never has to
// be given to the renderer:
//   printf %s "$SERVICE_TOKEN" | node dist/derive-key.js
// Set the output as the renderer's RENDERER_KEY. The API derives the same key from its
// STORAGE_SERVICE_TOKEN; changing the token means deriving the key again.
import { deriveKey } from './auth.js';

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const token = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
if (token.length < 16) {
  console.error('Send the service token on stdin (at least 16 characters).');
  process.exit(1);
}
console.log(deriveKey(token).toString('hex'));
