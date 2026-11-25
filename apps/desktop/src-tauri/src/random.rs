//! Random bytes from the system (Security.framework's `SecRandomCopyBytes` on macOS).

#[cfg(target_os = "macos")]
pub fn fill(buf: &mut [u8]) {
    security_framework::random::SecRandom::default().copy_bytes(buf).expect("the system's random source works");
}

#[cfg(not(target_os = "macos"))]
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
