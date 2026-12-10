// Otterflo's model prices (README.md): prices.json as it is, frozen, for the product API. Plain
// JavaScript with its types next to it (index.d.ts), so Node, TypeScript and Vite all read it with no
// build step. The file's shape is checked when the model proxy crate compiles
// (crates/otterflo-model-proxy/src/price_file.rs), and cases.json pins the arithmetic on both sides.
import prices from './prices.json' with { type: 'json' };

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) freeze(inner);
    Object.freeze(value);
  }
  return value;
}

export default freeze(prices);
