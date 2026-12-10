// A router module that is there but broken: it imports a module that isn't (router-hook.spec.ts).
import './not-built.js';

export function createRouter() {
  return null;
}
