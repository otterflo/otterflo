//! Names in a workspace folder that differ from Otterflo's (`contracts/desktop.md`, "Workspace
//! folder"). Otterflo takes names a Windows disk can't hold (`a:b.md`, `notes.`, `CON.txt`), and
//! a disk that ignores case can't hold `Plan.md` and `plan.md` side by side.
//!
//! - [`NameRules`]: one name both ways, losslessly. `Windows` swaps what Windows refuses for a
//!   look-alike (`a:b.md` is `a꞉b.md` there); `Plain` (Linux and macOS) keeps names as they are.
//! - [`LocalNames`]: the rules plus the aliases a mirror gave things that clash only in letter
//!   case (`plan.md` is `plan (2).md` here), kept in `<root>/.otterflo-sync/local-names.json`.
//! - [`TopFolders`]: the top of the folder, where Otterflo keeps names for its own folders
//!   (`names.rs`, [`crate::names::KEPT_TOP_NAMES`]): the team `Favorites` is `Favorites (team)`
//!   here. That comes first, then the rules: `/Favorites/a:b.md` is `Favorites (team)/a꞉b.md` on
//!   Windows.
//!
//! The mapping, Windows side ([`to_local`] and [`to_storage`] undo each other for every name):
//!
//! 1. Characters. Each of `< > : " \ | ? *` and the control characters U+0001 to U+001F becomes a
//!    look-alike that is rare in real names ([`SUBSTITUTES`]; full-width `？` and `：`, common in
//!    CJK names, stay as they are). The last character only: `.` becomes `․` (U+2024) and a space
//!    a no-break space (U+00A0), since Windows drops trailing dots and spaces.
//! 2. Literal look-alikes. A name made on a Mac may already hold one. The word joiner U+2060
//!    ([`ESCAPE`], invisible) marks them: a run of `m` word joiners becomes `2m + 1` before a
//!    look-alike that is in the name in Otterflo, `2m` before one swapped in here, and stays `m`
//!    anywhere else. Odd means literal, even means swapped, so the two never mix up.
//! 3. Device names (`CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, `COM¹²³`, `LPT¹²³`,
//!    `CONIN$`, `CONOUT$`), in any case, before the first dot, with spaces after them. A device
//!    name's first letter becomes its full-width form: `CON` is `ＣON`, `con.txt` is `ｃon.txt`.
//!    A name that already starts that way gets one more `_` after the device name (`ＣON.txt` is
//!    `ＣON_.txt`), and a real `CON_.txt` stays as it is. Swapping a letter, rather than adding
//!    one, keeps every name within Windows' 255 UTF-16 units: a 255-byte `con.…` would not fit
//!    with an `_` added.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use crate::error::{Result, SyncError};
use crate::shared::SHARED_FOLDER_NAME;

/// Marks a look-alike that is in the name in Otterflo: U+2060, the word joiner. It is invisible
/// and almost never typed.
pub const ESCAPE: char = '\u{2060}';

/// What Windows refuses anywhere in a name, and the look-alike a workspace folder shows instead.
/// The control characters U+0001 to U+001F become U+2401 to U+241F (their "symbol for" pictures).
pub const SUBSTITUTES: [(char, char); 8] = [
    ('<', '\u{FE64}'),  // ﹤ small less-than sign
    ('>', '\u{FE65}'),  // ﹥ small greater-than sign
    (':', '\u{A789}'),  // ꞉ modifier letter colon
    ('"', '\u{02BA}'),  // ʺ modifier letter double prime
    ('\\', '\u{29F5}'), // ⧵ reverse solidus operator
    ('|', '\u{2223}'),  // ∣ divides
    ('?', '\u{FE56}'),  // ﹖ small question mark
    ('*', '\u{2217}'),  // ∗ asterisk operator
];

/// What Windows drops at the end of a name, and the look-alike a workspace folder ends with.
pub const LAST_SUBSTITUTES: [(char, char); 2] = [
    ('.', '\u{2024}'), // ․ one dot leader
    (' ', '\u{00A0}'), // no-break space
];

/// The names Windows keeps for devices, before the first dot.
const DEVICES: [&str; 32] = [
    "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$", "COM0", "COM1", "COM2", "COM3", "COM4",
    "COM5", "COM6", "COM7", "COM8", "COM9", "COM¹", "COM²", "COM³", "LPT0", "LPT1", "LPT2", "LPT3",
    "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9", "LPT¹", "LPT²", "LPT³",
];

/// How names in Otterflo become names on this computer's disk.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NameRules {
    /// As they are (Linux, macOS).
    Plain,
    /// What Windows can't hold swapped for look-alikes ([`to_local`], [`to_storage`]).
    Windows,
}

impl NameRules {
    /// `Windows` on Windows, `Plain` everywhere else.
    pub fn for_this_os() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else {
            Self::Plain
        }
    }

    /// The name on disk of a name in Otterflo.
    pub fn local_name(self, storage_name: &str) -> String {
        match self {
            Self::Plain => storage_name.to_string(),
            Self::Windows => to_local(storage_name),
        }
    }

    /// The name in Otterflo of a name on disk.
    pub fn storage_name(self, local_name: &str) -> String {
        match self {
            Self::Plain => local_name.to_string(),
            Self::Windows => to_storage(local_name),
        }
    }

    /// A storage path (`/Marketing/a:b.md`) as a path relative to the folder, `/` separated
    /// (`Marketing/a꞉b.md`), name by name.
    pub fn local_relative(self, storage_path: &str) -> String {
        parts(storage_path)
            .map(|part| self.local_name(part))
            .collect::<Vec<_>>()
            .join("/")
    }

    /// A storage path as a path relative to a drive or workspace folder, `/` separated: its team
    /// folder by the name it has there ([`crate::names::local_top_path`]: `Favorites (team)` for
    /// the team `Favorites`), then name by name by these rules ([`Self::local_relative`]).
    pub fn local_top_relative(self, storage_path: &str) -> String {
        self.local_relative(&crate::names::local_top_path(storage_path))
    }

    /// [`Self::local_top_relative`] read back, given name by name. `None` for no names, an empty,
    /// `.` or `..` one, or a path in Otterflo's own folders at the top (`Favorites/…`).
    pub fn storage_top_relative(self, local_components: &[&str]) -> Option<String> {
        crate::names::storage_top_path(&self.storage_relative(local_components)?)
    }

    /// The storage path (`/Marketing/a:b.md`) of a path relative to the folder, given name by
    /// name (`["Marketing", "a꞉b.md"]`). `None` for no names, or an empty, `.` or `..` one.
    pub fn storage_relative(self, local_components: &[&str]) -> Option<String> {
        if local_components.is_empty()
            || local_components
                .iter()
                .any(|part| part.is_empty() || *part == "." || *part == "..")
        {
            return None;
        }
        let mut path = String::new();
        for part in local_components {
            path.push('/');
            path.push_str(&self.storage_name(part));
        }
        Some(path)
    }
}

/// The non-empty names in a `/` separated path.
fn parts(path: &str) -> impl Iterator<Item = &str> {
    path.split('/').filter(|part| !part.is_empty())
}

/// The look-alike for `c` at this place in a name, if Windows refuses `c` there.
fn substitute(c: char, last: bool) -> Option<char> {
    if ('\u{1}'..='\u{1f}').contains(&c) {
        return char::from_u32(c as u32 + 0x2400);
    }
    let found = |table: &[(char, char)]| table.iter().find(|(from, _)| *from == c).map(|p| p.1);
    found(&SUBSTITUTES).or_else(|| last.then(|| found(&LAST_SUBSTITUTES)).flatten())
}

/// What the look-alike `c` stands for at this place in a name, if it is one there.
fn original(c: char, last: bool) -> Option<char> {
    if ('\u{2401}'..='\u{241f}').contains(&c) {
        return char::from_u32(c as u32 - 0x2400);
    }
    let found = |table: &[(char, char)]| table.iter().find(|(_, to)| *to == c).map(|p| p.0);
    found(&SUBSTITUTES).or_else(|| last.then(|| found(&LAST_SUBSTITUTES)).flatten())
}

fn push_escapes(out: &mut String, count: usize) {
    out.extend(std::iter::repeat_n(ESCAPE, count));
}

/// The name a Windows disk holds for `storage_name` (see the module's notes). Always a name
/// Windows takes ([`is_windows_name`]), and never longer in UTF-16 units than `storage_name` is
/// in bytes, so a name storage takes fits Windows' 255 units.
pub fn to_local(storage_name: &str) -> String {
    let chars: Vec<char> = storage_name.chars().collect();
    let mut out = String::with_capacity(storage_name.len() + 4);
    let mut run = 0;
    for (at, &c) in chars.iter().enumerate() {
        if c == ESCAPE {
            run += 1;
            continue;
        }
        let last = at + 1 == chars.len();
        if original(c, last).is_some() {
            push_escapes(&mut out, 2 * run + 1);
            out.push(c);
        } else if let Some(sub) = substitute(c, last) {
            push_escapes(&mut out, 2 * run);
            out.push(sub);
        } else {
            push_escapes(&mut out, run);
            out.push(c);
        }
        run = 0;
    }
    push_escapes(&mut out, run);
    device_to_local(&out)
}

/// The name in Otterflo of `local_name`, [`to_local`] read back.
pub fn to_storage(local_name: &str) -> String {
    let name = device_to_storage(local_name);
    let chars: Vec<char> = name.chars().collect();
    let mut out = String::with_capacity(name.len());
    let mut run = 0;
    for (at, &c) in chars.iter().enumerate() {
        if c == ESCAPE {
            run += 1;
            continue;
        }
        let last = at + 1 == chars.len();
        match original(c, last) {
            Some(was) if run % 2 == 0 => {
                push_escapes(&mut out, run / 2);
                out.push(was);
            }
            Some(_) => {
                push_escapes(&mut out, (run - 1) / 2);
                out.push(c);
            }
            None => {
                push_escapes(&mut out, run);
                out.push(c);
            }
        }
        run = 0;
    }
    push_escapes(&mut out, run);
    out
}

/// Whether Windows takes `name`: not empty, `.` or `..`; none of `< > : " / \ | ? *` or the
/// control characters; not ending in a dot or a space; not a device name ([`DEVICES`]).
pub fn is_windows_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name
            .chars()
            .any(|c| c < ' ' || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
        && !name.ends_with(['.', ' '])
        && !matches!(device_stem(name), Some(stem) if !stem.full_width && stem.underscores == 0)
}

/// A name whose part before the first dot is a device name, then `_`s, then spaces.
struct DeviceStem {
    /// The first letter is the full-width form (`ＣON`).
    full_width: bool,
    /// Where the `_`s start, in bytes.
    underscores_at: usize,
    underscores: usize,
}

fn full_width(letter: char) -> char {
    char::from_u32(letter as u32 - 'A' as u32 + 0xFF21).unwrap_or(letter)
}

fn from_full_width(c: char) -> Option<char> {
    match c {
        '\u{FF21}'..='\u{FF3A}' | '\u{FF41}'..='\u{FF5A}' => {
            char::from_u32(c as u32 - 0xFF21 + 'A' as u32)
        }
        _ => None,
    }
}

fn device_stem(name: &str) -> Option<DeviceStem> {
    let stem = &name[..name.find('.').unwrap_or(name.len())];
    let first = stem.chars().next()?;
    let (letter, full) = match from_full_width(first) {
        Some(letter) => (letter, true),
        None if first.is_ascii_alphabetic() => (first, false),
        None => return None,
    };
    let rest = &stem[first.len_utf8()..];
    DEVICES.iter().find_map(|device| {
        let mut device_chars = device.chars();
        if !device_chars.next()?.eq_ignore_ascii_case(&letter) {
            return None;
        }
        let tail = device_chars.as_str();
        let after = rest.get(..tail.len())?;
        if !after.eq_ignore_ascii_case(tail) {
            return None;
        }
        let more = &rest[tail.len()..];
        let underscores = more.len() - more.trim_start_matches('_').len();
        more[underscores..]
            .chars()
            .all(|c| c == ' ')
            .then_some(DeviceStem {
                full_width: full,
                underscores_at: first.len_utf8() + tail.len(),
                underscores,
            })
    })
}

/// Step 3 of [`to_local`]: `CON` → `ＣON`, `ＣON` → `ＣON_`, `CON_` as it is.
fn device_to_local(name: &str) -> String {
    match device_stem(name) {
        Some(stem) if stem.full_width => {
            let mut out = name.to_string();
            out.insert(stem.underscores_at, '_');
            out
        }
        Some(stem) if stem.underscores == 0 => {
            let first = name.chars().next().unwrap_or_default();
            format!("{}{}", full_width(first), &name[first.len_utf8()..])
        }
        _ => name.to_string(),
    }
}

/// [`device_to_local`] read back: `ＣON` → `CON`, `ＣON_` → `ＣON`.
fn device_to_storage(name: &str) -> String {
    match device_stem(name) {
        Some(stem) if stem.full_width && stem.underscores > 0 => {
            let mut out = name.to_string();
            out.remove(stem.underscores_at);
            out
        }
        Some(stem) if stem.full_width => {
            let first = name.chars().next().unwrap_or_default();
            let letter = from_full_width(first).unwrap_or(first);
            format!("{letter}{}", &name[first.len_utf8()..])
        }
        _ => name.to_string(),
    }
}

/// `name` with ` (<n>)` before its extension: `plan (2).md`, `Makefile (2)`, `.env (2)`, for a
/// second thing in a folder that differs from one there only in letter case. A long name loses
/// the end of its stem to fit the disk: 255 UTF-16 units on Windows, 255 bytes elsewhere.
pub fn numbered_name(name: &str, n: u32, rules: NameRules) -> String {
    let (stem, ext) = match name.rfind('.') {
        Some(dot) if dot > 0 && dot + 1 < name.len() => name.split_at(dot),
        _ => (name, ""),
    };
    let fits = |name: &str| match rules {
        NameRules::Windows => name.encode_utf16().count() <= 255,
        NameRules::Plain => name.len() <= crate::names::MAX_NAME_BYTES,
    };
    let mut stem = stem.to_string();
    loop {
        let numbered = format!("{stem} ({n}){ext}");
        if fits(&numbered) || stem.pop().is_none() {
            return numbered;
        }
    }
}

/// The local-names file in a mirror's own folder.
pub const LOCAL_NAMES_FILE: &str = "local-names.json";

#[derive(Serialize, Deserialize)]
struct LocalNamesFile {
    version: u32,
    /// Storage path → path relative to the folder.
    aliases: BTreeMap<String, String>,
}

/// The top of a drive or workspace folder. Otterflo keeps some names there for its own folders
/// ([`crate::names::KEPT_TOP_NAMES`]): a team folder named like one is `<name> (team)` here
/// ([`crate::names::local_top_name`]), and the name itself is Otterflo's own folder, never
/// synced; except Shared with you, which syncs what others share with this person.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TopFolders {
    /// Something is shared with this person, so `Shared with you` here is Otterflo's Shared with
    /// you (`/Shared with you/…`), which syncs.
    pub shared_view: bool,
    /// A team folder is named `Shared with you`, from before the name was kept, so `/Shared with
    /// you/…` is that team's, `Shared with you (team)` here. Without one, `/Shared with you/…` is
    /// always Otterflo's Shared with you, also once nothing is shared any more, so what was in it
    /// can go.
    pub team_named_shared: bool,
}

impl TopFolders {
    /// The name a folder at the top has here, before the rules: `Favorites (team)` for the team
    /// `Favorites`.
    pub fn local_name(self, storage_name: &str) -> String {
        if !self.team_named_shared && storage_name.eq_ignore_ascii_case(SHARED_FOLDER_NAME) {
            return storage_name.to_string();
        }
        crate::names::local_top_name(storage_name)
    }

    /// The storage name of a name at the top here (after the rules), [`Self::local_name`] read
    /// back. `None` for Otterflo's own folders (`Favorites`), which never sync.
    pub fn storage_name(self, name: &str) -> Option<String> {
        if self.shared_view && name.eq_ignore_ascii_case(SHARED_FOLDER_NAME) {
            return Some(name.to_string());
        }
        crate::names::storage_top_name(name)
    }
}

/// A mirror's names: its [`NameRules`], the top of the folder ([`TopFolders`]) and the aliases it
/// gave things that clash only in case.
#[derive(Debug, Clone)]
pub struct LocalNames {
    rules: NameRules,
    ignores_case: bool,
    top: TopFolders,
    /// Storage path (`/Marketing/plan.md`) → path relative to the folder (`Marketing/plan (2).md`).
    aliases: BTreeMap<String, String>,
    /// [`LocalNames::fold`] of each alias's local path → its storage path.
    reverse: HashMap<String, String>,
}

impl LocalNames {
    pub fn new(rules: NameRules, ignores_case: bool) -> Self {
        Self {
            rules,
            ignores_case,
            top: TopFolders::default(),
            aliases: BTreeMap::new(),
            reverse: HashMap::new(),
        }
    }

    /// The rules and the aliases kept in `file`. A missing file is no aliases; one that can't be
    /// read is an error, since reading aliased files by their plain names could mix them up.
    pub fn load(file: &Path, rules: NameRules, ignores_case: bool) -> Result<Self> {
        let mut names = Self::new(rules, ignores_case);
        let text = match std::fs::read_to_string(file) {
            Ok(text) => text,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(names),
            Err(err) => return Err(err.into()),
        };
        let kept: LocalNamesFile = serde_json::from_str(&text)
            .map_err(|err| SyncError::local(format!("{} can't be read: {err}", file.display())))?;
        if kept.version != 1 {
            return Err(SyncError::local(format!(
                "{} is version {}, newer than this app",
                file.display(),
                kept.version
            )));
        }
        for (storage, local) in kept.aliases {
            names.set_alias(&storage, &local);
        }
        Ok(names)
    }

    /// Writes the aliases to `file` (through a temporary file, so a crash never leaves half).
    pub fn save(&self, file: &Path) -> Result<()> {
        let text = serde_json::to_string_pretty(&LocalNamesFile {
            version: 1,
            aliases: self.aliases.clone(),
        })
        .map_err(|err| SyncError::local(err.to_string()))?;
        let temp = file.with_extension("json.tmp");
        std::fs::write(&temp, text)?;
        std::fs::rename(&temp, file)?;
        Ok(())
    }

    pub fn rules(&self) -> NameRules {
        self.rules
    }

    pub fn set_rules(&mut self, rules: NameRules) {
        self.rules = rules;
    }

    pub fn top(&self) -> TopFolders {
        self.top
    }

    pub fn set_top(&mut self, top: TopFolders) {
        self.top = top;
    }

    /// Whether the disk ignores letter case, so aliases are needed.
    pub fn ignores_case(&self) -> bool {
        self.ignores_case
    }

    /// How the disk compares names: without regard to case (and Unicode normalization, as APFS
    /// does) when it ignores case, exactly otherwise.
    pub fn fold(&self, path: &str) -> String {
        if self.ignores_case {
            path.to_lowercase().nfc().collect()
        } else {
            path.to_string()
        }
    }

    pub fn aliases(&self) -> &BTreeMap<String, String> {
        &self.aliases
    }

    /// The alias of exactly this storage path.
    pub fn alias_of(&self, storage_path: &str) -> Option<&str> {
        self.aliases.get(storage_path).map(String::as_str)
    }

    /// The storage path whose alias is this local path, compared as the disk compares names.
    pub fn aliased_to(&self, local_relative: &str) -> Option<&str> {
        self.reverse
            .get(&self.fold(local_relative))
            .map(String::as_str)
    }

    pub fn set_alias(&mut self, storage_path: &str, local_relative: &str) {
        self.remove_alias(storage_path);
        let local = local_relative.trim_matches('/').to_string();
        self.reverse
            .insert(self.fold(&local), storage_path.to_string());
        self.aliases.insert(storage_path.to_string(), local);
    }

    pub fn remove_alias(&mut self, storage_path: &str) -> bool {
        match self.aliases.remove(storage_path) {
            Some(local) => {
                self.reverse.remove(&self.fold(&local));
                true
            }
            None => false,
        }
    }

    /// Keeps the aliases whose storage path `keep` says; whether any went.
    pub fn retain(&mut self, keep: impl Fn(&str) -> bool) -> bool {
        let gone: Vec<String> = self
            .aliases
            .keys()
            .filter(|path| !keep(path))
            .cloned()
            .collect();
        for path in &gone {
            self.remove_alias(path);
        }
        !gone.is_empty()
    }

    /// After a folder moved from storage path `from` to `to` here: the aliases of what is in it
    /// move with it, and `from`'s own goes. Whether anything changed.
    pub fn rebase(&mut self, from: &str, to: &str) -> bool {
        let prefix = format!("{from}/");
        let inside: Vec<(String, String)> = self
            .aliases
            .iter()
            .filter(|(path, _)| path.starts_with(&prefix))
            .map(|(path, local)| (path.clone(), local.clone()))
            .collect();
        let old_local = self.local_relative(from);
        let mut changed = self.remove_alias(from);
        if inside.is_empty() {
            return changed;
        }
        let new_local = self.local_relative(to);
        for (path, local) in inside {
            self.remove_alias(&path);
            let rest = local
                .strip_prefix(&format!("{old_local}/"))
                .map(str::to_string)
                .unwrap_or_else(|| self.rules.local_relative(&path[from.len()..]));
            self.set_alias(
                &format!("{to}{}", &path[from.len()..]),
                &format!("{new_local}/{rest}"),
            );
            changed = true;
        }
        changed
    }

    /// Where a storage path is, relative to the folder: the alias of it or of the nearest folder
    /// above it that has one, then the rules for the rest, its team folder by its name here
    /// ([`TopFolders::local_name`]).
    pub fn local_relative(&self, storage_path: &str) -> String {
        let names: Vec<&str> = parts(storage_path).collect();
        if !self.aliases.is_empty() {
            for end in (1..=names.len()).rev() {
                let key = format!("/{}", names[..end].join("/"));
                if let Some(local) = self.aliases.get(&key) {
                    let mut out = local.clone();
                    for name in &names[end..] {
                        out.push('/');
                        out.push_str(&self.rules.local_name(name));
                    }
                    return out;
                }
            }
        }
        names
            .iter()
            .enumerate()
            .map(|(at, name)| match at {
                0 => self.rules.local_name(&self.top.local_name(name)),
                _ => self.rules.local_name(name),
            })
            .collect::<Vec<_>>()
            .join("/")
    }

    /// The storage path of a path relative to the folder, given name by name: [`Self::local_relative`]
    /// read back. `None` for no names, an empty, `.` or `..` one, or a path in Otterflo's own
    /// folders at the top (`Favorites/…`).
    pub fn storage_path(&self, local_components: &[&str]) -> Option<String> {
        if !self.aliases.is_empty() {
            for end in (1..=local_components.len()).rev() {
                if let Some(storage) = self.aliased_to(&local_components[..end].join("/")) {
                    let rest = &local_components[end..];
                    if rest.is_empty() {
                        return Some(storage.to_string());
                    }
                    return Some(format!("{storage}{}", self.rules.storage_relative(rest)?));
                }
            }
        }
        let path = self.rules.storage_relative(local_components)?;
        let rest = path.trim_start_matches('/');
        let (top, below) = rest.split_once('/').unwrap_or((rest, ""));
        let top = self.top.storage_name(top)?;
        Some(match below {
            "" => format!("/{top}"),
            below => format!("/{top}/{below}"),
        })
    }

    /// The storage path of `name` found in the folder at `local_relative`'s parent, whose storage
    /// path is `storage_parent` (`""` at the top): for walking a folder top down. `None` for
    /// Otterflo's own folders at the top (`Favorites`), which never sync.
    pub fn storage_child(
        &self,
        storage_parent: &str,
        local_relative: &str,
        name: &str,
    ) -> Option<String> {
        if !self.aliases.is_empty()
            && let Some(storage) = self.aliased_to(local_relative)
        {
            return Some(storage.to_string());
        }
        let name = self.rules.storage_name(name);
        if storage_parent.is_empty() {
            return self.top.storage_name(&name).map(|top| format!("/{top}"));
        }
        Some(format!("{storage_parent}/{name}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::names::{MAX_NAME_BYTES, is_valid_name};

    const E: &str = "\u{2060}";

    fn both_ways(storage: &str, local: &str) {
        assert_eq!(to_local(storage), local, "to_local({storage:?})");
        assert_eq!(to_storage(local), storage, "to_storage({local:?})");
        assert!(is_windows_name(local), "{local:?} should be a Windows name");
    }

    fn utf16_len(name: &str) -> usize {
        name.encode_utf16().count()
    }

    #[test]
    fn each_forbidden_character_has_a_look_alike() {
        for (from, to) in SUBSTITUTES {
            both_ways(&format!("a{from}b"), &format!("a{to}b"));
            both_ways(&format!("{from}"), &format!("{to}"));
            both_ways(&format!("{from}{from}.md"), &format!("{to}{to}.md"));
        }
        both_ways("a:b.md", "a\u{A789}b.md");
        both_ways("What? Why*.md", "What\u{FE56} Why\u{2217}.md");
        // Full-width forms, common in CJK names, are names Windows takes: they stay.
        both_ways("会議？：メモ.md", "会議？：メモ.md");
    }

    #[test]
    fn each_control_character_has_its_picture() {
        for code in 1..=0x1f_u32 {
            let c = char::from_u32(code).unwrap();
            let picture = char::from_u32(code + 0x2400).unwrap();
            both_ways(&format!("a{c}b"), &format!("a{picture}b"));
            both_ways(&format!("{c}"), &format!("{picture}"));
        }
        both_ways("line\nbreak\t.md", "line\u{240A}break\u{2409}.md");
    }

    #[test]
    fn a_trailing_dot_or_space_keeps_its_place() {
        both_ways("notes.", "notes\u{2024}");
        both_ways("notes ", "notes\u{A0}");
        both_ways("notes..", "notes.\u{2024}");
        both_ways("notes. ", "notes.\u{A0}");
        both_ways(" ", "\u{A0}");
        both_ways("...", "..\u{2024}");
        // Only the last one: dots and spaces elsewhere are names Windows takes.
        both_ways(".env", ".env");
        both_ways("a. b", "a. b");
        both_ways(" lead", " lead");
    }

    #[test]
    fn look_alikes_already_in_a_name_are_marked() {
        for (_, to) in SUBSTITUTES {
            both_ways(&format!("a{to}b"), &format!("a{E}{to}b"));
        }
        both_ways("a\u{2401}", &format!("a{E}\u{2401}"));
        both_ways("time 10\u{A789}30", &format!("time 10{E}\u{A789}30"));
        // The trailing ones only at the end; elsewhere they are plain characters.
        both_ways("a\u{2024}", &format!("a{E}\u{2024}"));
        both_ways("a\u{A0}", &format!("a{E}\u{A0}"));
        both_ways("a\u{2024}b", "a\u{2024}b");
        both_ways("a\u{A0}b", "a\u{A0}b");
        // A real one and a swapped one side by side.
        both_ways("\u{A789}:", &format!("{E}\u{A789}\u{A789}"));
    }

    #[test]
    fn runs_of_the_escape_double() {
        // Not before a look-alike: as they are.
        both_ways(E, E);
        both_ways(&format!("a{E}{E}b"), &format!("a{E}{E}b"));
        both_ways(&format!("a{E}"), &format!("a{E}"));
        // Before a swapped character: twice as many.
        both_ways(&format!("{E}:"), &format!("{E}{E}\u{A789}"));
        both_ways(&format!("{E}{E}?"), &format!("{E}{E}{E}{E}\u{FE56}"));
        both_ways(&format!("a{E}."), &format!("a{E}{E}\u{2024}"));
        // Before a real look-alike: twice as many and one.
        both_ways(&format!("{E}\u{A789}"), &format!("{E}{E}{E}\u{A789}"));
        both_ways(
            &format!("{E}{E}\u{2024}"),
            &format!("{E}{E}{E}{E}{E}\u{2024}"),
        );
        // Before a look-alike that isn't one there (a one dot leader inside the name).
        both_ways(&format!("{E}\u{2024}x"), &format!("{E}\u{2024}x"));
    }

    #[test]
    fn device_names_get_a_full_width_first_letter() {
        for device in DEVICES {
            let first = device.chars().next().unwrap();
            let rest = &device[first.len_utf8()..];
            let wide = full_width(first);
            let lower_rest = rest.to_ascii_lowercase();
            let wide_lower = full_width(first.to_ascii_lowercase());
            for (storage, local) in [
                (device.to_string(), format!("{wide}{rest}")),
                (
                    format!("{}{lower_rest}.txt", first.to_ascii_lowercase()),
                    format!("{wide_lower}{lower_rest}.txt"),
                ),
                (format!("{device}.tar.gz"), format!("{wide}{rest}.tar.gz")),
                (format!("{device} .txt"), format!("{wide}{rest} .txt")),
                (format!("{device}  .md"), format!("{wide}{rest}  .md")),
                // With `_`s after it: a name Windows takes, as it is.
                (format!("{device}_"), format!("{device}_")),
                (format!("{device}_.txt"), format!("{device}_.txt")),
                (format!("{device}__ .txt"), format!("{device}__ .txt")),
                // Already full width: one more `_`.
                (format!("{wide}{rest}"), format!("{wide}{rest}_")),
                (format!("{wide}{rest}.txt"), format!("{wide}{rest}_.txt")),
                (format!("{wide}{rest}_.txt"), format!("{wide}{rest}__.txt")),
                // Not device names.
                (format!("{device}x.txt"), format!("{device}x.txt")),
                (format!("x{device}"), format!("x{device}")),
                (format!("{device}_x"), format!("{device}_x")),
            ] {
                both_ways(&storage, &local);
            }
            assert!(!is_windows_name(device));
            assert!(!is_windows_name(&format!("{device}.txt")));
            assert!(!is_windows_name(&format!("{} .md", device.to_lowercase())));
        }
        both_ways("Con", "\u{FF23}on");
        both_ways("cOm1.log", "\u{FF43}Om1.log");
        both_ways("COM10", "COM10");
        both_ways("CONSOLE.txt", "CONSOLE.txt");
        both_ways("NULL", "NULL");
        both_ways("CON.", "CON\u{2024}");
        both_ways("CON ", "CON\u{A0}");
        both_ways("CON:.txt", "CON\u{A789}.txt");
    }

    #[test]
    fn names_at_the_limit_fit_windows() {
        let cases = [
            format!("con.{}", "a".repeat(251)),
            format!("CON_{}", "_".repeat(251)),
            format!("\u{FF23}ON{}", "_".repeat(250)),
            "?".repeat(255),
            ":".repeat(254) + ".",
            format!("{}\u{02BA}", E.repeat(84)),
            format!("{}:", E.repeat(84)),
            format!("{}\u{A0}", E.repeat(84)),
            "\u{A789}".repeat(85),
            "😀".repeat(63),
            ".".repeat(255),
        ];
        for storage in cases {
            assert!(is_valid_name(&storage), "{storage:?}");
            assert!(storage.len() <= MAX_NAME_BYTES);
            let local = to_local(&storage);
            assert!(
                utf16_len(&local) <= 255,
                "{storage:?}: {}",
                utf16_len(&local)
            );
            assert!(is_windows_name(&local), "{local:?}");
            assert_eq!(to_storage(&local), storage);
        }
    }

    #[test]
    fn names_only_of_forbidden_characters() {
        both_ways(
            "<>:\"\\|?*",
            "\u{FE64}\u{FE65}\u{A789}\u{02BA}\u{29F5}\u{2223}\u{FE56}\u{2217}",
        );
        both_ways("\u{1}\u{1f}", "\u{2401}\u{241F}");
        both_ways("?.", "\u{FE56}\u{2024}");
    }

    #[test]
    fn plain_rules_keep_names() {
        let rules = NameRules::Plain;
        assert_eq!(rules.local_name("a:b."), "a:b.");
        assert_eq!(rules.storage_name("a꞉b"), "a꞉b");
        assert_eq!(rules.local_relative("/Marketing/a:b"), "Marketing/a:b");
        if cfg!(windows) {
            assert_eq!(NameRules::for_this_os(), NameRules::Windows);
        } else {
            assert_eq!(NameRules::for_this_os(), NameRules::Plain);
        }
    }

    #[test]
    fn paths_map_name_by_name() {
        let rules = NameRules::Windows;
        assert_eq!(
            rules.local_relative("/Marketing/Q3: plan/CON.md"),
            "Marketing/Q3\u{A789} plan/\u{FF23}ON.md"
        );
        assert_eq!(
            rules.storage_relative(&["Marketing", "Q3\u{A789} plan", "\u{FF23}ON.md"]),
            Some("/Marketing/Q3: plan/CON.md".to_string())
        );
        assert_eq!(rules.local_relative("/"), "");
        assert_eq!(rules.storage_relative(&[]), None);
        assert_eq!(rules.storage_relative(&["a", ".."]), None);
        assert_eq!(rules.storage_relative(&["a", ""]), None);
    }

    #[test]
    fn team_folders_named_like_otterflos_own_take_their_suffix_before_the_rules() {
        let mut names = LocalNames::new(NameRules::Windows, true);
        // The team `Favorites` is `Favorites (team)`; names in it follow Windows' rules.
        assert_eq!(
            names.local_relative("/Favorites/a:b.md"),
            "Favorites (team)/a\u{A789}b.md"
        );
        assert_eq!(
            names.storage_path(&["Favorites (team)", "a\u{A789}b.md"]),
            Some("/Favorites/a:b.md".to_string())
        );
        assert_eq!(
            names.storage_child("", "Favorites (team)", "Favorites (team)"),
            Some("/Favorites".to_string())
        );
        // The rules come after: a team `Favorites.` is not Otterflo's `Favorites` on Windows,
        // which would drop the dot.
        assert_eq!(names.local_relative("/Favorites."), "Favorites\u{2024}");
        assert_eq!(
            names.storage_path(&["Favorites\u{2024}"]),
            Some("/Favorites.".to_string())
        );
        assert_eq!(
            names.local_relative("/Favorites (team)"),
            "Favorites (team) (team)"
        );
        // Otterflo's own folders at the top never sync.
        assert_eq!(names.storage_path(&["Favorites", "link.md"]), None);
        assert_eq!(names.storage_child("", "Favorites", "Favorites"), None);
        assert_eq!(names.storage_child("", "Skills", "Skills"), None);
        // Below the top, those names are any names.
        assert_eq!(
            names.local_relative("/Marketing/Favorites"),
            "Marketing/Favorites"
        );
        assert_eq!(
            names.storage_child("/Marketing", "Marketing/Favorites", "Favorites"),
            Some("/Marketing/Favorites".to_string())
        );

        // Shared with you keeps its name here, and syncs while something is shared.
        assert_eq!(
            names.local_relative("/Shared with you/Plan.md"),
            "Shared with you/Plan.md"
        );
        assert_eq!(names.storage_path(&["Shared with you", "Plan.md"]), None);
        names.set_top(TopFolders {
            shared_view: true,
            team_named_shared: false,
        });
        assert_eq!(
            names.storage_path(&["Shared with you", "Plan.md"]),
            Some("/Shared with you/Plan.md".to_string())
        );
        assert_eq!(
            names.storage_child("", "Shared with you", "Shared with you"),
            Some("/Shared with you".to_string())
        );
        // A team folder of that name from before keeps the path, suffixed here.
        names.set_top(TopFolders {
            shared_view: false,
            team_named_shared: true,
        });
        assert_eq!(
            names.local_relative("/Shared with you/Plan.md"),
            "Shared with you (team)/Plan.md"
        );
        assert_eq!(
            names.storage_path(&["Shared with you (team)", "Plan.md"]),
            Some("/Shared with you/Plan.md".to_string())
        );

        // Without a mirror: always the suffix, then the rules.
        let rules = NameRules::Windows;
        assert_eq!(
            rules.local_top_relative("/Favorites/CON.md"),
            "Favorites (team)/\u{FF23}ON.md"
        );
        assert_eq!(
            rules.storage_top_relative(&["Favorites (team)", "\u{FF23}ON.md"]),
            Some("/Favorites/CON.md".to_string())
        );
        assert_eq!(rules.storage_top_relative(&["Favorites", "x.md"]), None);
        assert_eq!(rules.local_top_relative("/"), "");
    }

    #[test]
    fn numbered_names_keep_the_extension() {
        let plain = NameRules::Plain;
        assert_eq!(numbered_name("plan.md", 2, plain), "plan (2).md");
        assert_eq!(
            numbered_name("archive.tar.gz", 3, plain),
            "archive.tar (3).gz"
        );
        assert_eq!(numbered_name("Makefile", 2, plain), "Makefile (2)");
        assert_eq!(numbered_name(".env", 2, plain), ".env (2)");
        let windows = NameRules::Windows;
        assert_eq!(
            numbered_name("notes\u{2024}", 2, windows),
            "notes\u{2024} (2)"
        );
        for name in ["plan.md", "\u{FF23}ON.txt", "a\u{A0}", ".env"] {
            assert!(is_windows_name(&numbered_name(name, 2, windows)));
        }
        // Long names fit: 255 bytes, or 255 UTF-16 units on Windows.
        let long = format!("{}.md", "é".repeat(126));
        let numbered = numbered_name(&long, 12, plain);
        assert!(
            numbered.len() <= 255 && numbered.ends_with("é (12).md"),
            "{numbered}"
        );
        let wide = format!("{}.md", "会".repeat(252));
        let numbered = numbered_name(&wide, 2, windows);
        assert_eq!(numbered.encode_utf16().count(), 255);
        assert!(numbered.ends_with("会 (2).md"));
    }

    #[test]
    fn aliases_cover_what_is_inside() {
        let mut names = LocalNames::new(NameRules::Windows, true);
        names.set_alias("/Team/docs", "Team/docs (2)");
        names.set_alias("/Team/plan.md", "Team/plan (2).md");
        assert_eq!(names.local_relative("/Team/docs"), "Team/docs (2)");
        assert_eq!(
            names.local_relative("/Team/docs/a:b.md"),
            "Team/docs (2)/a\u{A789}b.md"
        );
        assert_eq!(names.local_relative("/Team/Docs/a.md"), "Team/Docs/a.md");
        assert_eq!(
            names.storage_path(&["Team", "docs (2)", "a\u{A789}b.md"]),
            Some("/Team/docs/a:b.md".to_string())
        );
        // As the disk compares names: it ignores case here.
        assert_eq!(
            names.storage_path(&["Team", "PLAN (2).md"]),
            Some("/Team/plan.md".to_string())
        );
        assert_eq!(
            names
                .storage_child("/Team", "Team/plan (2).md", "plan (2).md")
                .as_deref(),
            Some("/Team/plan.md")
        );
        assert_eq!(
            names
                .storage_child("/Team", "Team/a\u{A789}", "a\u{A789}")
                .as_deref(),
            Some("/Team/a:")
        );
        assert_eq!(names.aliased_to("team/docs (2)"), Some("/Team/docs"));

        // A folder that moved takes its contents' aliases along.
        names.set_alias("/Team/docs/x.md", "Team/docs (2)/x (2).md");
        assert!(names.rebase("/Team/docs", "/Sales/docs"));
        assert_eq!(names.alias_of("/Team/docs"), None);
        assert_eq!(
            names.alias_of("/Sales/docs/x.md"),
            Some("Sales/docs/x (2).md")
        );
        assert_eq!(
            names.local_relative("/Sales/docs/x.md"),
            "Sales/docs/x (2).md"
        );

        assert!(names.retain(|path| path != "/Team/plan.md"));
        assert_eq!(names.local_relative("/Team/plan.md"), "Team/plan.md");
        assert!(!names.retain(|_| true));
    }

    #[test]
    fn aliases_are_kept_in_a_file() {
        let dir = crate::test_dir().join(format!("local-names-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join(LOCAL_NAMES_FILE);
        let none = LocalNames::load(&file, NameRules::Plain, true).unwrap();
        assert!(none.aliases().is_empty());
        let mut names = LocalNames::new(NameRules::Plain, true);
        names.set_alias("/Team/plan.md", "Team/plan (2).md");
        names.save(&file).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        let json: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "version": 1, "aliases": { "/Team/plan.md": "Team/plan (2).md" } })
        );
        let back = LocalNames::load(&file, NameRules::Plain, true).unwrap();
        assert_eq!(back.local_relative("/Team/plan.md"), "Team/plan (2).md");
        // A file that can't be read stops the mirror rather than mixing files up.
        std::fs::write(&file, "{").unwrap();
        assert!(LocalNames::load(&file, NameRules::Plain, true).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// xorshift64*: the same names on every run, so a failure can be repeated.
    struct Gen(u64);

    impl Gen {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 >> 12;
            self.0 ^= self.0 << 25;
            self.0 ^= self.0 >> 27;
            self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
        }

        fn below(&mut self, n: usize) -> usize {
            (self.next() % n as u64) as usize
        }

        fn pick<T: Copy>(&mut self, from: &[T]) -> T {
            from[self.below(from.len())]
        }
    }

    /// Heavy in what is tricky: forbidden characters, look-alikes, the escape, `_`, `.`,
    /// spaces, device names' letters, CJK and emoji.
    const ALPHABET: &[char] = &[
        '<', '>', ':', '"', '\\', '|', '?', '*', '\u{1}', '\u{9}', '\u{1f}', '\u{FE64}',
        '\u{FE65}', '\u{A789}', '\u{02BA}', '\u{29F5}', '\u{2223}', '\u{FE56}', '\u{2217}',
        '\u{2401}', '\u{241F}', '\u{2024}', '\u{A0}', ESCAPE, ESCAPE, ESCAPE, '_', '_', '.', '.',
        ' ', ' ', 'C', 'O', 'N', 'c', 'o', 'n', 'P', 'R', 'A', 'U', 'X', 'L', 'T', 'M', '1', '9',
        '\u{B9}', '\u{B3}', '$', 'I', '\u{FF23}', '\u{FF43}', '\u{FF2E}', '\u{FF2C}', 'a', 'z',
        '会', '議', '？', '：', '😀', '(', ')',
    ];

    /// A name storage takes, often shaped like a device name.
    fn storage_name(g: &mut Gen) -> String {
        loop {
            let mut name = String::new();
            if g.below(3) == 0 {
                let device = g.pick(&DEVICES);
                let first = device.chars().next().unwrap();
                let first = match g.below(4) {
                    0 => full_width(first),
                    1 => full_width(first.to_ascii_lowercase()),
                    2 => first.to_ascii_lowercase(),
                    _ => first,
                };
                name.push(first);
                name.push_str(&device[device.chars().next().unwrap().len_utf8()..]);
                name.extend(std::iter::repeat_n('_', g.below(3)));
                name.extend(std::iter::repeat_n(' ', g.below(2)));
                if g.below(2) == 0 {
                    name.push('.');
                }
            }
            for _ in 0..g.below(12) {
                name.push(g.pick(ALPHABET));
            }
            if g.below(50) == 0 {
                // Long ones, up to the limit.
                while name.len() < MAX_NAME_BYTES - 4 {
                    name.push(g.pick(ALPHABET));
                }
            }
            while name.len() > MAX_NAME_BYTES {
                name.pop();
            }
            if is_valid_name(&name) {
                return name;
            }
        }
    }

    /// A name Windows takes.
    fn windows_name(g: &mut Gen) -> String {
        loop {
            let name: String = storage_name(g)
                .chars()
                .filter(|c| !SUBSTITUTES.iter().any(|(from, _)| from == c) && *c >= ' ')
                .collect();
            if is_windows_name(&name) {
                return name;
            }
        }
    }

    const CASES: usize = 25_000;

    #[test]
    fn storage_to_local_and_back_is_the_same_name() {
        let mut g = Gen(0x5EED_0001);
        for _ in 0..CASES {
            let name = storage_name(&mut g);
            let local = to_local(&name);
            assert_eq!(to_storage(&local), name, "{name:?} → {local:?}");
        }
    }

    #[test]
    fn local_to_storage_and_back_is_the_same_name() {
        let mut g = Gen(0x5EED_0002);
        for _ in 0..CASES {
            let name = windows_name(&mut g);
            let storage = to_storage(&name);
            assert_eq!(to_local(&storage), name, "{name:?} → {storage:?}");
        }
    }

    #[test]
    fn every_local_name_is_one_windows_takes() {
        let mut g = Gen(0x5EED_0003);
        for _ in 0..CASES {
            let name = storage_name(&mut g);
            let local = to_local(&name);
            assert!(is_windows_name(&local), "{name:?} → {local:?}");
            assert!(
                utf16_len(&local) <= name.len(),
                "{name:?} → {local:?}: {} units for {} bytes",
                utf16_len(&local),
                name.len()
            );
        }
    }

    #[test]
    fn different_names_stay_different() {
        let mut g = Gen(0x5EED_0004);
        let mut seen: HashMap<String, String> = HashMap::new();
        for _ in 0..CASES {
            let name = storage_name(&mut g);
            let local = to_local(&name);
            if let Some(before) = seen.insert(local.clone(), name.clone()) {
                assert_eq!(before, name, "both are {local:?}");
            }
        }
        assert!(
            seen.len() > CASES / 2,
            "too few different names: {}",
            seen.len()
        );
    }
}
