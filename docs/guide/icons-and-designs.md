# Icons, and designs for tasks

## How file icons work

Otterflo chooses an icon from the file name and type. For example, a page is blue with lines of text, a CSV file or a workbook is a green grid, and a compressed archive is a brown box. If Otterflo doesn’t recognize the format, it shows a gray page. An icon doesn’t determine whether Otterflo can edit the file.

## Projects and connections

A coral folder with a check mark is a project, and a gray folder with a branch is a repo. A blue cylinder is a database, connected or saved as a file in your workspace. Expand a connected one to see its tables and views. In Plugins, look for the service logo when adding an account. Check the access label to see what you can change.

## Give anything an icon

Files, folders, projects, tasks, designs and team folders can each have their own icon. Without one, they show the icon for what they are.

Open a team folder and click the icon beside its name, or choose **Change icon** in its **···** menu in Settings › Team Folders. For a private folder or a subfolder, open its **···** menu in the side panel and choose **Change icon**. For an open file or design, choose **Change icon** in the **···** at the right of the bar above it. On a project's page you can also click the large icon in its header.

The picker has three tabs.

- **Emoji** lets you search or pick from **Recent**.
- **Icons** lets you pick a color and a symbol. Team folders, private folders and subfolders share 136 Otterflo icons. Search by name or browse the groups. Other items use outline icons.
- **Upload** accepts a PNG, JPG or GIF up to 5 MB. Otterflo crops the image to a square. Anyone in your workspace can reuse it from the list of uploaded images.

The icon shows wherever the item does: the side panel, Favorites, the list of open files, breadcrumbs, search, Files Home. In task lists and boards the status circle stays first and the icon comes after it.

Emoji and uploaded images keep their own colors. **Remove** restores the default icon. For team folders, this brings back the team's own icon. Anyone who can open a team folder can change its icon.

Where it is kept: a task's icon is an `icon:` line in its file, a project's is in `project.md`, and a design's is in `design.json`, so it moves with them. Other files and folders keep theirs in Otterflo, and it follows them when you rename or move them. Uploaded images are kept by Otterflo, not as files, so they never show in Files, in Finder or in search.

Agents can see icons but never change them.

## Designs for a task

A design lives in a project folder or a team folder, like any other file. A task points at the designs it is about, and a design can be for more than one task.

**On a task:** the **Designs** section shows the designs linked to it, each with a picture. A task without one has **Add a design** under **More** instead. A task's card on a board shows its design too.

- **+**, then **New design**, creates and opens a linked design named after the task. It appears at the top of the task's project folder, or in the team folder when the task has no project.
- **+**, then a design from the list, links one you can see.
- A design's **···** menu has **Unlink**.

**On a design:** **Tasks** in its **···** lists the tasks it is linked to. Click one to open it, or its **×** to unlink it. **Link a task…** links another.

Links stay when you rename or move the design or the task. Deleting either one removes the link.

Agents see a task's designs in `get_task` and a design's tasks in `design_get_info`, and can link and unlink designs with `update_task` under the same rules as any other change to a task.

## Change a design

You can ask an agent, or do it yourself: [Designs](designs.md#an-open-design) has both.
