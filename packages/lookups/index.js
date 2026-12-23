// Otterflo's built-in lookups (README.md): lookups.json as it is, frozen, with a few pure helpers
// for what a call may cost. Plain JavaScript with its types next to it (index.d.ts), so Node,
// TypeScript and Vite all read it with no build step. No dependencies.
import catalog from './lookups.json' with { type: 'json' };

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) freeze(inner);
    Object.freeze(value);
  }
  return value;
}

freeze(catalog);

export const LOOKUPS_VERSION = catalog.version;
export const LOOKUP_CATEGORIES = catalog.categories;
export const LOOKUP_PLATFORMS = catalog.platforms;
export const LOOKUPS = catalog.lookups;

const byId = new Map(LOOKUPS.map((entry) => [entry.id, entry]));
const categoryById = new Map(LOOKUP_CATEGORIES.map((category) => [category.id, category]));
const platformById = new Map(LOOKUP_PLATFORMS.map((platform) => [platform.id, platform]));

export function lookupById(id) {
  return byId.get(id);
}

export function lookupCategoryById(id) {
  return categoryById.get(id);
}

export function lookupPlatformById(id) {
  return platformById.get(id);
}

/** The lookups of a category, in catalog order. */
export function lookupsInCategory(category) {
  return LOOKUPS.filter((entry) => entry.category === category);
}

/** An input's value, else the schema's default for it, else undefined. */
function valueOf(entry, input, key) {
  const value = input?.[key];
  if (value !== undefined && value !== null) return value;
  return entry.input.properties?.[key]?.default;
}

export function priceFor(entry, price, input) {
  for (const variant of price.variants ?? []) {
    const matches = Object.entries(variant.when).every(([key, want]) => valueOf(entry, input, key) === want);
    if (matches) {
      const { when: _when, ...rest } = variant;
      return { ...rest, missesCharged: price.missesCharged };
    }
  }
  return price;
}

/** How many units a call may use at most under `price`: from `unitsFrom` (its default when left out; a list's items), blocks rounded up. */
export function unitsFor(entry, price, input) {
  if (!price.unitsFrom) return 1;
  const value = valueOf(entry, input, price.unitsFrom);
  const raw = Array.isArray(value) ? value.length : Number(value);
  const count = Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : 1;
  if (price.unit === 'results') return Math.ceil(count / (price.per && price.per > 0 ? price.per : 1));
  return count;
}

export function holdMicros(entry, price, input) {
  const applied = priceFor(entry, price, input);
  return unitsFor(entry, applied, input) * applied.micros;
}

export function lookupsAnsweredBy(provider) {
  return LOOKUPS.filter((entry) => entry.answerProviders.includes(provider)).map((entry) => entry.id);
}
