//! The storage check (`contracts/object-storage.md`, "The storage check"): on start, and with
//! `otterflo-storage check`, write a probe object, read it back whole and in part, and delete it.
//! When a step fails, say in plain words what is likely wrong: "B2 rejected the key: is the
//! region right?"

use std::error::Error as StdError;
use std::io::ErrorKind as IoKind;
use std::ops::Range;

use bytes::Bytes;
use object_store::client::{HttpError, HttpErrorKind};
use object_store::path::Path;
use object_store::{ObjectStoreExt, PutPayload};
use uuid::Uuid;

use crate::backend::{self, BackendKind, BucketSettings, Credentials, StorageSettings, Tuning};
use crate::objects::Objects;

/// Probe objects live under this prefix, outside the chunks (`ws/`), one name per check.
pub const PREFIX: &str = "otterflo-probe";

const SIZE: usize = 8 * 1024;
const RANGE: Range<u64> = 1000..5096;

/// What the check was doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Write,
    Read,
    RangeRead,
    Delete,
    /// Listing chunks (`migrate`).
    List,
}

impl Step {
    fn doing(self) -> &'static str {
        match self {
            Self::Write => "writing",
            Self::Read => "reading",
            Self::RangeRead => "reading part of",
            Self::Delete => "deleting",
            Self::List => "listing",
        }
    }
}

/// A failed check, in plain words.
#[derive(Debug)]
pub struct CheckError {
    pub step: Step,
    pub message: String,
}

impl std::fmt::Display for CheckError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl StdError for CheckError {}

/// Checks `settings`, without encryption, with a store that gives up in seconds, not minutes.
/// [`crate::store::open`] runs the whole check: Otterflo Cloud's credentials and the key check
/// too.
pub async fn check_settings(settings: &StorageSettings) -> anyhow::Result<()> {
    if matches!(settings, StorageSettings::Cloud(_)) {
        let storage = crate::store::Storage::plain(settings.clone());
        crate::store::open(&storage, crate::store::Purpose::Check).await?;
        return Ok(());
    }
    let objects = backend::build(settings, Tuning::Check)?;
    check(&objects, settings).await?;
    Ok(())
}

/// Writes, reads (whole, then a range) and deletes a probe object in `objects`.
///
/// The delete is tolerant of stores that keep versions (B2, and S3 buckets with versioning):
/// there it leaves a delete marker, and the object reads as gone all the same. A probe object
/// that still reads back after the delete is a warning, not a failure.
pub async fn check(objects: &Objects, settings: &StorageSettings) -> Result<(), CheckError> {
    let path = Path::from(format!("{PREFIX}/{}", Uuid::new_v4()));
    let data = probe_bytes(&path);
    objects
        .put(&path, PutPayload::from(data.clone()))
        .await
        .map_err(|err| failed(settings, Step::Write, &err))?;
    let read = read_back(objects, settings, &path, &data).await;
    // Delete even when reading failed, so a failed check leaves nothing behind.
    let deleted = objects.delete(&path).await;
    read?;
    match deleted {
        Ok(()) | Err(object_store::Error::NotFound { .. }) => {}
        Err(err) => return Err(failed(settings, Step::Delete, &err)),
    }
    match objects.head(&path).await {
        Err(object_store::Error::NotFound { .. }) => {}
        Ok(_) => tracing::warn!(
            storage = %settings.describe(),
            "the storage check's probe object still reads back after it was deleted; the store may \
             be slow to show deletes"
        ),
        Err(err) => tracing::warn!(
            storage = %settings.describe(),
            error = %err,
            "could not confirm the storage check's probe object is gone"
        ),
    }
    Ok(())
}

async fn read_back(
    objects: &Objects,
    settings: &StorageSettings,
    path: &Path,
    data: &Bytes,
) -> Result<(), CheckError> {
    let whole = async { objects.get(path).await?.bytes().await }
        .await
        .map_err(|err| failed(settings, Step::Read, &err))?;
    if whole != *data {
        return Err(mismatch(settings, Step::Read));
    }
    let part = objects
        .get_range(path, RANGE)
        .await
        .map_err(|err| failed(settings, Step::RangeRead, &err))?;
    if part != data.slice(RANGE.start as usize..RANGE.end as usize) {
        return Err(mismatch(settings, Step::RangeRead));
    }
    Ok(())
}

/// Bytes no store could have by chance.
fn probe_bytes(path: &Path) -> Bytes {
    let mut data = vec![0u8; SIZE];
    blake3::Hasher::new()
        .update(path.as_ref().as_bytes())
        .finalize_xof()
        .fill(&mut data);
    Bytes::from(data)
}

/// A note to log once the check passes, for stores whose defaults cost money.
pub fn reminder(settings: &StorageSettings) -> Option<&'static str> {
    (settings.kind() == BackendKind::B2).then_some(
        "B2 keeps deleted files, and bills them, unless the bucket's lifecycle setting is \
         \"Keep only the last version of the file\" (docs/self-hosting/storage.md)",
    )
}

fn failed(settings: &StorageSettings, step: Step, err: &object_store::Error) -> CheckError {
    // An encrypted probe that doesn't open: the store gave back other bytes.
    if crate::encryption::store::sealing_error(err).is_some() {
        return mismatch(settings, step);
    }
    store_failure(settings, step, "the probe object", err)
}

/// A failed request to the store, in the storage check's words: where, the likely cause, then
/// what the store said. `object` is what the request was for ("the probe object").
pub fn store_failure(
    settings: &StorageSettings,
    step: Step,
    object: &str,
    err: &object_store::Error,
) -> CheckError {
    CheckError {
        step,
        message: format!(
            "Storage check failed for {}: {}\n  ({} {object}; the store said: {})",
            settings.describe(),
            explain(settings, step, err),
            step.doing(),
            said(err)
        ),
    }
}

fn mismatch(settings: &StorageSettings, step: Step) -> CheckError {
    let provider = match settings {
        StorageSettings::Local { .. } => "the local folder".to_string(),
        StorageSettings::Bucket(bucket) => bucket.provider(),
        StorageSettings::Cloud(_) => "Otterflo Cloud storage".to_string(),
    };
    let what = match step {
        Step::RangeRead => format!(
            "{provider} returned the wrong bytes for a range read. The service reads parts of \
             chunks, so the store must support Range requests"
        ),
        _ => format!(
            "{provider} returned other bytes than were written. Something between this machine \
             and the store changes data (a proxy?), or the store is broken"
        ),
    };
    CheckError {
        step,
        message: format!("Storage check failed for {}: {what}", settings.describe()),
    }
}

/// The error, on one line and not too long.
fn said(err: &object_store::Error) -> String {
    let text = err
        .to_string()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    match text.char_indices().nth(400) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text,
    }
}

/// What the error says, gathered from its whole chain.
#[derive(Debug, Default)]
struct Facts {
    status: Option<u16>,
    /// The S3 error code (`<Code>InvalidAccessKeyId</Code>`).
    code: Option<String>,
    http: Option<HttpErrorKind>,
    io: Option<IoKind>,
    /// Every message in the chain, lowercased.
    text: String,
}

impl Facts {
    fn of(err: &object_store::Error) -> Self {
        let mut facts = Self {
            status: match err {
                object_store::Error::NotFound { .. } => Some(404),
                object_store::Error::PermissionDenied { .. } => Some(403),
                object_store::Error::Unauthenticated { .. } => Some(401),
                object_store::Error::Precondition { .. } => Some(412),
                object_store::Error::AlreadyExists { .. } => Some(409),
                _ => None,
            },
            ..Self::default()
        };
        let mut texts = Vec::new();
        let mut current: Option<&(dyn StdError + 'static)> = Some(err);
        while let Some(error) = current {
            texts.push(error.to_string());
            if let Some(http) = error.downcast_ref::<HttpError>() {
                facts.http.get_or_insert(http.kind());
            }
            if let Some(io) = error.downcast_ref::<std::io::Error>() {
                facts.io.get_or_insert(io.kind());
            }
            current = error.source();
        }
        let text = texts.join(": ");
        facts.code = s3_code(&text);
        if facts.status.is_none() {
            facts.status = after(&text, "status code: ")
                .and_then(|rest| rest.get(..3))
                .and_then(|digits| digits.parse().ok());
        }
        facts.text = text.to_ascii_lowercase();
        facts
    }

    fn has(&self, needle: &str) -> bool {
        self.text.contains(needle)
    }

    fn code_is(&self, codes: &[&str]) -> bool {
        self.code
            .as_deref()
            .is_some_and(|code| codes.contains(&code))
    }
}

fn after<'a>(text: &'a str, marker: &str) -> Option<&'a str> {
    text.find(marker).map(|at| &text[at + marker.len()..])
}

/// `<Code>X</Code>` from an S3 error body, or `(code: X)` from a failed DeleteObjects key.
fn s3_code(text: &str) -> Option<String> {
    let rest = after(text, "<Code>")
        .and_then(|rest| rest.find("</Code>").map(|end| &rest[..end]))
        .or_else(|| after(text, "(code: ").and_then(|rest| rest.split(')').next()))?;
    let code = rest.trim();
    (!code.is_empty() && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '.'))
        .then(|| code.to_string())
}

/// The likely cause of `err`, in plain words, naming the setting to look at.
pub fn explain(settings: &StorageSettings, step: Step, err: &object_store::Error) -> String {
    let facts = Facts::of(err);
    match settings {
        StorageSettings::Local { dir } => explain_local(&dir.display().to_string(), step, &facts),
        StorageSettings::Bucket(bucket) => explain_bucket(bucket, step, &facts),
        StorageSettings::Cloud(_) => explain_cloud(step, err, &facts),
    }
}

/// Otterflo Cloud storage: the endpoint and keys come from the product API, so the advice is
/// about the link, the network and the plan, not settings.
fn explain_cloud(step: Step, err: &object_store::Error, facts: &Facts) -> String {
    if crate::cloud::credentials_ran_out(err) {
        return "the storage credentials from the product API ran out and it gave no new ones: \
                is the API running, and can it reach Otterflo Cloud?"
            .into();
    }
    if facts.status.is_none() && (facts.http.is_some() || facts.has("dns error")) {
        return "can't reach Otterflo Cloud storage: check that this server can make HTTPS \
                requests to storage.otterflo.com (a firewall or a proxy?)"
            .into();
    }
    if facts.code_is(&[
        "InvalidAccessKeyId",
        "SignatureDoesNotMatch",
        "ExpiredToken",
        "InvalidToken",
    ]) || facts.status == Some(401)
    {
        return "Otterflo Cloud storage refused the credentials the product API gave: check \
                Settings › Otterflo Cloud (is the server still linked, with storage on?)"
            .into();
    }
    if facts.code_is(&["NoSuchBucket"]) {
        return "Otterflo Cloud has no storage for this server: check Settings › Otterflo Cloud \
                (is storage on?)"
            .into();
    }
    if facts.code_is(&["AccessDenied", "QuotaExceeded"]) || facts.status == Some(403) {
        return match step {
            Step::Write => "Otterflo Cloud storage refused the write: a plan limit may be \
                            reached (Settings › Otterflo Cloud)"
                .into(),
            _ => format!(
                "Otterflo Cloud storage refused {} an object: check Settings › Otterflo Cloud",
                step.doing()
            ),
        };
    }
    if facts.has("non-partial response when range requested") {
        return "Otterflo Cloud storage ignored the range request".into();
    }
    if let Some(status @ 500..=599) = facts.status {
        return format!(
            "Otterflo Cloud storage answered with an error ({status}) after a few tries: try \
             again in a while"
        );
    }
    format!("{} the probe object failed", step.doing())
}

fn explain_local(dir: &str, step: Step, facts: &Facts) -> String {
    let verb = match step {
        Step::Write => "write",
        Step::Read | Step::RangeRead => "read",
        Step::Delete => "delete",
        Step::List => "list",
    };
    match facts.io {
        Some(IoKind::PermissionDenied) => format!(
            "the service's user can't {verb} files in STORAGE_LOCAL_DIR {dir}: give it read and \
             write access to that folder (in Docker, check who owns the volume)"
        ),
        Some(IoKind::ReadOnlyFilesystem) => format!(
            "STORAGE_LOCAL_DIR {dir} is on a read-only file system: in Docker, mount a writable \
             volume there"
        ),
        Some(IoKind::StorageFull | IoKind::QuotaExceeded) => {
            format!("the disk that holds STORAGE_LOCAL_DIR {dir} is full")
        }
        _ if facts.status == Some(404) && matches!(step, Step::Read | Step::RangeRead) => format!(
            "the probe file was written but isn't there to read: is something else removing files \
             in {dir}?"
        ),
        _ => format!("{} a file in STORAGE_LOCAL_DIR {dir} failed", step.doing()),
    }
}

fn explain_bucket(bucket: &BucketSettings, step: Step, facts: &Facts) -> String {
    let provider = bucket.provider();
    let endpoint = bucket.endpoint_url();
    let host = endpoint.split("://").nth(1).unwrap_or(&endpoint);
    let host = host.split([':', '/']).next().unwrap_or(host).to_string();
    let region = &bucket.region;
    let name = &bucket.bucket;
    let kind = if bucket.is_aws() {
        Some("aws")
    } else {
        match bucket.kind {
            BackendKind::R2 => Some("r2"),
            BackendKind::B2 => Some("b2"),
            _ => None,
        }
    };
    let machine = matches!(bucket.credentials, Credentials::Machine { .. });

    // The machine's own credentials.
    if machine && (facts.has("169.254.169.254") || facts.has("169.254.170.2")) {
        return "no AWS credentials: S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY aren't set, no AWS \
                credential variables are set, and this machine has no instance role (nothing \
                answered at 169.254.169.254). Set the keys, or give the machine a role"
            .into();
    }
    if machine && (facts.has("assumerolewithwebidentity") || facts.has("://sts.")) {
        return "the web identity role couldn't be assumed: check AWS_ROLE_ARN, \
                AWS_WEB_IDENTITY_TOKEN_FILE and the role's trust policy"
            .into();
    }

    // Reaching the store at all.
    if facts.status.is_none() {
        if facts.has("dns error")
            || facts.has("failed to lookup address")
            || facts.has("name or service not known")
            || facts.has("nodename nor servname")
            || facts.has("no such host")
        {
            return match kind {
                Some("b2") => format!(
                    "can't find {host}: is the region right? S3_REGION={region} gives that \
                     address; the bucket's Endpoint on B2's Buckets page shows the right one"
                ),
                Some("r2") => format!("can't find {host}: is R2_ACCOUNT_ID right?"),
                Some("aws") => format!("can't find {host}: is S3_REGION ({region}) right?"),
                _ => format!("can't find {host}: is S3_ENDPOINT right?"),
            };
        }
        if facts.has("certificate")
            || facts.has("invalidcontenttype")
            || facts.has("corrupt message")
            || facts.has("tls")
        {
            return format!(
                "the TLS connection to {endpoint} failed: a service that speaks plain HTTP needs \
                 an http:// S3_ENDPOINT, and one with its own certificate needs this machine to \
                 trust it"
            );
        }
        if facts.has("connection refused") {
            return format!(
                "nothing answers at {endpoint}: is the service running, and is the address right?"
            );
        }
        if facts.http == Some(HttpErrorKind::Timeout) || facts.has("timed out") {
            return format!(
                "{endpoint} didn't answer in time: check the address, and that this machine can \
                 reach it (a firewall or a proxy?)"
            );
        }
        if facts.http.is_some() {
            return format!("can't connect to {endpoint}: check the address and the network");
        }
    }

    if facts.code_is(&[
        "PermanentRedirect",
        "AuthorizationHeaderMalformed",
        "IllegalLocationConstraintException",
        "InvalidRegion",
    ]) || matches!(facts.status, Some(301 | 307))
        || facts.has("incorrectly configured region")
    {
        return match kind {
            Some("aws") => format!(
                "the bucket `{name}` is in another region than S3_REGION={region}: set S3_REGION \
                 to the bucket's region (the S3 console shows it)"
            ),
            Some("b2") => format!(
                "B2 says the region is wrong: is S3_REGION ({region}) the bucket's region? The \
                 bucket's Endpoint on B2's Buckets page shows it"
            ),
            _ => format!("{provider} says the region is wrong: check S3_REGION ({region})"),
        };
    }
    if facts.code_is(&["RequestTimeTooSkewed"]) {
        return "this machine's clock is off: requests carry the time and are refused when it is \
                more than 15 minutes out. Sync the clock (NTP)"
            .into();
    }
    if facts.code_is(&["ExpiredToken", "TokenRefreshRequired", "InvalidToken"]) {
        return "the session credentials have expired or aren't valid: renew them".into();
    }
    // R2 answers a key of the wrong length with InvalidArgument ("Credential access key has
    // length 20, should be 32").
    let bad_key_argument =
        facts.code_is(&["InvalidArgument"]) && (facts.has("credential") || facts.has("access key"));
    if facts.code_is(&["InvalidAccessKeyId", "Unauthorized"])
        || bad_key_argument
        || facts.status == Some(401)
    {
        return match kind {
            Some("b2") => format!(
                "B2 rejected the key: is the region right? A B2 key works only in its account's \
                 region (S3_REGION={region} sends requests to {host}). Also check that \
                 S3_ACCESS_KEY_ID is the keyID, not the key's name"
            ),
            Some("r2") => "R2 rejected the key: S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be \
                           an R2 API token's Access Key ID and Secret Access Key (not a Cloudflare \
                           API token), from the account in R2_ACCOUNT_ID"
                .into(),
            Some("aws") if machine => {
                "AWS rejected the machine's credentials: check its role or the AWS_* variables"
                    .into()
            }
            Some("aws") => "AWS rejected the access key: check S3_ACCESS_KEY_ID".into(),
            _ => format!("{provider} rejected the access key: check S3_ACCESS_KEY_ID"),
        };
    }
    if facts.code_is(&["SignatureDoesNotMatch"]) {
        return match kind {
            Some("b2") => "B2 rejected the key's secret: check S3_SECRET_ACCESS_KEY (the \
                           applicationKey, shown once when the key was made)"
                .into(),
            Some("r2") => "R2 rejected the secret: check S3_SECRET_ACCESS_KEY (the token's Secret \
                           Access Key)"
                .into(),
            Some("aws") => "AWS rejected the secret: check S3_SECRET_ACCESS_KEY".into(),
            _ => format!(
                "{provider} rejected the signature: check S3_SECRET_ACCESS_KEY, and S3_REGION \
                 ({region}) if the service expects another region"
            ),
        };
    }
    if facts.code_is(&["NoSuchBucket"])
        || (facts.status == Some(404) && matches!(step, Step::Write | Step::List))
    {
        return match kind {
            Some("b2") => format!(
                "there's no bucket `{name}` in B2's {region}: check S3_BUCKET, and that S3_REGION \
                 is the bucket's region"
            ),
            Some("r2") => format!(
                "there's no bucket `{name}` in that R2 account: check S3_BUCKET and R2_ACCOUNT_ID \
                 (and R2_JURISDICTION for an EU or FedRAMP bucket)"
            ),
            Some("aws") => format!("there's no bucket `{name}`: check S3_BUCKET"),
            _ => format!("there's no bucket `{name}` at {endpoint}: create it, or check S3_BUCKET"),
        };
    }
    if facts.code_is(&["AccessDenied", "AllAccessDisabled"]) || facts.status == Some(403) {
        let (b2, aws) = match step {
            Step::Write => ("writeFiles", "s3:PutObject"),
            Step::Read | Step::RangeRead => ("readFiles", "s3:GetObject"),
            Step::Delete => ("deleteFiles", "s3:DeleteObject"),
            Step::List => ("listFiles", "s3:ListBucket"),
        };
        let permission = match kind {
            Some("b2") => {
                format!("B2's {b2} capability, on this bucket if the key is limited to one")
            }
            Some("r2") => "an R2 API token with Object Read & Write on this bucket".into(),
            Some("aws") => aws.to_string(),
            _ => "ask the service's admin".into(),
        };
        return match step {
            Step::Write if kind == Some("b2") => format!(
                "B2 refused the write: is the region right? Also check that the key has \
                 {permission}"
            ),
            Step::Write => format!(
                "the key may not write to the bucket `{name}`: give it write access ({permission})"
            ),
            Step::Read | Step::RangeRead => format!(
                "the key may write to the bucket `{name}` but not read: give it read access \
                 ({permission})"
            ),
            Step::Delete => format!(
                "the key may write and read but not delete. The service deletes chunks no version \
                 uses, so it needs delete access ({permission})"
            ),
            Step::List => format!(
                "the key may not list the bucket `{name}`, which migrate needs ({permission})"
            ),
        };
    }
    if facts.has("non-partial response when range requested") {
        return format!(
            "{provider} ignored the range request. The service reads parts of chunks, so the store \
             must support Range requests"
        );
    }
    if facts.status == Some(404) {
        return "the probe object was written but reading it back found nothing: the store isn't \
                read-after-write consistent, or a rule removes new objects"
            .into();
    }
    if facts.code_is(&["NotImplemented"]) || facts.status == Some(501) {
        let what = match step {
            Step::Delete => {
                "multi-object delete (DeleteObjects), which the service deletes chunks with"
            }
            Step::RangeRead => "range reads",
            _ => "a request the service needs",
        };
        return format!("{provider} doesn't support {what}");
    }
    if facts.code_is(&["InvalidBucketName"]) {
        return format!("S3_BUCKET ({name}) isn't a valid bucket name");
    }
    if let Some(status @ 500..=599) = facts.status {
        return format!(
            "{provider} answered with an error ({status}) after a few tries: it may be down, so \
             try again in a while"
        );
    }
    format!("{} the probe object failed", step.doing())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local() -> StorageSettings {
        StorageSettings::Local {
            dir: "/srv/otterflo/objects".into(),
        }
    }

    fn io_error(kind: IoKind) -> object_store::Error {
        object_store::Error::Generic {
            store: "LocalFileSystem",
            source: Box::new(std::io::Error::new(kind, "os error")),
        }
    }

    #[test]
    fn reads_s3_error_codes() {
        assert_eq!(
            s3_code("403 Forbidden: <?xml?><Error><Code>InvalidAccessKeyId</Code></Error>")
                .as_deref(),
            Some("InvalidAccessKeyId")
        );
        assert_eq!(
            s3_code("DeleteObjects request failed for key k: denied (code: AccessDenied)")
                .as_deref(),
            Some("AccessDenied")
        );
        assert_eq!(s3_code("no code here"), None);
    }

    #[test]
    fn local_errors_name_the_folder() {
        let denied = explain(&local(), Step::Write, &io_error(IoKind::PermissionDenied));
        assert!(denied.contains("can't write files in STORAGE_LOCAL_DIR /srv/otterflo/objects"));
        let read_only = explain(&local(), Step::Write, &io_error(IoKind::ReadOnlyFilesystem));
        assert!(read_only.contains("read-only file system"), "{read_only}");
        let full = explain(&local(), Step::Write, &io_error(IoKind::StorageFull));
        assert!(full.contains("is full"), "{full}");
        let gone = object_store::Error::NotFound {
            path: "otterflo-probe/x".into(),
            source: "missing".into(),
        };
        assert!(explain(&local(), Step::Read, &gone).contains("isn't there to read"));
    }

    #[test]
    fn no_machine_credentials_are_explained() {
        let aws = StorageSettings::from_lookup(|name| {
            match name {
                "S3_BUCKET" => Some("acme-files"),
                "S3_REGION" => Some("us-east-1"),
                _ => None,
            }
            .map(String::from)
        })
        .unwrap();
        // What object_store says when nothing answers at the instance metadata address.
        let err = object_store::Error::Generic {
            store: "S3",
            source: Box::new(std::io::Error::other(
                "Error performing PUT http://169.254.169.254/latest/api/token in 3s, after 2 \
                 retries - HTTP error: error sending request",
            )),
        };
        let message = explain(&aws, Step::Write, &err);
        assert!(message.starts_with("no AWS credentials"), "{message}");
    }

    #[test]
    fn mismatches_say_what_the_store_did() {
        let message = mismatch(&local(), Step::RangeRead).message;
        assert!(message.contains("Range requests"), "{message}");
        let message = mismatch(&local(), Step::Read).message;
        assert!(
            message.contains("other bytes than were written"),
            "{message}"
        );
    }

    #[test]
    fn only_b2_gets_the_lifecycle_reminder() {
        assert!(reminder(&local()).is_none());
        let b2 = StorageSettings::from_lookup(|name| {
            match name {
                "STORAGE_BACKEND" => Some("b2"),
                "S3_REGION" => Some("us-west-004"),
                "S3_BUCKET" => Some("acme-files"),
                "S3_ACCESS_KEY_ID" | "S3_SECRET_ACCESS_KEY" => Some("x"),
                _ => None,
            }
            .map(String::from)
        })
        .unwrap();
        assert!(
            reminder(&b2)
                .unwrap()
                .contains("Keep only the last version of the file")
        );
    }
}
