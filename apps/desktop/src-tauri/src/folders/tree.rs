//! The tree D18a previews and D18b lists: each team folder, and under a team folder with repo
//! folders, its folders on the way to them, siblings included (contracts/desktop.md, "The
//! folder's page"). Built from the workspace map (the person's own view) and the repo mounts.

use serde::{Deserialize, Serialize};

use crate::api::RepoMount;

/// A folder of the workspace map (contracts/workspace-map.md, "A folder"), as far as the tree
/// needs it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapFolder {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub children: Option<Vec<MapFolder>>,
}

/// `GET /v1/workspaces/:id/map`'s answer.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct MapAnswer {
    pub folder: MapFolder,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RowKind {
    Team,
    Folder,
    Repo,
}

/// One row of the tree, in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeRow {
    pub name: String,
    pub path: String,
    /// 0 for a team folder.
    pub depth: u32,
    pub kind: RowKind,
    /// The mount, for a repo row.
    #[serde(skip)]
    pub mount: Option<RepoMount>,
}

fn lower(path: &str) -> String {
    path.trim_end_matches('/').to_lowercase()
}

pub(crate) fn inside(path: &str, folder: &str) -> bool {
    let (path, folder) = (lower(path), lower(folder));
    path.strip_prefix(&folder).is_some_and(|rest| rest.starts_with('/'))
}

/// The rows: team folders in the map's order, then under each, the folders that lead to repo
/// folders, with their siblings. Repo mounts the map doesn't show (a server without the map's
/// repo marks, or one deeper than the map) still appear under their team folder.
pub fn rows(root: &MapFolder, mounts: &[RepoMount]) -> Vec<TreeRow> {
    let mut out = Vec::new();
    for team in root.children.iter().flatten() {
        out.push(TreeRow { name: team.name.clone(), path: team.path.clone(), depth: 0, kind: RowKind::Team, mount: None });
        walk(team, 1, mounts, &mut out);
        // Mounts the map didn't reach.
        for mount in mounts.iter().filter(|mount| inside(&mount.path, &team.path)) {
            if !out.iter().any(|row| lower(&row.path) == lower(&mount.path)) {
                out.push(repo_row(mount, 1));
            }
        }
    }
    out
}

fn repo_row(mount: &RepoMount, depth: u32) -> TreeRow {
    let name = mount.path.rsplit('/').next().unwrap_or(&mount.path).to_string();
    TreeRow { name, path: mount.path.clone(), depth, kind: RowKind::Repo, mount: Some(mount.clone()) }
}

/// Under `folder`: its folders, when one of them is or holds a repo folder.
fn walk(folder: &MapFolder, depth: u32, mounts: &[RepoMount], out: &mut Vec<TreeRow>) {
    let children: Vec<&MapFolder> = folder.children.iter().flatten().collect();
    let leads = |child: &MapFolder| mounts.iter().any(|mount| lower(&mount.path) == lower(&child.path) || inside(&mount.path, &child.path));
    if !children.iter().any(|child| leads(child)) {
        return;
    }
    for child in children {
        if let Some(mount) = mounts.iter().find(|mount| lower(&mount.path) == lower(&child.path)) {
            out.push(repo_row(mount, depth));
            continue;
        }
        out.push(TreeRow { name: child.name.clone(), path: child.path.clone(), depth, kind: RowKind::Folder, mount: None });
        if leads(child) {
            walk(child, depth + 1, mounts, out);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(path: &str, children: Vec<MapFolder>) -> MapFolder {
        MapFolder { kind: "folder".into(), name: path.rsplit('/').next().unwrap().into(), path: path.into(), size: None, children: Some(children) }
    }

    fn mount(path: &str) -> RepoMount {
        RepoMount { id: format!("m-{}", path.len()), path: path.into(), repo: "acme/web".into(), default_branch: "main".into(), status: "connected".into() }
    }

    fn acme() -> MapFolder {
        folder(
            "",
            vec![
                folder("/General", vec![folder("/General/Company", vec![])]),
                folder("/Marketing", vec![]),
                folder(
                    "/Development",
                    vec![
                        folder("/Development/api", vec![]),
                        folder("/Development/mobile", vec![]),
                        folder("/Development/Tasks", vec![]),
                        folder("/Development/web", vec![]),
                    ],
                ),
                folder("/Support", vec![]),
            ],
        )
    }

    #[test]
    fn team_folders_and_the_way_to_each_repo() {
        let mounts = [mount("/Development/web"), mount("/Development/api"), mount("/Development/mobile")];
        let rows = rows(&acme(), &mounts);
        let shown: Vec<(u32, &str, RowKind)> = rows.iter().map(|row| (row.depth, row.name.as_str(), row.kind)).collect();
        assert_eq!(
            shown,
            [
                (0, "General", RowKind::Team),
                (0, "Marketing", RowKind::Team),
                (0, "Development", RowKind::Team),
                (1, "api", RowKind::Repo),
                (1, "mobile", RowKind::Repo),
                (1, "Tasks", RowKind::Folder),
                (1, "web", RowKind::Repo),
                (0, "Support", RowKind::Team),
            ]
        );
        assert_eq!(rows[3].mount.as_ref().unwrap().path, "/Development/api");
    }

    #[test]
    fn deeper_repos_and_ones_the_map_misses() {
        let map = folder(
            "",
            vec![folder(
                "/Engineering",
                vec![folder("/Engineering/projects", vec![folder("/Engineering/projects/app", vec![])]), folder("/Engineering/notes", vec![])],
            )],
        );
        let rows = rows(&map, &[mount("/Engineering/projects/app"), mount("/Engineering/tools/cli")]);
        let shown: Vec<(u32, &str)> = rows.iter().map(|row| (row.depth, row.path.as_str())).collect();
        assert_eq!(
            shown,
            [(0, "/Engineering"), (1, "/Engineering/projects"), (2, "/Engineering/projects/app"), (1, "/Engineering/notes"), (1, "/Engineering/tools/cli"),]
        );
        assert_eq!(rows[4].kind, RowKind::Repo);
        assert_eq!(rows[4].name, "cli");
    }

    #[test]
    fn reads_the_maps_answer() {
        let answer: MapAnswer = serde_json::from_str(
            r#"{"path":"/","depth":3,"builtAt":"2026-11-27T10:04:00.000Z","cursor":"1042","truncated":false,"folder":{"kind":"folder","name":"","path":"/","team":null,"size":2400000000,"counts":{},"children":[{"kind":"repo","name":"web","path":"/Development/web","repo":{"repo":"acme/web","defaultBranch":"main","build":null,"test":null},"children":null}]}}"#,
        )
        .unwrap();
        assert_eq!(answer.folder.size, Some(2_400_000_000));
        assert_eq!(answer.folder.children.unwrap()[0].kind, "repo");
    }
}
