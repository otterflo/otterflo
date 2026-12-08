//! Bytes a drive takes on this Mac: the files whose content is downloaded. Online-only files and
//! folders macOS hasn't listed yet are "dataless": they take no space, and walking into a dataless
//! folder would make the extension list it, so the walk skips them.

use std::path::Path;

/// `SF_DATALESS` from `<sys/stat.h>`: the file or folder has no local content yet.
const SF_DATALESS: u32 = 0x4000_0000;

pub fn bytes_on_this_mac(folder: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(folder) else { return 0 };
    let mut total = 0;
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else { continue };
        if is_dataless(&meta) {
            continue;
        }
        if meta.is_dir() {
            total += bytes_on_this_mac(&entry.path());
        } else if meta.is_file() {
            total += allocated(&meta);
        }
    }
    total
}

#[cfg(target_os = "macos")]
fn is_dataless(meta: &std::fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    meta.st_flags() & SF_DATALESS != 0
}

#[cfg(not(target_os = "macos"))]
fn is_dataless(_: &std::fs::Metadata) -> bool {
    let _ = SF_DATALESS;
    false
}

/// Bytes on disk, not the file's length: a sparse or partly downloaded file counts what it uses.
fn allocated(meta: &std::fs::Metadata) -> u64 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.blocks() * 512
    }
    #[cfg(not(unix))]
    {
        meta.len()
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn counts_downloaded_files_in_every_folder() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("Marketing/Assets")).unwrap();
        std::fs::write(dir.path().join("Marketing/plan.md"), vec![b'x'; 10_000]).unwrap();
        std::fs::write(dir.path().join("Marketing/Assets/logo.svg"), vec![b'x'; 5_000]).unwrap();
        let total = bytes_on_this_mac(dir.path());
        assert!(total >= 15_000, "{total}");
        assert!(total < 40_000, "{total}");
        assert_eq!(bytes_on_this_mac(&dir.path().join("missing")), 0);
    }
}
