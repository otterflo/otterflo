//! Images attached to a run's chat message, for the run's first prompt (contracts/agent-runs.md,
//! "Images in a run"): PNG, JPEG, GIF and WebP, known by their first bytes, within the strictest
//! of the providers' limits. No resizing: an image past a limit isn't sent, and the model is told
//! so, as it is when the model or the agent can't take images.

use base64::Engine;
use serde::Deserialize;

/// Anthropic's limit per image: the strictest.
pub const MAX_IMAGE_BYTES: u64 = 5 * 1024 * 1024;
/// Anthropic's limit per side.
pub const MAX_SIDE: u32 = 8_000;
/// Mistral's limit per request.
pub const MAX_IMAGES: usize = 8;
/// All of a prompt's images, so a request stays well inside the providers' request sizes.
pub const MAX_TOTAL_BYTES: u64 = 20 * 1024 * 1024;

/// A file attached to the run's chat message (the context's `attachments`).
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub node_id: String,
    pub path: String,
    #[serde(default)]
    pub media_type: Option<String>,
    #[serde(default)]
    pub size: Option<u64>,
}

impl Attachment {
    /// Whether it may be an image, by what storage says: worth reading to find out.
    pub fn maybe_image(&self) -> bool {
        let by_type = self
            .media_type
            .as_deref()
            .is_some_and(|t| t.to_ascii_lowercase().starts_with("image/"));
        let lower = self.path.to_ascii_lowercase();
        let by_name = [".png", ".jpg", ".jpeg", ".gif", ".webp"]
            .iter()
            .any(|ext| lower.ends_with(ext));
        by_type || by_name
    }

    /// Its file name, for a note.
    pub fn name(&self) -> &str {
        self.path.rsplit('/').next().unwrap_or(&self.path)
    }
}

/// An image checked and ready for a prompt.
#[derive(Clone, PartialEq, Eq)]
pub struct PromptImage {
    pub name: String,
    pub mime_type: &'static str,
    /// Base64, as ACP's image block carries it.
    pub data: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
    /// A GIF with more than one frame, which Mistral refuses.
    pub animated: bool,
}

impl std::fmt::Debug for PromptImage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PromptImage")
            .field("name", &self.name)
            .field("mime_type", &self.mime_type)
            .field("width", &self.width)
            .field("height", &self.height)
            .field("bytes", &self.bytes)
            .finish()
    }
}

/// An attached image: ready, or why it can't be sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AttachedImage {
    Ready(PromptImage),
    NotShown { name: String, reason: String },
}

/// The image kind of `bytes` by its first bytes, or None.
pub fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn be16(b: &[u8], at: usize) -> Option<u32> {
    Some(u16::from_be_bytes([*b.get(at)?, *b.get(at + 1)?]) as u32)
}
fn le16(b: &[u8], at: usize) -> Option<u32> {
    Some(u16::from_le_bytes([*b.get(at)?, *b.get(at + 1)?]) as u32)
}
fn be32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}
fn le24(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes([
        *b.get(at)?,
        *b.get(at + 1)?,
        *b.get(at + 2)?,
        0,
    ]))
}

/// Width and height from the image's header, or None when it can't be read.
pub fn dimensions(bytes: &[u8], mime_type: &str) -> Option<(u32, u32)> {
    match mime_type {
        // IHDR comes first: width and height at 16 and 20.
        "image/png" => {
            (bytes.get(12..16)? == b"IHDR").then_some((be32(bytes, 16)?, be32(bytes, 20)?))
        }
        "image/gif" => Some((le16(bytes, 6)?, le16(bytes, 8)?)),
        "image/webp" => match bytes.get(12..16)? {
            b"VP8X" => Some((le24(bytes, 24)? + 1, le24(bytes, 27)? + 1)),
            b"VP8L" => {
                let bits = u32::from_le_bytes(bytes.get(21..25)?.try_into().ok()?);
                Some(((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1))
            }
            // A key frame: 3 bytes of tag, the start code, then 14-bit sizes.
            b"VP8 " => (bytes.get(23..26)? == [0x9D, 0x01, 0x2A])
                .then_some((le16(bytes, 26)? & 0x3FFF, le16(bytes, 28)? & 0x3FFF)),
            _ => None,
        },
        "image/jpeg" => jpeg_dimensions(bytes),
        _ => None,
    }
}

/// Walks a JPEG's markers to its first start-of-frame.
fn jpeg_dimensions(b: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2;
    loop {
        // Fill bytes between markers.
        while *b.get(at)? == 0xFF && *b.get(at + 1)? == 0xFF {
            at += 1;
        }
        if *b.get(at)? != 0xFF {
            return None;
        }
        let marker = *b.get(at + 1)?;
        at += 2;
        match marker {
            // Markers without a length.
            0xD8 | 0x01 | 0xD0..=0xD7 => continue,
            // End of image, or start of scan before any frame.
            0xD9 | 0xDA => return None,
            // Start of frame, every kind but DHT (C4), JPG (C8) and DAC (CC).
            0xC0..=0xCF if !matches!(marker, 0xC4 | 0xC8 | 0xCC) => {
                return Some((be16(b, at + 5)?, be16(b, at + 3)?));
            }
            _ => at += be16(b, at)? as usize,
        }
    }
}

/// How many frames a GIF has, up to 2: enough to tell one from many. None when its blocks can't
/// be read.
pub fn gif_frames(b: &[u8]) -> Option<u32> {
    let mut at = 13;
    let flags = *b.get(10)?;
    if flags & 0x80 != 0 {
        at += 3 * (1usize << ((flags & 0x07) + 1));
    }
    let skip_blocks = |mut at: usize| -> Option<usize> {
        loop {
            let len = *b.get(at)? as usize;
            at += 1;
            if len == 0 {
                return Some(at);
            }
            at += len;
        }
    };
    let mut frames = 0;
    loop {
        match *b.get(at)? {
            0x3B => return Some(frames),
            0x21 => at = skip_blocks(at + 2)?,
            0x2C => {
                frames += 1;
                if frames > 1 {
                    return Some(frames);
                }
                let flags = *b.get(at + 9)?;
                at += 10;
                if flags & 0x80 != 0 {
                    at += 3 * (1usize << ((flags & 0x07) + 1));
                }
                // The LZW minimum code size, then the data blocks.
                at = skip_blocks(at + 1)?;
            }
            _ => return None,
        }
    }
}

/// Sizes as people read them.
pub fn size_text(bytes: u64) -> String {
    let mb = bytes as f64 / 1_000_000.0;
    if mb >= 1.0 {
        format!("{mb:.1} MB")
    } else {
        format!("{} KB", bytes.div_ceil(1000))
    }
}

/// Checks an attachment's bytes. `Ok(None)`: not an image, so it stays a path.
pub fn check(name: &str, bytes: &[u8]) -> Result<Option<PromptImage>, String> {
    let Some(mime_type) = sniff(bytes) else {
        return Ok(None);
    };
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err(format!(
            "it is {}, and images go to the model up to 5 MiB",
            size_text(bytes.len() as u64)
        ));
    }
    let Some((width, height)) = dimensions(bytes, mime_type).filter(|(w, h)| *w > 0 && *h > 0)
    else {
        return Err("its size in pixels couldn't be read, so it may be damaged".into());
    };
    if width > MAX_SIDE || height > MAX_SIDE {
        return Err(format!(
            "it is {width} × {height} pixels, and images go to the model up to {MAX_SIDE} pixels a side"
        ));
    }
    Ok(Some(PromptImage {
        name: name.to_string(),
        mime_type,
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
        width,
        height,
        bytes: bytes.len() as u64,
        animated: mime_type == "image/gif" && gif_frames(bytes).is_some_and(|n| n > 1),
    }))
}

/// Why the run's agent can't be shown an attached image, or None when it can.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Blocked {
    /// The run's model doesn't see images.
    Model,
    /// The agent declares no image blocks in its prompt (ACP's `promptCapabilities.image`).
    Agent,
}

/// The run's first prompt: image blocks for what may go, and the notes for the rest, given what
/// the model and the agent take. `model` names the model in a note; `provider` keeps animated
/// GIFs from Mistral.
pub fn prompt_parts(
    images: &[AttachedImage],
    blocked: Option<Blocked>,
    model: &str,
    provider: &str,
) -> (Vec<serde_json::Value>, Vec<String>) {
    let mut blocks = Vec::new();
    let mut notes = Vec::new();
    let mut total = 0u64;
    let not_shown = |name: &str, reason: &str| {
        format!(
            "The attached image {name} isn't shown to you: {reason}. Tell the person if they ask about it."
        )
    };
    for image in images {
        let image = match image {
            AttachedImage::NotShown { name, reason } => {
                notes.push(not_shown(name, reason));
                continue;
            }
            AttachedImage::Ready(image) => image,
        };
        let reason = match blocked {
            Some(Blocked::Model) => Some(format!("{model} can't see images")),
            Some(Blocked::Agent) => Some("this agent can't take images in its prompt".into()),
            None if blocks.len() >= MAX_IMAGES => Some(format!(
                "a prompt holds at most {MAX_IMAGES} images, and this is one more"
            )),
            None if total + image.bytes > MAX_TOTAL_BYTES => {
                Some("a prompt holds at most 20 MiB of images, and this would pass it".into())
            }
            None if image.animated && provider == "mistral" => Some(format!(
                "it is an animated GIF, and {model} takes GIFs of one frame only"
            )),
            None => None,
        };
        match reason {
            Some(reason) => notes.push(not_shown(&image.name, &reason)),
            None => {
                total += image.bytes;
                blocks.push(serde_json::json!({
                    "type": "image",
                    "data": image.data,
                    "mimeType": image.mime_type,
                }));
            }
        }
    }
    (blocks, notes)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A PNG's signature and header, with its size: enough for these checks.
    pub fn png(width: u32, height: u32) -> Vec<u8> {
        let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        b.extend(width.to_be_bytes());
        b.extend(height.to_be_bytes());
        b.extend([8, 0, 0, 0, 0, 0, 0, 0, 0]);
        b
    }

    fn jpeg(width: u16, height: u16) -> Vec<u8> {
        let mut b = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        b.extend(b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
        b.extend([0xFF, 0xC0, 0x00, 0x11, 0x08]);
        b.extend(height.to_be_bytes());
        b.extend(width.to_be_bytes());
        b.extend([0x03; 12]);
        b.extend([0xFF, 0xD9]);
        b
    }

    fn gif(frames: usize) -> Vec<u8> {
        let mut b = b"GIF89a".to_vec();
        b.extend(4u16.to_le_bytes());
        b.extend(5u16.to_le_bytes());
        b.extend([0x00, 0, 0]);
        for _ in 0..frames {
            b.extend([0x21, 0xF9, 0x04, 0, 0, 0, 0, 0x00]);
            b.extend([
                0x2C, 0, 0, 0, 0, 4, 0, 5, 0, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00,
            ]);
        }
        b.push(0x3B);
        b
    }

    #[test]
    fn knows_images_by_their_first_bytes_and_reads_their_size() {
        let p = png(1920, 1080);
        assert_eq!(sniff(&p), Some("image/png"));
        assert_eq!(dimensions(&p, "image/png"), Some((1920, 1080)));
        let j = jpeg(640, 480);
        assert_eq!(sniff(&j), Some("image/jpeg"));
        assert_eq!(dimensions(&j, "image/jpeg"), Some((640, 480)));
        assert_eq!(dimensions(&gif(1), "image/gif"), Some((4, 5)));
        assert_eq!(gif_frames(&gif(1)), Some(1));
        assert_eq!(gif_frames(&gif(3)), Some(2));
        let mut webp = b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0".to_vec();
        webp.extend([0x7F, 0x07, 0x00, 0x37, 0x04, 0x00]);
        assert_eq!(sniff(&webp), Some("image/webp"));
        assert_eq!(dimensions(&webp, "image/webp"), Some((1920, 1080)));
        // A name says nothing: a text file called .png is no image.
        assert_eq!(sniff(b"hello"), None);
        assert_eq!(check("notes.png", b"hello"), Ok(None));
    }

    #[test]
    fn refuses_past_the_limits_and_says_which() {
        let ok = check("shot.png", &png(1920, 1080)).unwrap().unwrap();
        assert_eq!(
            (ok.mime_type, ok.width, ok.height),
            ("image/png", 1920, 1080)
        );
        assert!(!ok.animated);
        assert!(
            check("wide.png", &png(9000, 100))
                .unwrap_err()
                .contains("9000 × 100 pixels")
        );
        let mut big = png(100, 100);
        big.resize(MAX_IMAGE_BYTES as usize + 1, 0);
        assert!(check("big.png", &big).unwrap_err().contains("5.2 MB"));
        assert!(check("anim.gif", &gif(2)).unwrap().unwrap().animated);
    }

    #[test]
    fn sends_what_the_model_and_agent_take_and_says_why_for_the_rest() {
        let ready = |name: &str| AttachedImage::Ready(check(name, &png(10, 10)).unwrap().unwrap());
        let images = vec![
            ready("a.png"),
            AttachedImage::NotShown {
                name: "b.png".into(),
                reason: "it couldn't be read (gone)".into(),
            },
        ];
        let (blocks, notes) = prompt_parts(&images, None, "claude-sonnet-5-5", "anthropic");
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0]["type"], "image");
        assert_eq!(blocks[0]["mimeType"], "image/png");
        assert_eq!(
            notes,
            [
                "The attached image b.png isn't shown to you: it couldn't be read (gone). Tell the person if they ask about it."
            ]
        );
        let (blocks, notes) = prompt_parts(
            &images,
            Some(Blocked::Model),
            "local-model",
            "openai-compatible",
        );
        assert!(blocks.is_empty());
        assert_eq!(
            notes[0],
            "The attached image a.png isn't shown to you: local-model can't see images. Tell the person if they ask about it."
        );
        let (_, notes) = prompt_parts(&images, Some(Blocked::Agent), "m", "anthropic");
        assert!(notes[0].contains("this agent can't take images in its prompt"));
        // Nine: the ninth gets a note.
        let nine: Vec<AttachedImage> = (0..9).map(|i| ready(&format!("{i}.png"))).collect();
        let (blocks, notes) = prompt_parts(&nine, None, "m", "anthropic");
        assert_eq!((blocks.len(), notes.len()), (8, 1));
        assert!(notes[0].contains("8.png") && notes[0].contains("at most 8 images"));
        // Mistral takes no animated GIF.
        let anim = vec![AttachedImage::Ready(
            check("a.gif", &gif(2)).unwrap().unwrap(),
        )];
        assert_eq!(
            prompt_parts(&anim, None, "mistral-small-2603", "mistral")
                .0
                .len(),
            0
        );
        assert_eq!(
            prompt_parts(&anim, None, "claude-sonnet-5-5", "anthropic")
                .0
                .len(),
            1
        );
    }
}
