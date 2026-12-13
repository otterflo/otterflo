# Icons, and designs for tasks

## How file icons work

Otterflo chooses a symbol from the file name and type. For example, a CSV shows a table, a workbook shows a spreadsheet, and a compressed archive shows a zipper. If Otterflo doesn’t recognize the format, it shows a gray page. An icon doesn’t determine whether Otterflo can edit the file.

## Projects and connections

A coral folder marks a project. A database with a blue plug is a connection, while a teal database is a file saved in your workspace. Expand a connection to see its tables and views. In Plugins, look for the service logo when adding an account. Check the access label to see what you can change.

## Give anything an icon

Files, folders, projects, tasks, designs and team folders can each have their own icon. Without one, they show the icon for what they are.

Open a team folder and click the icon beside its name. For a private folder or a subfolder, open its **···** menu in the side panel and choose **Change icon**. For an open file or design, choose **Change icon** in the **···** at the right of the bar above it. On a project's page you can also click the large icon in its header.

The picker has three tabs.

- **Emoji** lets you search or pick from **Recent**.
- **Icons** lets you pick a color and a symbol. Team folders, private folders and subfolders share 136 Otterflo icons. Search by name or browse the groups. Other items use outline icons.
- **Upload** accepts a PNG, JPG or GIF up to 5 MB. Otterflo crops the image to a square. Anyone in your workspace can reuse it from the list of uploaded images.

The icon shows wherever the item does: the side panel, Favorites, tabs, breadcrumbs, search, Files Home. In task lists and boards the status circle stays first and the icon comes after it.

Emoji and uploaded images keep their own colors. **Remove** restores the default icon. For team folders, this brings back the team's symbol and color. Anyone who can open a team folder can change its icon.

Where it is kept: a task's icon is an `icon:` line in its file, a project's is in `project.md`, and a design's is in `design.json`, so it moves with them. Other files and folders keep theirs in Otterflo, and it follows them when you rename or move them. Uploaded images are kept by Otterflo, not as files, so they never show in Files, in Finder or in search.

Agents can see icons but never change them.

## Designs for a task

A design lives in a project folder or a team folder, like any other file. A task points at the designs it is about, and a design can be for more than one task.

**On a task:** the **Designs** section shows the designs linked to it, each with a preview.

- **+ New design** creates and opens a linked design named after the task. It appears at the top of the task's project folder, or in the team folder when the task has no project.
- **or link one** picks a design you can see.
- A design's **···** menu has **Unlink**.

**On a design:** the header shows where it lives, such as **Sales › Projects › Holiday drop**, and a **For** row with a chip for each task it is linked to. Click a chip to open the task, or its **×** to unlink it. **+ Link a task** links another.

Links stay when you rename or move the design or the task. Deleting either one removes the link.

Agents see a task's designs in `get_task` and a design's tasks in `design_get_info`, and can link and unlink designs with `update_task` under the same rules as any other change to a task.

## Editing a design beside a chat

When the editor is narrow, the canvas fills the pane. Choose **Artboards and layers** or **Inspector** in the toolbar to open that panel. Choose the same button again to close it. In a wider editor, both panels stay visible.

Select a text layer with **Move** to change its size, bold or italic from the floating toolbar. Open **Inspector** to change its font, color or line height. Hover over a tool to see its keyboard shortcut. **Present** shows the artboards full screen, and **Export** lets you save or download them.
