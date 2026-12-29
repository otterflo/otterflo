//! `POST /v1/grep`: a regular expression over the text of the files a token can read
//! (contracts/storage-api.yaml). The `regex` crate runs in time linear in the text, and every
//! search is capped in files, bytes, matches and time, so no pattern or folder can hold the
//! service up.
//!
//! The product API narrows big searches with its trigram index (contracts/search.md): it sends
//! the files that may match (`candidates`) and the last change event its index has applied
//! (`since`). Then only those files, and every file changed after `since`, are read, in the same
//! order and with the same rules as a full search, so the matches are the same.

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use sqlx::{AssertSqlSafe, FromRow, PgConnection};
use tokio::time::{Instant, timeout_at};
use uuid::Uuid;

use crate::auth::RootFilter;
use crate::error::{ApiError, ApiResult};
use crate::names::MAX_DEPTH;
use crate::routes::is_typescript;
use crate::{db, objects};

/// Longest pattern, in bytes.
pub const MAX_PATTERN_LEN: usize = 1000;
/// Largest compiled pattern: a longer one is refused instead of eating memory.
const REGEX_SIZE_LIMIT: usize = 1 << 20;
/// The lazy DFA's cache per search. Past it the search goes on, more slowly.
const DFA_SIZE_LIMIT: usize = 2 << 20;
/// Bytes of a file looked at to tell text from binary.
const SNIFF_BYTES: usize = 8 * 1024;
/// Files whose versions are read in one query.
const BATCH: usize = 50;

/// How much one search may do.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Files looked at (searched or skipped).
    pub max_files: usize,
    /// Larger files are skipped.
    pub max_file_bytes: u64,
    /// Bytes read in all.
    pub max_total_bytes: u64,
    /// Matches when the request doesn't say.
    pub default_matches: usize,
    /// Most matches a request may ask for.
    pub max_matches: usize,
    /// Longest a search runs.
    pub time: Duration,
    /// A matched line is cut to this many characters around the match.
    pub line_chars: usize,
    /// Most candidates a request may send.
    pub max_candidates: usize,
    /// Most files changed after `since` read beside the candidates; past it, a full search.
    pub max_fresh: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_files: 5_000,
            max_file_bytes: 1024 * 1024,
            max_total_bytes: 64 * 1024 * 1024,
            default_matches: 100,
            max_matches: 1_000,
            time: Duration::from_secs(10),
            line_chars: 400,
            max_candidates: 10_000,
            max_fresh: 5_000,
        }
    }
}

/// How a search found its files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// Every file under the folder, in order, up to the limits.
    Scan,
    /// The candidates the request named, and the files changed after `since`.
    Candidates,
}

/// Which limit stopped a search.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StoppedBy {
    Matches,
    Files,
    Bytes,
    Time,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepMatch {
    pub node_id: Uuid,
    pub path: String,
    pub line: u64,
    pub column: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GrepResult {
    pub matches: Vec<GrepMatch>,
    pub files_searched: u64,
    pub files_skipped: u64,
    pub bytes_searched: u64,
    pub truncated: bool,
    pub stopped_by: Option<StoppedBy>,
    pub mode: Mode,
}

/// Compiles a pattern, refusing one that is empty, too long, invalid, or too large compiled.
pub fn compile(pattern: &str, ignore_case: bool) -> ApiResult<Regex> {
    if pattern.is_empty() {
        return Err(ApiError::invalid("pattern is a regular expression"));
    }
    if pattern.len() > MAX_PATTERN_LEN {
        return Err(ApiError::invalid(format!(
            "pattern is at most {MAX_PATTERN_LEN} bytes"
        )));
    }
    RegexBuilder::new(pattern)
        .case_insensitive(ignore_case)
        .size_limit(REGEX_SIZE_LIMIT)
        .dfa_size_limit(DFA_SIZE_LIMIT)
        .build()
        .map_err(|error| {
            let reason = match error {
                regex::Error::CompiledTooBig(_) => "it is too large once compiled".to_string(),
                other => other.to_string(),
            };
            let mut message =
                format!("pattern is not a regular expression this search takes: {reason}");
            if message.len() > 500 {
                let mut end = 500;
                while !message.is_char_boundary(end) {
                    end -= 1;
                }
                message.truncate(end);
            }
            ApiError::invalid(message)
        })
}

/// Media types that are never text, whatever their bytes look like.
fn binary_media_type(media_type: Option<&str>) -> bool {
    let Some(media_type) = media_type else {
        return false;
    };
    let essence = media_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    // SVG is text.
    if essence == "image/svg+xml" {
        return false;
    }
    ["image/", "audio/", "video/", "font/"]
        .iter()
        .any(|prefix| essence.starts_with(prefix))
        || matches!(
            essence.as_str(),
            "application/zip"
                | "application/gzip"
                | "application/x-gzip"
                | "application/x-tar"
                | "application/x-bzip2"
                | "application/x-xz"
                | "application/x-7z-compressed"
                | "application/vnd.rar"
                | "application/zstd"
                | "application/pdf"
                | "application/wasm"
        )
}

/// Whether bytes look like text: no NUL in their first 8 KiB.
pub fn looks_like_text(bytes: &[u8]) -> bool {
    !bytes[..bytes.len().min(SNIFF_BYTES)].contains(&0)
}

/// One match in a text: its line (from 1), the character it starts at (from 1), and the line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LineMatch {
    pub line: u64,
    pub column: u64,
    pub text: String,
}

/// The first match on each line of `text`, at most `max` of them. Lines end at `\n`; a `\r`
/// before it is not part of the line.
pub fn match_lines(regex: &Regex, text: &str, max: usize, line_chars: usize) -> Vec<LineMatch> {
    let mut found = Vec::new();
    if max == 0 {
        return found;
    }
    for (index, raw) in text.split('\n').enumerate() {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if let Some(hit) = regex.find(line) {
            found.push(LineMatch {
                line: index as u64 + 1,
                column: line[..hit.start()].chars().count() as u64 + 1,
                text: clip_line(line, hit.start(), hit.end(), line_chars),
            });
            if found.len() >= max {
                break;
            }
        }
    }
    found
}

/// A line cut to `max` characters around the match at `start..end` (byte offsets), with `…`
/// where something was cut. Characters are code points, so nothing is cut in half.
pub fn clip_line(line: &str, start: usize, end: usize, max: usize) -> String {
    let total = line.chars().count();
    if total <= max || max == 0 {
        return line.to_string();
    }
    let match_start = line[..start].chars().count();
    let match_len = line[start..end].chars().count();
    // Some context before the match; the rest after it.
    let before = (max.saturating_sub(match_len.min(max)) / 4).min(match_start);
    let from = match_start - before;
    let to = (from + max).min(total);
    let from = to.saturating_sub(max).min(from);
    let mut clipped = String::with_capacity(max * 4 + 6);
    if from > 0 {
        clipped.push('…');
    }
    clipped.extend(line.chars().skip(from).take(to - from));
    if to < total {
        clipped.push('…');
    }
    clipped
}

/// Where a search starts.
#[derive(Clone, Copy)]
pub enum Start<'a> {
    /// What is in this folder (or the share root), whose path is given.
    Folder(Uuid, &'a str),
    /// Every share root the token can read.
    Roots(&'a RootFilter),
}

/// A live file to look at.
#[derive(Debug, Clone, FromRow)]
pub struct FileRow {
    pub id: Uuid,
    pub root_id: Uuid,
    pub size: Option<i64>,
    pub media_type: Option<String>,
    pub path: String,
}

/// Live files below `start`, shallowest first, then by name and id: at most `limit`.
pub async fn files_under(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    start: Start<'_>,
    limit: i64,
) -> sqlx::Result<Vec<FileRow>> {
    let first = match start {
        Start::Folder(..) => {
            "SELECT id, 0, $2::text FROM storage.nodes \
             WHERE id = $1 AND workspace_id = $3 AND deleted_at IS NULL"
        }
        Start::Roots(_) => {
            "SELECT id, 1, '/' || name FROM storage.nodes \
             WHERE workspace_id = $1 AND parent_id IS NULL AND deleted_at IS NULL \
                 AND (($2 AND NOT storage.is_private_root(id)) OR id = ANY($3))"
        }
    };
    let sql = format!(
        "WITH RECURSIVE sub (id, depth, path) AS ( \
             {first} \
             UNION ALL \
             SELECT n.id, sub.depth + 1, sub.path || '/' || n.name \
             FROM storage.nodes n JOIN sub ON n.parent_id = sub.id \
             WHERE n.deleted_at IS NULL AND sub.depth < $4 \
         ) CYCLE id SET looped USING trail \
         SELECT n.id, n.root_id, n.size, n.media_type, sub.path \
         FROM sub JOIN storage.nodes n ON n.id = sub.id \
         WHERE NOT sub.looped AND n.kind = 'file' AND n.workspace_id = $6 \
         ORDER BY sub.depth, n.name_key, n.id LIMIT $5"
    );
    let query = sqlx::query_as(AssertSqlSafe(sql));
    let query = match start {
        Start::Folder(id, path) => query.bind(id).bind(path).bind(workspace_id),
        Start::Roots(roots) => query
            .bind(workspace_id)
            .bind(roots.is_all())
            .bind(roots.ids()),
    };
    query
        .bind(MAX_DEPTH + 1)
        .bind(limit)
        .bind(workspace_id)
        .fetch_all(conn)
        .await
}

/// The live files among `ids` that are below `start`, with their paths now: shallowest first,
/// then by name and id, as [`files_under`] lists them. A file in a deleted folder, outside the
/// folder, or in a root the filter leaves out is left out without a word.
pub async fn files_by_id(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    ids: &[Uuid],
    start: Start<'_>,
) -> sqlx::Result<Vec<FileRow>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    // From each file up to the folder (or its share root), stopping at a deleted node. The top
    // row holds the names from there down. A walk that comes back to a node stops.
    let (folder, folder_path, all_roots, roots) = match start {
        Start::Folder(id, path) => (Some(id), path.to_string(), true, Vec::new()),
        Start::Roots(filter) => (None, String::new(), filter.is_all(), filter.ids()),
    };
    sqlx::query_as(
        "WITH RECURSIVE up (file_id, id, parent_id, steps, names, live) AS ( \
             SELECT n.id, n.id, n.parent_id, 0, ARRAY[n.name], true FROM storage.nodes n \
             WHERE n.id = ANY($1) AND n.workspace_id = $2 AND n.kind = 'file' AND n.deleted_at IS NULL \
             UNION ALL \
             SELECT up.file_id, p.id, p.parent_id, up.steps + 1, p.name || up.names, p.deleted_at IS NULL \
             FROM up JOIN storage.nodes p ON p.id = up.parent_id \
             WHERE up.live AND up.steps < $3 AND up.id IS DISTINCT FROM $4::uuid AND p.workspace_id = $2 \
         ) CYCLE id SET looped USING trail \
         SELECT n.id, n.root_id, n.size, n.media_type, \
             CASE WHEN $4::uuid IS NULL THEN '/' || array_to_string(t.names, '/') \
                 ELSE $5 || '/' || array_to_string(t.names[2:], '/') END AS path \
         FROM up t JOIN storage.nodes n ON n.id = t.file_id \
         WHERE NOT t.looped AND t.live AND CASE WHEN $4::uuid IS NULL \
             THEN t.parent_id IS NULL AND (($6 AND NOT storage.is_private_root(t.id)) OR t.id = ANY($7)) ELSE t.id = $4::uuid END \
         ORDER BY t.steps, n.name_key, n.id",
    )
    .bind(ids)
    .bind(workspace_id)
    .bind(MAX_DEPTH + 1)
    .bind(folder)
    .bind(folder_path)
    .bind(all_roots)
    .bind(roots)
    .fetch_all(conn)
    .await
}

/// Live files in `roots` whose last change is after `since`: at most `limit`.
pub async fn changed_files(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    since: i64,
    roots: &RootFilter,
    limit: i64,
) -> sqlx::Result<Vec<Uuid>> {
    sqlx::query_scalar(
        "SELECT id FROM storage.nodes \
         WHERE workspace_id = $1 AND change_seq > $2 AND kind = 'file' AND deleted_at IS NULL \
             AND (($3 AND NOT storage.is_private_root(root_id)) OR root_id = ANY($4)) \
         LIMIT $5",
    )
    .bind(workspace_id)
    .bind(since)
    .bind(roots.is_all())
    .bind(roots.ids())
    .bind(limit)
    .fetch_all(conn)
    .await
}

/// Whether a folder in `roots` was renamed or moved after `since`: then the paths an index
/// took before it are out of date below that folder.
pub async fn folders_moved(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    since: i64,
    roots: &RootFilter,
) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM storage.changes \
             WHERE workspace_id = $1 AND seq > $2 AND node_kind = 'folder' \
                 AND kind IN ('rename', 'move', 'restore') \
                 AND (($3 AND NOT storage.is_private_root(root_id)) OR root_id = ANY($4) OR from_root_id = ANY($4)))",
    )
    .bind(workspace_id)
    .bind(since)
    .bind(roots.is_all())
    .bind(roots.ids())
    .fetch_one(conn)
    .await
}

#[derive(Debug, FromRow)]
struct LatestVersion {
    node_id: Uuid,
    id: i64,
    inline_data: Option<Vec<u8>>,
}

/// The latest version of each file, with its inline bytes.
async fn latest_versions(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<Vec<LatestVersion>> {
    sqlx::query_as(
        "SELECT v.node_id, v.id, v.inline_data FROM storage.versions v \
         JOIN storage.nodes n ON n.id = v.node_id AND v.version = n.version \
         WHERE n.id = ANY($1) AND n.workspace_id = $2 AND n.deleted_at IS NULL",
    )
    .bind(ids)
    .bind(workspace_id)
    .fetch_all(conn)
    .await
}

/// What a search needs from the service.
pub struct Searcher<'a> {
    pub db: &'a sqlx::PgPool,
    pub objects: &'a objects::Objects,
    pub limits: Limits,
}

/// Marks a search as stopped early by `why`.
fn stop(result: &mut GrepResult, why: StoppedBy) {
    result.truncated = true;
    result.stopped_by = Some(why);
}

/// Why reading a file stopped.
enum Read {
    Bytes(Vec<u8>),
    Gone,
    TimedOut,
}

impl Searcher<'_> {
    /// Searches `files` in order. `can_read` is checked for every file's share root again, so a
    /// file in a root the token can't read is never opened.
    pub async fn search(
        &self,
        workspace_id: Uuid,
        files: Vec<FileRow>,
        listed_more: bool,
        regex: Regex,
        wanted: usize,
        can_read: impl Fn(Uuid) -> bool,
    ) -> ApiResult<GrepResult> {
        let deadline = Instant::now() + self.limits.time;
        let regex = Arc::new(regex);
        let mut result = GrepResult {
            matches: Vec::new(),
            files_searched: 0,
            files_skipped: 0,
            bytes_searched: 0,
            truncated: false,
            stopped_by: None,
            mode: Mode::Scan,
        };
        'batches: for batch in files.chunks(BATCH) {
            let wanted_ids: Vec<Uuid> = batch
                .iter()
                .filter(|file| self.wanted(file) && can_read(file.root_id))
                .map(|file| file.id)
                .collect();
            let versions = if wanted_ids.is_empty() {
                Vec::new()
            } else {
                let mut conn = self.db.acquire().await?;
                latest_versions(&mut conn, workspace_id, &wanted_ids).await?
            };
            for file in batch {
                if Instant::now() >= deadline {
                    stop(&mut result, StoppedBy::Time);
                    break 'batches;
                }
                if !wanted_ids.contains(&file.id) {
                    result.files_skipped += 1;
                    continue;
                }
                let Some(version) = versions.iter().find(|v| v.node_id == file.id) else {
                    // Deleted or changed since it was listed.
                    result.files_skipped += 1;
                    continue;
                };
                let size = file.size.unwrap_or(0).max(0) as u64;
                if result.bytes_searched + size > self.limits.max_total_bytes {
                    stop(&mut result, StoppedBy::Bytes);
                    break 'batches;
                }
                let bytes = match self.read(workspace_id, version, deadline).await? {
                    Read::Bytes(bytes) => bytes,
                    Read::Gone => {
                        result.files_skipped += 1;
                        continue;
                    }
                    Read::TimedOut => {
                        stop(&mut result, StoppedBy::Time);
                        break 'batches;
                    }
                };
                if !looks_like_text(&bytes) {
                    result.files_skipped += 1;
                    continue;
                }
                result.files_searched += 1;
                result.bytes_searched += bytes.len() as u64;
                // One more than wanted, to know whether there are more.
                let room = wanted + 1 - result.matches.len();
                let regex = regex.clone();
                let line_chars = self.limits.line_chars;
                let found = tokio::task::spawn_blocking(move || {
                    let text = String::from_utf8_lossy(&bytes);
                    match_lines(&regex, &text, room, line_chars)
                })
                .await
                .map_err(|_| ApiError::internal())?;
                result
                    .matches
                    .extend(found.into_iter().map(|hit| GrepMatch {
                        node_id: file.id,
                        path: file.path.clone(),
                        line: hit.line,
                        column: hit.column,
                        text: hit.text,
                    }));
                if result.matches.len() > wanted {
                    result.matches.truncate(wanted);
                    stop(&mut result, StoppedBy::Matches);
                    break 'batches;
                }
            }
        }
        if result.stopped_by.is_none() && listed_more {
            stop(&mut result, StoppedBy::Files);
        }
        Ok(result)
    }

    /// Whether a file is worth reading: small enough and of a media type that can be text.
    fn wanted(&self, file: &FileRow) -> bool {
        let size = file.size.unwrap_or(0);
        size >= 0
            && size as u64 <= self.limits.max_file_bytes
            // One stored as a video by its ending. Its first bytes tell a real one apart.
            && (is_typescript(&file.path) || !binary_media_type(file.media_type.as_deref()))
    }

    async fn read(
        &self,
        workspace_id: Uuid,
        version: &LatestVersion,
        deadline: Instant,
    ) -> ApiResult<Read> {
        if let Some(data) = &version.inline_data {
            return Ok(Read::Bytes(data.clone()));
        }
        let chunks = {
            let mut conn = self.db.acquire().await?;
            db::version_chunks(&mut conn, version.id).await?
        };
        let mut bytes = Vec::new();
        for chunk in chunks {
            let fetched: Result<object_store::Result<Bytes>, _> = timeout_at(
                deadline,
                objects::get_chunk(self.objects, workspace_id, &chunk.hash, None),
            )
            .await;
            match fetched {
                Err(_) => return Ok(Read::TimedOut),
                Ok(Err(object_store::Error::NotFound { .. })) => return Ok(Read::Gone),
                Ok(Err(error)) => return Err(error.into()),
                Ok(Ok(data)) => bytes.extend_from_slice(&data),
            }
            if bytes.len() as u64 > self.limits.max_file_bytes {
                return Ok(Read::Gone);
            }
        }
        Ok(Read::Bytes(bytes))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn regex(pattern: &str) -> Regex {
        compile(pattern, false).unwrap()
    }

    #[test]
    fn first_match_per_line_with_line_and_column() {
        let text = "alpha\r\nbeta gamma beta\n\nlast beta";
        let found = match_lines(&regex("beta"), text, 10, 400);
        assert_eq!(
            found,
            vec![
                LineMatch {
                    line: 2,
                    column: 1,
                    text: "beta gamma beta".into()
                },
                LineMatch {
                    line: 4,
                    column: 6,
                    text: "last beta".into()
                },
            ]
        );
        // `$` matches at the end of a line, without its `\r`.
        assert_eq!(match_lines(&regex("alpha$"), text, 10, 400).len(), 1);
        // Columns count characters, not bytes.
        assert_eq!(match_lines(&regex("x"), "ééx", 1, 400)[0].column, 3);
        assert_eq!(match_lines(&regex("a"), "a\na\na", 2, 400).len(), 2);
        assert!(match_lines(&regex("a"), "a", 0, 400).is_empty());
    }

    #[test]
    fn long_lines_are_cut_around_the_match() {
        let line = format!("{}NEEDLE{}", "x".repeat(1000), "y".repeat(1000));
        let start = 1000;
        let clipped = clip_line(&line, start, start + 6, 100);
        assert!(
            clipped.starts_with('…') && clipped.ends_with('…'),
            "{clipped}"
        );
        assert!(clipped.contains("NEEDLE"));
        assert_eq!(clipped.chars().count(), 102);
        // A match at the start keeps the start; short lines are kept whole.
        assert!(clip_line(&line, 0, 1, 50).starts_with('x'));
        assert_eq!(clip_line("short", 0, 1, 50), "short");
        // Never cuts a character in half.
        let wide = "é".repeat(500);
        assert_eq!(clip_line(&wide, 200, 202, 10).chars().count(), 12);
    }

    #[test]
    fn refuses_patterns_it_cannot_run_in_linear_time_or_space() {
        assert!(compile("", false).is_err());
        assert!(compile(&"a".repeat(MAX_PATTERN_LEN + 1), false).is_err());
        // Backreferences and look-around don't exist in this syntax.
        assert!(compile(r"(a)\1", false).is_err());
        assert!(compile(r"(?=a)", false).is_err());
        // A pattern that compiles to something huge is refused, not built.
        let error = compile(r"(\w{100}){100}", false).unwrap_err();
        assert_eq!(error.code, "invalid");
        // The classic catastrophic pattern is fine: no backtracking.
        let evil = compile(r"(a+)+$", false).unwrap();
        let text = format!("{}b", "a".repeat(100_000));
        assert!(match_lines(&evil, &text, 1, 400).is_empty());
        assert!(compile("Budget", true).unwrap().is_match("BUDGET"));
    }

    #[test]
    fn tells_text_from_binary() {
        assert!(looks_like_text(b"plain text"));
        assert!(!looks_like_text(b"PK\x03\x04\x00\x00"));
        assert!(binary_media_type(Some("image/png")));
        assert!(!binary_media_type(Some("image/svg+xml")));
        assert!(binary_media_type(Some("application/pdf")));
        assert!(!binary_media_type(Some("text/markdown; charset=utf-8")));
        assert!(!binary_media_type(Some("application/octet-stream")));
        assert!(!binary_media_type(None));
    }
}
