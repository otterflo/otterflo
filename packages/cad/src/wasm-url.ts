/*
 * The geometry kernel's .wasm as a URL, for Vite builds (the web app): fetch it and hand the bytes
 * to the runtime as `assets[KERNEL_WASM]`, since the sandbox can't fetch anything itself.
 * `?url` is Vite's; Node and the CLI never import this file.
 */
export { default as kernelWasmUrl } from "manifold-3d/manifold.wasm?url";
