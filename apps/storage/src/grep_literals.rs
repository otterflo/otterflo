//! The literal text any match of a `grep` pattern must contain, for the product API's trigram
//! index (`POST /v1/grep/plan`, contracts/storage-api.yaml; contracts/search.md, "grep_files and
//! the index").
//!
//! The pattern is parsed with regex-syntax, the parser the `regex` crate itself runs, so this
//! sees exactly the expression grep matches. Each piece of it is summed up as in Russ Cox's
//! "Regular Expression Matching with a Trigram Index": the strings it matches when they are few,
//! the starts and ends of its matches otherwise, and a condition every text holding a match meets.
//! The condition only ever errs toward true: a text it rules out can't hold a match. Every place
//! in a literal is a small set of characters, so a case-insensitive pattern needs no cross
//! product (`(?i)ks` is `[Kk\u{212A}][Ss\u{17F}]`).
//!
//! Texts the index holds never contain NUL (the index keeps a file whose text has one aside), so
//! a literal that needs NUL can't be in one: it rules everything out.

use regex_syntax::hir::{Class, Hir, HirKind};
use serde_json::{Value, json};

/// Most characters one place may hold; a wider class is any character.
pub const MAX_PLACE_CHARS: u32 = 4;
/// Most strings in one set (whole matches, starts or ends).
pub const MAX_SET: usize = 16;
/// Most places in one literal. Longer literals are cut: a part of a required literal is required.
pub const MAX_LITERAL: usize = 256;
/// How many times a repeated piece is written out (`a{3}` is `aaa`); more count as at least once.
const MAX_REPEAT: u32 = 4;

/// The characters one place of a literal may hold, sorted and without repeats.
pub type Place = Vec<char>;
/// Places in a row: a text holds it where consecutive characters each fall in their place.
pub type Literal = Vec<Place>;

/// What a text holding a match must contain.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Query {
    /// Nothing is known: any text may hold a match.
    All,
    /// No text the index holds can hold a match.
    None,
    /// This literal.
    Lit(Literal),
    And(Vec<Query>),
    Or(Vec<Query>),
}

impl Query {
    /// The query as `POST /v1/grep/plan` sends it: `{"all":true}`, `{"none":true}`,
    /// `{"lit":["f","o","o"]}` (each place a string of its characters), `{"and":[…]}`, `{"or":[…]}`.
    pub fn to_json(&self) -> Value {
        match self {
            Query::All => json!({ "all": true }),
            Query::None => json!({ "none": true }),
            Query::Lit(lit) => json!({
                "lit": lit.iter().map(|place| place.iter().collect::<String>()).collect::<Vec<_>>()
            }),
            Query::And(parts) => {
                json!({ "and": parts.iter().map(Query::to_json).collect::<Vec<_>>() })
            }
            Query::Or(parts) => {
                json!({ "or": parts.iter().map(Query::to_json).collect::<Vec<_>>() })
            }
        }
    }

    /// Whether `text` meets the query (tests, and what the index's `LIKE` and `~` work out).
    pub fn holds(&self, text: &str) -> bool {
        match self {
            Query::All => true,
            Query::None => false,
            Query::Lit(lit) => contains(text, lit),
            Query::And(parts) => parts.iter().all(|part| part.holds(text)),
            Query::Or(parts) => parts.iter().any(|part| part.holds(text)),
        }
    }
}

/// Whether some run of characters of `text` falls in `lit`'s places.
fn contains(text: &str, lit: &Literal) -> bool {
    if lit.is_empty() {
        return true;
    }
    let chars: Vec<char> = text.chars().collect();
    if chars.len() < lit.len() {
        return false;
    }
    (0..=chars.len() - lit.len()).any(|start| {
        lit.iter()
            .enumerate()
            .all(|(i, place)| place.contains(&chars[start + i]))
    })
}

fn lit_query(lit: &Literal) -> Query {
    if lit.is_empty() {
        Query::All
    } else {
        Query::Lit(lit.iter().take(MAX_LITERAL).cloned().collect())
    }
}

/// Whether every text holding `b` holds `a` too: `a` is a run inside `b`, place by place no
/// narrower.
fn implies(b: &Literal, a: &Literal) -> bool {
    a.len() <= b.len()
        && (0..=b.len() - a.len()).any(|start| {
            a.iter()
                .enumerate()
                .all(|(i, place)| b[start + i].iter().all(|c| place.contains(c)))
        })
}

/// Literals in an AND that a longer one there already requires go; in an OR, literals that
/// imply a shorter one there go.
fn prune(parts: Vec<Query>, keep_longer: bool) -> Vec<Query> {
    let lits: Vec<Literal> = parts
        .iter()
        .filter_map(|part| match part {
            Query::Lit(lit) => Some(lit.clone()),
            _ => None,
        })
        .collect();
    parts
        .into_iter()
        .filter(|part| {
            let Query::Lit(lit) = part else { return true };
            !lits.iter().any(|other| {
                other != lit
                    && if keep_longer {
                        implies(other, lit)
                    } else {
                        implies(lit, other)
                    }
            })
        })
        .collect()
}

fn and(parts: Vec<Query>) -> Query {
    let mut out: Vec<Query> = Vec::new();
    for part in parts {
        match part {
            Query::All => {}
            Query::None => return Query::None,
            Query::And(inner) => {
                for q in inner {
                    if !out.contains(&q) {
                        out.push(q);
                    }
                }
            }
            other => {
                if !out.contains(&other) {
                    out.push(other);
                }
            }
        }
    }
    let mut out = prune(out, true);
    match out.len() {
        0 => Query::All,
        1 => out.pop().unwrap(),
        _ => Query::And(out),
    }
}

fn or(parts: Vec<Query>) -> Query {
    let mut out: Vec<Query> = Vec::new();
    for part in parts {
        match part {
            Query::All => return Query::All,
            Query::None => {}
            Query::Or(inner) => {
                for q in inner {
                    if !out.contains(&q) {
                        out.push(q);
                    }
                }
            }
            other => {
                if !out.contains(&other) {
                    out.push(other);
                }
            }
        }
    }
    let mut out = prune(out, false);
    match out.len() {
        0 => Query::None,
        1 => out.pop().unwrap(),
        _ => Query::Or(out),
    }
}

fn or_of(set: &[Literal]) -> Query {
    or(set.iter().map(lit_query).collect())
}

/// What is known about one piece of a pattern.
#[derive(Debug, Clone)]
struct Info {
    /// Every string a match of the piece can be, when they are few. An empty set: no match.
    exact: Option<Vec<Literal>>,
    /// Without `exact`: every match starts with one of these (an empty literal: no knowledge).
    prefix: Vec<Literal>,
    /// Without `exact`: every match ends with one of these.
    suffix: Vec<Literal>,
    /// Every text holding a match of the piece meets this.
    query: Query,
}

impl Info {
    fn exact(set: Vec<Literal>) -> Self {
        Info {
            exact: Some(set),
            prefix: Vec::new(),
            suffix: Vec::new(),
            query: Query::All,
        }
        .checked()
    }

    fn empty_string() -> Self {
        Info::exact(vec![Vec::new()])
    }

    fn no_match() -> Self {
        Info::exact(Vec::new())
    }

    fn anything() -> Self {
        Info {
            exact: None,
            prefix: vec![Vec::new()],
            suffix: vec![Vec::new()],
            query: Query::All,
        }
    }

    fn prefixes(&self) -> Vec<Literal> {
        self.exact.clone().unwrap_or_else(|| self.prefix.clone())
    }

    fn suffixes(&self) -> Vec<Literal> {
        self.exact.clone().unwrap_or_else(|| self.suffix.clone())
    }

    /// The same knowledge without `exact`: its strings join the query, the starts and the ends.
    fn inexact(mut self) -> Self {
        if let Some(set) = self.exact.take() {
            self.query = and(vec![self.query, or_of(&set)]);
            self.prefix = trim_prefixes(set.clone());
            self.suffix = trim_suffixes(set);
        }
        self
    }

    /// Too many or too long exact strings are given up for starts, ends and the query.
    fn checked(self) -> Self {
        match &self.exact {
            Some(set) if set.len() > MAX_SET || set.iter().any(|lit| lit.len() > MAX_LITERAL) => {
                self.inexact()
            }
            _ => self,
        }
    }
}

fn dedup(mut set: Vec<Literal>) -> Vec<Literal> {
    let mut out: Vec<Literal> = Vec::with_capacity(set.len());
    for lit in set.drain(..) {
        if !out.contains(&lit) {
            out.push(lit);
        }
    }
    out
}

fn cross(a: &[Literal], b: &[Literal]) -> Vec<Literal> {
    let mut out = Vec::with_capacity(a.len() * b.len());
    for x in a {
        for y in b {
            let mut lit = x.clone();
            lit.extend(y.iter().cloned());
            out.push(lit);
        }
    }
    dedup(out)
}

fn union(a: &[Literal], b: &[Literal]) -> Vec<Literal> {
    dedup(a.iter().chain(b.iter()).cloned().collect())
}

/// Starts, cut shorter until there are at most MAX_SET (at worst one empty start: no knowledge).
fn trim_prefixes(set: Vec<Literal>) -> Vec<Literal> {
    trim(set, |lit, n| lit.iter().take(n).cloned().collect())
}

/// Ends, kept to their last places, as trim_prefixes.
fn trim_suffixes(set: Vec<Literal>) -> Vec<Literal> {
    trim(set, |lit, n| {
        lit.iter()
            .skip(lit.len().saturating_sub(n))
            .cloned()
            .collect()
    })
}

fn trim(set: Vec<Literal>, cut: impl Fn(&Literal, usize) -> Literal) -> Vec<Literal> {
    for n in [MAX_LITERAL, 32, 8, 3, 0] {
        let cut_set = dedup(set.iter().map(|lit| cut(lit, n)).collect());
        if cut_set.len() <= MAX_SET {
            return cut_set;
        }
    }
    vec![Vec::new()]
}

fn concat(x: Info, y: Info) -> Info {
    if let (Some(a), Some(b)) = (&x.exact, &y.exact)
        && a.len() * b.len() <= MAX_SET
    {
        let set = cross(a, b);
        if set.iter().all(|lit| lit.len() <= MAX_LITERAL) {
            return Info {
                exact: Some(set),
                prefix: Vec::new(),
                suffix: Vec::new(),
                query: and(vec![x.query, y.query]),
            };
        }
    }
    let (ends, starts) = (x.suffixes(), y.prefixes());
    // Where the two meet: an end of x runs straight into a start of y.
    let seam = if ends.len() * starts.len() <= MAX_SET {
        or_of(&cross(&ends, &starts))
    } else {
        Query::All
    };
    let prefix = match &x.exact {
        Some(a) if a.len() * starts.len() <= MAX_SET => cross(a, &starts),
        Some(a) => a.clone(),
        None => x.prefix.clone(),
    };
    let suffix = match &y.exact {
        Some(b) if ends.len() * b.len() <= MAX_SET => cross(&ends, b),
        Some(b) => b.clone(),
        None => y.suffix.clone(),
    };
    let (x, y) = (x.inexact(), y.inexact());
    Info {
        exact: None,
        prefix: trim_prefixes(prefix),
        suffix: trim_suffixes(suffix),
        query: and(vec![x.query, y.query, seam]),
    }
}

fn alternate(x: Info, y: Info) -> Info {
    if let (Some(a), Some(b)) = (&x.exact, &y.exact) {
        let set = union(a, b);
        if set.len() <= MAX_SET {
            return Info {
                exact: Some(set),
                prefix: Vec::new(),
                suffix: Vec::new(),
                query: or(vec![x.query, y.query]),
            };
        }
    }
    let prefix = union(&x.prefixes(), &y.prefixes());
    let suffix = union(&x.suffixes(), &y.suffixes());
    let (x, y) = (x.inexact(), y.inexact());
    Info {
        exact: None,
        prefix: trim_prefixes(prefix),
        suffix: trim_suffixes(suffix),
        query: or(vec![x.query, y.query]),
    }
}

fn place_of(c: char) -> Option<Place> {
    (c != '\0').then(|| vec![c])
}

fn class(class: &Class) -> Info {
    let mut chars: Vec<char> = Vec::new();
    match class {
        Class::Unicode(set) => {
            let count: u64 = set
                .ranges()
                .iter()
                .map(|r| u64::from(r.end()) - u64::from(r.start()) + 1)
                .sum();
            if count > u64::from(MAX_PLACE_CHARS) {
                return Info::anything();
            }
            for range in set.ranges() {
                chars.extend(range.start()..=range.end());
            }
        }
        Class::Bytes(set) => {
            let count: u32 = set
                .ranges()
                .iter()
                .map(|r| u32::from(r.end()) - u32::from(r.start()) + 1)
                .sum();
            if count > MAX_PLACE_CHARS || set.ranges().iter().any(|r| r.end() > 0x7F) {
                return Info::anything();
            }
            for range in set.ranges() {
                chars.extend((range.start()..=range.end()).map(char::from));
            }
        }
    }
    chars.retain(|c| *c != '\0');
    chars.sort_unstable();
    chars.dedup();
    if chars.is_empty() {
        Info::no_match()
    } else {
        Info::exact(vec![vec![chars]])
    }
}

fn analyze(hir: &Hir) -> Info {
    match hir.kind() {
        HirKind::Empty | HirKind::Look(_) => Info::empty_string(),
        HirKind::Literal(literal) => match std::str::from_utf8(&literal.0) {
            Ok(text) => match text.chars().map(place_of).collect::<Option<Literal>>() {
                Some(lit) => Info::exact(vec![lit]),
                None => Info::no_match(),
            },
            Err(_) => Info::anything(),
        },
        HirKind::Class(set) => class(set),
        HirKind::Capture(capture) => analyze(&capture.sub),
        HirKind::Repetition(rep) => {
            let sub = analyze(&rep.sub);
            match (rep.min, rep.max) {
                (0, Some(0)) => Info::empty_string(),
                (0, Some(1)) => alternate(sub, Info::empty_string()),
                (0, _) => Info::anything(),
                (min, max) => {
                    let written = min.min(MAX_REPEAT);
                    let mut info = sub.clone();
                    for _ in 1..written {
                        info = concat(info, sub.clone());
                    }
                    if written < min || max != Some(min) {
                        // The rest may be empty or more: nothing more is known of it.
                        info = concat(info, Info::anything());
                    }
                    info
                }
            }
        }
        HirKind::Concat(parts) => parts
            .iter()
            .map(analyze)
            .reduce(concat)
            .unwrap_or_else(Info::empty_string),
        HirKind::Alternation(parts) => parts
            .iter()
            .map(analyze)
            .reduce(alternate)
            .unwrap_or_else(Info::no_match),
    }
}

/// What every text holding a match of `hir` contains.
pub fn required(hir: &Hir) -> Query {
    let info = analyze(hir);
    if info.exact.is_some() {
        return info.inexact().query;
    }
    and(vec![info.query, or_of(&info.prefix), or_of(&info.suffix)])
}

/// Parses `pattern` as grep does (grep::compile checks it first) and works out its query.
pub fn plan(pattern: &str, ignore_case: bool) -> Result<Query, Box<regex_syntax::Error>> {
    let hir = regex_syntax::ParserBuilder::new()
        .case_insensitive(ignore_case)
        .build()
        .parse(pattern)
        .map_err(Box::new)?;
    Ok(required(&hir))
}

#[cfg(test)]
mod tests {
    use super::*;
    use regex::RegexBuilder;

    fn q(pattern: &str) -> Query {
        plan(pattern, false).unwrap()
    }

    fn lit(text: &str) -> Query {
        Query::Lit(text.chars().map(|c| vec![c]).collect())
    }

    fn places(places: &[&str]) -> Query {
        Query::Lit(places.iter().map(|p| p.chars().collect()).collect())
    }

    #[test]
    fn literals_and_their_joins() {
        assert_eq!(q("budget"), lit("budget"));
        assert_eq!(q("foo|bar"), Query::Or(vec![lit("foo"), lit("bar")]));
        assert_eq!(
            q("(foo|bar)baz"),
            Query::Or(vec![lit("foobaz"), lit("barbaz")])
        );
        assert_eq!(q(r"foo\d+bar"), Query::And(vec![lit("foo"), lit("bar")]));
        assert_eq!(q(r"\bword\b"), lit("word"));
        assert_eq!(q("^## Notes$"), lit("## Notes"));
        assert_eq!(q("abc{2}"), lit("abcc"));
        assert_eq!(q("x(ab){2,}y"), Query::And(vec![lit("xabab"), lit("y")]));
        assert_eq!(q("x-?ray"), Query::Or(vec![lit("x-ray"), lit("xray")]));
        // Starts and ends survive pieces that say nothing.
        assert_eq!(
            q(r"parse\w*Config"),
            Query::And(vec![lit("parse"), lit("Config")])
        );
        assert_eq!(q(r"(?:foo|bar).*"), Query::Or(vec![lit("foo"), lit("bar")]));
    }

    #[test]
    fn classes_are_places_and_wide_ones_are_anything() {
        assert_eq!(q("gr[ae]y"), places(&["g", "r", "ae", "y"]));
        // Case-insensitive letters are their Unicode case-fold classes: K has the Kelvin sign.
        assert_eq!(
            plan("Kit", true).unwrap(),
            places(&["Kk\u{212A}", "Ii", "Tt"])
        );
        assert_eq!(plan("σ", true).unwrap(), places(&["Σςσ"]));
        assert_eq!(q(r"[a-z]{3}"), Query::All);
        assert_eq!(q("x[0-9]y"), Query::And(vec![lit("x"), lit("y")]));
        assert_eq!(q(r"(?-u:[ab])c"), places(&["ab", "c"]));
    }

    #[test]
    fn patterns_without_literals_and_impossible_ones() {
        for pattern in [".*", r"\w+", "^$", "(a|b)*", "", r"[^x]", r"\s*"] {
            assert_eq!(q(pattern), Query::All, "{pattern}");
        }
        // An empty class never matches; NUL is never in an indexed text.
        assert_eq!(q(r"[^\s\S]"), Query::None);
        assert_eq!(q(r"a\x00b"), Query::None);
        assert_eq!(q(r"a\x00b|cde"), lit("cde"));
        assert_eq!(q(r"[\x00a]bc"), lit("abc"));
    }

    #[test]
    fn unicode_literals_stay_whole() {
        assert_eq!(q("naïve café"), lit("naïve café"));
        assert_eq!(q("中文字"), lit("中文字"));
        assert_eq!(q("🦦 notes"), lit("🦦 notes"));
    }

    #[test]
    fn large_sets_and_long_literals_are_cut_not_dropped() {
        // 4 × 4 × 4 strings is too many to list: the parts stay required.
        let many = q("(aa|bb|cc|dd)(ee|ff|gg|hh)(ii|jj|kk|ll)");
        assert!(matches!(many, Query::And(_) | Query::Or(_)), "{many:?}");
        assert!(many.holds("ccffll") && !many.holds("ccff"));
        let long = "x".repeat(400);
        let cut = q(&long);
        assert_eq!(cut, lit(&"x".repeat(MAX_LITERAL)));
        assert!(cut.holds(&long));
        let json = q("(?i)ab|cd").to_json();
        assert_eq!(
            json,
            json!({ "or": [{ "lit": ["Aa", "Bb"] }, { "lit": ["Cc", "Dd"] }] })
        );
    }

    /// A small deterministic generator, so the property test needs no extra crate.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn below(&mut self, n: usize) -> usize {
            (self.next() % n as u64) as usize
        }
    }

    /// The query must hold on every line the regex matches, whatever the pattern's shape.
    #[test]
    fn never_rules_out_a_line_the_regex_matches() {
        let patterns = [
            "budget",
            "foo|bar|baz",
            "(foo|bar)baz",
            r"foo\d+bar",
            r"\bkit\b",
            "x-?ray",
            "ab{2,3}c",
            "x(ab){2,}y",
            "gr[ae]y",
            r"parse\w*Config",
            "(a|bc)(d|ef)(g|hi)",
            "(aa|bb|cc|dd)(ee|ff|gg|hh)(ii|jj|kk|ll)",
            "^## ",
            "s$",
            r"kelvin|σς",
            "naïve|café",
            "中文|字符",
            r"(?i)SKIt",
            r"(?i:straße)",
            r"[ſs]k",
            r"a.b.c",
            r"(x|y)?zz(x|y)?",
            r"(?:ab)*cd(?:ef)*",
            r"a\x00b|cde",
            r"🦦+",
            r"e\u{301}",
            r"(?-u:[ab])c",
        ];
        let alphabet: Vec<char> =
            "abcdefghiklrstxyzABKSTZ019 _-.#éèe\u{301}ſ\u{212A}σςΣ中文字符ß🦦\t"
                .chars()
                .collect();
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
        let mut matched = 0;
        for pattern in patterns {
            for ignore_case in [false, true] {
                let regex = RegexBuilder::new(pattern)
                    .case_insensitive(ignore_case)
                    .build()
                    .unwrap();
                let query = plan(pattern, ignore_case).unwrap();
                // Pieces of the pattern itself, so random lines match often.
                let pieces: Vec<String> = pattern
                    .split(|c: char| "()|?*+{}[]^$\\.:".contains(c))
                    .filter(|p| !p.is_empty())
                    .map(str::to_string)
                    .collect();
                for _ in 0..1500 {
                    let mut line = String::new();
                    for _ in 0..rng.below(8) {
                        if !pieces.is_empty() && rng.below(2) == 0 {
                            let piece = &pieces[rng.below(pieces.len())];
                            if ignore_case && rng.below(2) == 0 {
                                line.push_str(&piece.to_uppercase());
                            } else {
                                line.push_str(piece);
                            }
                        } else {
                            for _ in 0..rng.below(3) + 1 {
                                line.push(alphabet[rng.below(alphabet.len())]);
                            }
                        }
                    }
                    if regex.is_match(&line) {
                        matched += 1;
                        assert!(
                            query.holds(&line),
                            "{pattern} (ignoreCase {ignore_case}) matches {line:?} but {query:?} rules it out"
                        );
                    }
                }
            }
        }
        assert!(matched > 5_000, "only {matched} lines matched");
    }
}
