//! Random bytes from the system: Security.framework's `SecRandomCopyBytes` on macOS,
//! `BCryptGenRandom` on Windows, `/dev/urandom` on Linux.

#[cfg(target_os = "macos")]
pub fn fill(buf: &mut [u8]) {
    security_framework::random::SecRandom::default().copy_bytes(buf).expect("the system's random source works");
}

#[cfg(windows)]
pub fn fill(buf: &mut [u8]) {
    use windows::Win32::Security::Cryptography::{BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom};
    let status = unsafe { BCryptGenRandom(None, buf, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
    assert!(status.is_ok(), "the system's random source works ({:#x})", status.0);
}

#[cfg(target_os = "linux")]
pub fn fill(buf: &mut [u8]) {
    use std::io::Read;
    std::fs::File::open("/dev/urandom").and_then(|mut file| file.read_exact(buf)).expect("the system's random source works");
}

#[cfg(test)]
mod tests {
    #[test]
    fn fills_with_something_new_each_time() {
        let mut a = [0u8; 32];
        let mut b = [0u8; 32];
        super::fill(&mut a);
        super::fill(&mut b);
        assert_ne!(a, b);
    }
}
