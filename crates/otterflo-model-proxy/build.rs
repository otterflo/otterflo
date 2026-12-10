// Reads Otterflo's model prices (packages/model-prices/prices.json) before the crate compiles. A file
// that doesn't read as a price file, or holds a number that can't be a price, fails the build here
// (src/price_file.rs says what it checks), so nothing built with this crate ships a table it can't
// read: src/prices.rs reads the same file when it is first used. It also writes the cache-write
// multipliers as the constants pricing.rs has always had (`CACHE_WRITE_5M`, `CACHE_WRITE_1H`).
use std::path::Path;

#[allow(dead_code)]
#[path = "src/price_file.rs"]
mod price_file;

fn main() {
    let path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/model-prices/prices.json");
    println!("cargo:rerun-if-changed={}", path.display());
    println!("cargo:rerun-if-changed=src/price_file.rs");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|error| {
        panic!(
            "Can't read the model prices from {}: {error}",
            path.display()
        )
    });
    let file = price_file::parse(&text).unwrap_or_else(|problems| {
        panic!(
            "{} isn't a price file Otterflo can count with:\n{problems}",
            path.display()
        )
    });
    let writes = &file.cache_writes;
    let constants = format!(
        "/// Input written to the prompt cache for five minutes costs this many times the input price\n\
         /// (packages/model-prices/prices.json, `cacheWrites`).\n\
         pub const CACHE_WRITE_5M: f64 = {:?};\n\
         /// For an hour: the dearest way input is billed, which a call's worst case reserves it at.\n\
         pub const CACHE_WRITE_1H: f64 = {:?};\n",
        writes.five_minutes, writes.one_hour
    );
    let out =
        Path::new(&std::env::var("OUT_DIR").expect("cargo sets OUT_DIR")).join("cache_writes.rs");
    std::fs::write(&out, constants)
        .unwrap_or_else(|error| panic!("Can't write {}: {error}", out.display()));
}
