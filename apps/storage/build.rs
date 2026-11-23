// sqlx::migrate! embeds the migrations at compile time. Rebuild when one is added or changed,
// so a new migration never ships in a binary that doesn't apply it.
fn main() {
    println!("cargo:rerun-if-changed=migrations");
}
