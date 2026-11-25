//! `otterflo://` links. Any web page or app can fire one, so each is read strictly: a known
//! target, exactly its parameters (no others, none twice), short values from a narrow alphabet,
//! and nothing encoded that could turn into a path separator. Anything else is dropped silently.
//! What a link names (an account, a drive, a page) is checked against the signed-in accounts
//! before the app acts on it (src/lib.rs, src/state.rs).

use url::Url;

/// Longest id or code a link may carry.
const MAX_VALUE: usize = 256;
/// Longest web app address `otterflo://open` may carry.
const MAX_PATH: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeepLink {
    /// `otterflo://signed-in?code=…&state=…`: the browser page's Continue.
    SignedIn { code: String, state: String },
    /// `otterflo://signed-in?error=access_denied&state=…`: the browser page's Cancel.
    SignInCanceled { state: String },
    /// `otterflo://open?path=/w/<slug>/…[&user=…&ws=…&node=…]`: a page of the web app. Finder's
    /// "Open in Otterflo" names the account (`user`) and the drive (`ws`, `node`) too.
    Open { slug: String, path: String, user: Option<String>, workspace: Option<String> },
    /// `otterflo://claude-code?user=…&ws=…[&node=…]`: Finder's "Open in Claude Code" (the drive
    /// extension can't start Terminal or an editor itself).
    ClaudeCode { user: String, workspace: String, node: Option<String> },
}

/// Ids, codes and `state`: unreserved URL characters only (RFC 3986).
fn is_token(value: &str) -> bool {
    !value.is_empty() && value.len() <= MAX_VALUE && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~'))
        && value != "."
        && value != ".."
}

/// The query's parameters, when they are exactly `required` plus any of `optional`, each once.
fn params<'a>(url: &Url, required: &[&'a str], optional: &[&'a str]) -> Option<Vec<(&'a str, String)>> {
    let mut found: Vec<(&'a str, String)> = Vec::new();
    for (key, value) in url.query_pairs() {
        let name = required.iter().chain(optional).find(|name| **name == key)?;
        if found.iter().any(|(seen, _)| seen == name) {
            return None;
        }
        found.push((name, value.into_owned()));
    }
    required.iter().all(|name| found.iter().any(|(seen, _)| seen == name)).then_some(found)
}

fn take(found: &[(&str, String)], name: &str) -> Option<String> {
    found.iter().find(|(key, _)| *key == name).map(|(_, value)| value.clone())
}

/// A web app address the app may show: `/w/<slug>` or `/w/<slug>/…`, plain characters only, no
/// `..` or `.` segment, no `//`. Returns the slug.
pub fn web_path_slug(path: &str) -> Option<String> {
    if path.len() > MAX_PATH || !path.starts_with("/w/") || path.contains("//") {
        return None;
    }
    let (route, query) = path.split_once('?').unwrap_or((path, ""));
    let plain = |s: &str, extra: &[u8]| s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/') || extra.contains(&b));
    if !plain(route, &[]) || !plain(query, b"=&") {
        return None;
    }
    let segments: Vec<&str> = route.split('/').skip(1).collect();
    if segments.iter().any(|segment| *segment == ".." || *segment == ".") {
        return None;
    }
    let slug = segments.get(1)?;
    (!slug.is_empty() && slug.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')).then(|| slug.to_string())
}

pub fn parse(raw: &str) -> Option<DeepLink> {
    if raw.len() > 2048 {
        return None;
    }
    // Encoded separators and dots never belong in these links.
    let lower = raw.to_ascii_lowercase();
    if ["%2f", "%5c", "%2e", "%00"].iter().any(|encoded| lower.contains(encoded)) {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "otterflo"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
        || !matches!(url.path(), "" | "/")
    {
        return None;
    }
    match url.host_str()? {
        "signed-in" => {
            if let Some(found) = params(&url, &["code", "state"], &[]) {
                let (code, state) = (take(&found, "code")?, take(&found, "state")?);
                return (is_token(&code) && is_token(&state)).then_some(DeepLink::SignedIn { code, state });
            }
            let found = params(&url, &["error", "state"], &[])?;
            let (error, state) = (take(&found, "error")?, take(&found, "state")?);
            (error == "access_denied" && is_token(&state)).then_some(DeepLink::SignInCanceled { state })
        }
        "open" => {
            let found = params(&url, &["path"], &["user", "ws", "node"])?;
            let path = take(&found, "path")?;
            let slug = web_path_slug(&path)?;
            let (user, workspace, node) = (take(&found, "user"), take(&found, "ws"), take(&found, "node"));
            if [&user, &workspace, &node].iter().any(|value| value.as_deref().is_some_and(|value| !is_token(value))) {
                return None;
            }
            Some(DeepLink::Open { slug, path, user, workspace })
        }
        "claude-code" => {
            let found = params(&url, &["user", "ws"], &["node"])?;
            let (user, workspace, node) = (take(&found, "user")?, take(&found, "ws")?, take(&found, "node"));
            if !is_token(&user) || !is_token(&workspace) || node.as_deref().is_some_and(|node| !is_token(node)) {
                return None;
            }
            Some(DeepLink::ClaudeCode { user, workspace, node })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const USER: &str = "Yk3mJ0aQ8vN2";
    const WS: &str = "0b9c3f2e-1a2b-4c3d-8e9f-001122334455";
    const NODE: &str = "7d1e2f3a-4b5c-4d6e-8f70-112233445566";

    #[test]
    fn reads_the_sign_in_links() {
        assert_eq!(parse("otterflo://signed-in?code=c0de&state=s7"), Some(DeepLink::SignedIn { code: "c0de".into(), state: "s7".into() }));
        assert_eq!(parse("otterflo://signed-in?error=access_denied&state=s7"), Some(DeepLink::SignInCanceled { state: "s7".into() }));
        assert_eq!(parse("otterflo://signed-in?error=other&state=s7"), None);
        assert_eq!(parse("otterflo://signed-in?code=c0de"), None);
        assert_eq!(parse("otterflo://signed-in?code=&state=s7"), None);
        assert_eq!(parse("otterflo://signed-in?code=c0de&state=s7&next=https://evil.example"), None, "extra parameter");
        assert_eq!(parse("otterflo://signed-in?code=a&code=b&state=s7"), None, "repeated parameter");
        assert_eq!(parse("https://signed-in?code=c&state=s"), None);
    }

    #[test]
    fn reads_finder_s_open_in_claude_code() {
        assert_eq!(
            parse(&format!("otterflo://claude-code?user={USER}&ws={WS}&node={NODE}")),
            Some(DeepLink::ClaudeCode { user: USER.into(), workspace: WS.into(), node: Some(NODE.into()) })
        );
        assert_eq!(
            parse(&format!("otterflo://claude-code?ws={WS}&user={USER}")),
            Some(DeepLink::ClaudeCode { user: USER.into(), workspace: WS.into(), node: None })
        );
    }

    #[test]
    fn refuses_claude_code_links_that_could_point_elsewhere() {
        let refused = [
            format!("otterflo://claude-code?user={USER}"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node={NODE}&path=/etc"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&cmd=rm"),
            format!("otterflo://claude-code?user={USER}&ws=..&node={NODE}"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node=.."),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node=a%2Fb"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node=a%2fb"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node=..%2F..%2Fetc"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node=a/b"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node=a%20b"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node=$(touch%20x)"),
            format!("otterflo://claude-code?user={USER}&ws={WS}&node={}", "a".repeat(MAX_VALUE + 1)),
            format!("otterflo://claude-code?user={USER}&user={USER}&ws={WS}"),
            format!("otterflo://claude-code/extra?user={USER}&ws={WS}"),
            format!("otterflo://claude-code?user={USER}&ws={WS}#frag"),
            format!("otterflo://someone@claude-code?user={USER}&ws={WS}"),
        ];
        for link in refused {
            assert_eq!(parse(&link), None, "{link}");
        }
    }

    #[test]
    fn opens_only_web_app_addresses() {
        let open = |slug: &str, path: &str| DeepLink::Open { slug: slug.into(), path: path.into(), user: None, workspace: None };
        assert_eq!(parse("otterflo://open?path=/w/fernway/settings/this-mac"), Some(open("fernway", "/w/fernway/settings/this-mac")));
        assert_eq!(parse("otterflo://open?path=/w/fernway"), Some(open("fernway", "/w/fernway")));
        assert_eq!(parse("otterflo://open?path=/w/fernway/files?chat=abc"), Some(open("fernway", "/w/fernway/files?chat=abc")));
        // Finder's "Open in Otterflo" names the account and the drive too.
        assert_eq!(
            parse(&format!("otterflo://open?path=/w/fernway/files/plan-4f0e&user={USER}&ws={WS}&node={NODE}")),
            Some(DeepLink::Open {
                slug: "fernway".into(),
                path: "/w/fernway/files/plan-4f0e".into(),
                user: Some(USER.into()),
                workspace: Some(WS.into())
            })
        );
        assert_eq!(parse("otterflo://open?path=/w/fernway&user=.."), None);
        assert_eq!(parse(&format!("otterflo://open?path=/w/fernway&user={USER}&user={USER}")), None);
        for link in [
            "otterflo://open?path=//evil.example",
            "otterflo://open?path=https://evil.example",
            "otterflo://open?path=/settings",
            "otterflo://open?path=/w/../desktop/setup",
            "otterflo://open?path=/w/fernway/../../x",
            "otterflo://open?path=/w/fernway%2F..%2Fx",
            "otterflo://open?path=/w/Fernway",
            "otterflo://open?path=/w/fernway/<script>",
            "otterflo://open?path=/w/fernway&next=x",
            "otterflo://open?path=/w/a&path=/w/b",
            "otterflo://unknown",
        ] {
            assert_eq!(parse(link), None, "{link}");
        }
        assert_eq!(parse(&format!("otterflo://open?path=/w/{}", "a".repeat(MAX_PATH))), None);
    }
}
