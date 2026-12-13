// Vite's `?url` imports, for src/wasm-url.ts when this package checks its own types.
declare module "*?url" {
  const url: string;
  export default url;
}
