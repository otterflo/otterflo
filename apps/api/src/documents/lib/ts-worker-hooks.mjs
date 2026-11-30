// For the tests only: the document worker run from its TypeScript sources with Node's own type
// stripping (no native compiler in the thread, which can crash a process when the thread ends).
// Imports name the built files (`./extract.js`); this finds the source (`./extract.ts`) instead.
// The built API never loads it (services/document-workers.service.ts, workerEntry).
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.endsWith('.ts')) {
      const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
      if (existsSync(fileURLToPath(source))) return next(source.href, context);
    }
    return next(specifier, context);
  },
});
