//! Server-sent events from a Streamable HTTP answer, as the bytes come: whole events only, each
//! event's `data` lines joined with `\n`. A chunk may end inside a character or a line.

#[derive(Debug, Default)]
pub struct SseParser {
    pending: Vec<u8>,
    buffer: String,
}

impl SseParser {
    /// The `data` of each event the bytes completed.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<String> {
        self.pending.extend_from_slice(bytes);
        let valid = match std::str::from_utf8(&self.pending) {
            Ok(text) => text.len(),
            Err(error) if error.error_len().is_none() => error.valid_up_to(),
            // Not UTF-8 at all: taken as it is, so the stream can't stall on it.
            Err(_) => self.pending.len(),
        };
        let text = String::from_utf8_lossy(&self.pending[..valid]).replace("\r\n", "\n").replace('\r', "\n");
        self.pending.drain(..valid);
        self.buffer.push_str(&text);
        let mut out = Vec::new();
        while let Some(at) = self.buffer.find("\n\n") {
            let frame: String = self.buffer.drain(..at + 2).collect();
            let mut data: Vec<&str> = Vec::new();
            for line in frame.lines() {
                if line.is_empty() || line.starts_with(':') {
                    continue;
                }
                let (field, value) = line.split_once(':').map(|(field, value)| (field, value.strip_prefix(' ').unwrap_or(value))).unwrap_or((line, ""));
                if field == "data" {
                    data.push(value);
                }
            }
            if !data.is_empty() {
                out.push(data.join("\n"));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_events_across_chunks() {
        let mut parser = SseParser::default();
        assert!(parser.feed(b": ping\n\nid: 1\nevent: message\ndata: {\"jsonrpc\":").is_empty());
        assert_eq!(parser.feed(b"\"2.0\"}\n\ndata: a\r\ndata: b\r\n\r\nretry: 10\n\n"), ["{\"jsonrpc\":\"2.0\"}", "a\nb"]);
        // A character split across two chunks.
        let text = "data: caf\u{e9}\n\n".as_bytes();
        assert!(parser.feed(&text[..text.len() - 3]).is_empty());
        assert_eq!(parser.feed(&text[text.len() - 3..]), ["caf\u{e9}"]);
    }
}
