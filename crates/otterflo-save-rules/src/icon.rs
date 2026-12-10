//! Agents never set icons (`contracts/icons-and-design-links.md`, "Agents"): when a run's
//! save-back writes a task file or `project.md` whose `icon:` line differs from the version it
//! replaces, the line is put back as it was, or dropped when there was none. Only that line
//! changes. The runner's copy mode and the workspace view's save-back both do it here; the API's
//! MCP file tools do the same (`apps/api/src/item-icons/lib/keep-icon.ts`).

/// Whether a workspace path holds an `icon:` line that is people's: a `.md` file directly in a
/// `tasks` folder inside a team folder, or a `project.md`, names compared as storage compares
/// them.
pub fn holds_icon_line(path: &str) -> bool {
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if segments.len() < 3 {
        return false;
    }
    let name = segments[segments.len() - 1];
    let parent = segments[segments.len() - 2];
    let key = crate::name_key(name);
    let task = crate::same_name(parent, "tasks") && key.ends_with(".md") && name.len() > 3;
    task || key == "project.md"
}

/// What the run's summary says when an icon line was kept.
pub fn kept_note(paths: &[String]) -> String {
    format!(
        "Icons are set by people in Otterflo, so the icon line was kept as it was in {}.",
        paths.join(", ")
    )
}

struct Front<'a> {
    lines: Vec<&'a str>,
    close: usize,
}

fn front_matter(text: &str) -> Option<Front<'_>> {
    let lines: Vec<&str> = text.split('\n').collect();
    let first = lines
        .first()?
        .trim_start_matches('\u{feff}')
        .trim_end_matches('\r');
    if first != "---" {
        return None;
    }
    let close = lines
        .iter()
        .enumerate()
        .skip(1)
        .find(|(_, line)| line.trim_end_matches('\r') == "---")
        .map(|(i, _)| i)?;
    Some(Front { lines, close })
}

/// A value without spaces around it or matching quotes.
fn bare(value: &str) -> &str {
    let trimmed = value.trim_end_matches('\r').trim();
    for quote in ['"', '\''] {
        if trimmed.len() > 1 && trimmed.starts_with(quote) && trimmed.ends_with(quote) {
            return trimmed[1..trimmed.len() - 1].trim();
        }
    }
    trimmed
}

/// The `icon:` line's index and value.
fn icon_line(front: &Front<'_>) -> Option<(usize, String)> {
    (1..front.close).find_map(|i| {
        let line = front.lines[i].trim_end_matches('\r');
        let rest = line.strip_prefix("icon")?;
        let value = rest.trim_start_matches([' ', '\t']).strip_prefix(':')?;
        Some((i, bare(value).to_string()))
    })
}

/// `next` with the `icon:` line of `previous` (None: a new file, which had none), or None when
/// nothing needs to change. A file that isn't UTF-8 or has no front matter is left alone.
pub fn keep_icon(previous: Option<&[u8]>, next: &[u8]) -> Option<Vec<u8>> {
    let next_text = std::str::from_utf8(next).ok()?;
    let after = front_matter(next_text)?;
    let before_text = match previous {
        Some(bytes) => Some(std::str::from_utf8(bytes).ok()?),
        None => None,
    };
    let before = before_text.and_then(front_matter);
    let was = before.as_ref().and_then(|front| {
        icon_line(front).map(|(i, value)| (front.lines[i].trim_end_matches('\r'), value))
    });
    let now = icon_line(&after);
    let was_value = was.as_ref().map(|(_, v)| v.as_str()).unwrap_or("");
    let now_value = now.as_ref().map(|(_, v)| v.as_str()).unwrap_or("");
    if was_value == now_value {
        return None;
    }
    let eol = if after.lines[0].ends_with('\r') {
        "\r"
    } else {
        ""
    };
    let mut lines: Vec<String> = after.lines.iter().map(|line| line.to_string()).collect();
    match (was, now) {
        (Some((line, _)), Some((index, _))) => lines[index] = format!("{line}{eol}"),
        (Some((line, _)), None) => lines.insert(after.close, format!("{line}{eol}")),
        (None, Some((index, _))) => {
            lines.remove(index);
        }
        (None, None) => return None,
    }
    Some(lines.join("\n").into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(icon: Option<&str>, rest: &str) -> String {
        let icon = icon.map(|i| format!("icon: {i}\n")).unwrap_or_default();
        format!("---\nid: MKT-1\ntitle: A\n{icon}{rest}\n---\n\nBody.\n")
    }

    fn kept(previous: Option<&str>, next: &str) -> Option<String> {
        keep_icon(previous.map(str::as_bytes), next.as_bytes())
            .map(|b| String::from_utf8(b).unwrap())
    }

    #[test]
    fn puts_back_a_changed_icon_line_and_keeps_the_rest() {
        let before = task(Some("🎄"), "status: todo");
        assert_eq!(
            kept(Some(&before), &task(Some("🔥"), "status: done")),
            Some(task(Some("🎄"), "status: done"))
        );
    }

    #[test]
    fn drops_an_added_icon_line_and_one_in_a_new_file() {
        assert_eq!(
            kept(
                Some(&task(None, "status: todo")),
                &task(Some("🔥"), "status: todo")
            ),
            Some(task(None, "status: todo"))
        );
        assert_eq!(
            kept(None, &task(Some("icon:star:red"), "status: todo")),
            Some(task(None, "status: todo"))
        );
    }

    #[test]
    fn puts_back_a_removed_icon_line_before_the_closing_line() {
        assert_eq!(
            kept(
                Some(&task(Some("🎄"), "status: todo")),
                &task(None, "status: done")
            ),
            Some("---\nid: MKT-1\ntitle: A\nstatus: done\nicon: 🎄\n---\n\nBody.\n".into())
        );
    }

    #[test]
    fn leaves_the_same_icon_and_files_without_front_matter_alone() {
        let before = task(Some("🎄"), "status: todo");
        assert_eq!(
            kept(Some(&before), &task(Some("\"🎄\""), "status: done")),
            None
        );
        assert_eq!(kept(None, &task(None, "status: todo")), None);
        assert_eq!(kept(Some(&before), "No front matter."), None);
        assert_eq!(keep_icon(None, &[0xff, 0xfe]), None);
    }

    #[test]
    fn keeps_windows_line_endings() {
        let before = "---\r\nname: Spring\r\nicon: 🌱\r\n---\r\n";
        assert_eq!(
            kept(Some(before), "---\r\nname: Spring\r\nicon: 🔥\r\n---\r\n"),
            Some(before.to_string())
        );
    }

    #[test]
    fn covers_task_files_and_project_md_only() {
        assert!(holds_icon_line("/Marketing/tasks/MKT-1 A.md"));
        assert!(holds_icon_line("/Marketing/projects/Spring/project.md"));
        assert!(holds_icon_line(
            "/Marketing/projects/Spring/Tasks/MKT-2 B.md"
        ));
        assert!(!holds_icon_line("/Marketing/notes.md"));
        assert!(!holds_icon_line("/project.md"));
    }
}
