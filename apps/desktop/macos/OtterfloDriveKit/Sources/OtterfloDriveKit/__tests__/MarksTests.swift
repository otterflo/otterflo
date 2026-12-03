import XCTest
@testable import OtterfloDriveKit

/// contracts/desktop.md, "Marks and locks on the drive": the same rule as the sync engine's
/// (crates/otterflo-sync, `marks.rs`).
final class MarksTests: XCTestCase {
    let nothing = Marks.Holds()
    let design = Marks.Holds(design: true)
    let project = Marks.Holds(project: true)

    func testTheTeamsTasksAndProjectsFoldersAreMarkedAndFixed() {
        XCTAssertEqual(Marks.folderMark(path: "Marketing/tasks", holds: nothing), .tasks)
        XCTAssertEqual(Marks.folderMark(path: "/Marketing/Tasks", holds: nothing), .tasks)
        XCTAssertEqual(Marks.folderMark(path: "Marketing/projects", holds: nothing), .projects)
        XCTAssertTrue(Marks.isFixedFolder(path: "Marketing/tasks"))
        XCTAssertTrue(Marks.isFixedFolder(path: "/Marketing/PROJECTS/"))
        XCTAssertFalse(Marks.isFixedFolder(path: "Marketing/projects/Launch/tasks"))
        XCTAssertFalse(Marks.isFixedFolder(path: "tasks"), "a team folder of that name")
        XCTAssertEqual(Marks.lock(path: "Marketing/tasks", kind: .folder, parentIsDesign: false), .fixedFolder)
        XCTAssertNil(Marks.lock(path: "Marketing/tasks/MKT-1 Draft.md", kind: .file, parentIsDesign: false))
    }

    func testATasksFolderAnywhereBelowATeamGetsTheBoard() {
        XCTAssertEqual(Marks.folderMark(path: "Marketing/projects/Launch/tasks", holds: nothing), .tasks)
        XCTAssertNil(Marks.folderMark(path: "tasks", holds: nothing), "a team folder keeps its look")
        XCTAssertNil(Marks.folderMark(path: "", holds: nothing))
        XCTAssertNil(Marks.folderMark(path: "Marketing/sub/projects", holds: nothing), "only the team's projects folder")
    }

    func testProjectsAndDesignsAreMarkedByTheFileInside() {
        XCTAssertEqual(Marks.folderMark(path: "Marketing/projects/Launch", holds: project), .project)
        XCTAssertEqual(Marks.folderMark(path: "Marketing/Launch", holds: project), .project)
        XCTAssertEqual(Marks.folderMark(path: "Marketing/Social posts", holds: design), .design)
        XCTAssertEqual(Marks.folderMark(path: "Marketing/Spring launch.design", holds: nothing), .design, "a design from before the rename")
        XCTAssertNil(Marks.folderMark(path: "Marketing/.design", holds: nothing))
        XCTAssertNil(Marks.folderMark(path: "Marketing", holds: design))
        XCTAssertEqual(Marks.Holds(fileNames: ["Design.JSON", "notes.md"]), Marks.Holds(design: true))
        XCTAssertEqual(Marks.Holds(fileNames: ["project.md"]), Marks.Holds(project: true))
    }

    func testADesignsOwnFilesAreLocked() {
        for name in ["design.json", "INDEX.html"] {
            XCTAssertEqual(Marks.lock(path: "Marketing/Social posts/\(name)", kind: .file, parentIsDesign: true), .otterflosFile)
            XCTAssertNil(Marks.lock(path: "Marketing/site/\(name)", kind: .file, parentIsDesign: false))
        }
        XCTAssertNil(Marks.lock(path: "Marketing/Social posts/artboards/post.html", kind: .file, parentIsDesign: false))
        XCTAssertNil(Marks.lock(path: "Marketing/Social posts/notes.md", kind: .file, parentIsDesign: true))
        let own = Marks.capabilities(.otterflosFile)
        XCTAssertFalse(own.write || own.rename || own.reparent || own.delete)
        let fixed = Marks.capabilities(.fixedFolder)
        XCTAssertTrue(fixed.addChildren, "tasks still come and go")
        XCTAssertFalse(fixed.rename || fixed.reparent || fixed.delete)
    }

    func testTagsChangeWithTheMark() {
        XCTAssertEqual(Marks.versionTag(mark: nil, lock: nil), "")
        XCTAssertEqual(Marks.versionTag(mark: .design, lock: nil), ".d")
        XCTAssertNotEqual(Marks.versionTag(mark: .tasks, lock: .fixedFolder), Marks.versionTag(mark: .tasks, lock: nil))
        XCTAssertTrue(Marks.marksItsFolder("PROJECT.md"))
        XCTAssertFalse(Marks.marksItsFolder("index.html"))
    }
}
