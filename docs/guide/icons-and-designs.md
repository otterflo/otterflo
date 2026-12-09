# Icons, and designs for tasks

## Give anything an icon

Files, folders, projects, tasks, designs and teamspaces can each have their own icon. Without one, they show the icon for what they are.

1. Open the item. On its page header, hover the big icon and click **Change icon** (or the icon itself). A file, a task or a design has the icon button in the bar at its top instead (a smiley until it has one).
2. Pick from one of three tabs:
   - **Emoji:** search, or pick from **Recent**.
   - **Icons:** pick a color, then an outline icon.
   - **Upload:** drop a PNG, JPG or GIF up to 5 MB, or choose a file. Otterflo crops it to a square. Images uploaded in your workspace show under **Uploaded in** your workspace's name, so anyone can use them again.
3. **Remove** goes back to the item's usual icon.

The icon shows wherever the item does: the side panel, Favorites, tabs, breadcrumbs, search, Files Home. In task lists and boards the status circle stays first and the icon comes after it.

A teamspace's icon replaces the letter on its colored square. Anyone who can open the teamspace can change it.

Where it is kept: a task's icon is an `icon:` line in its file, a project's is in `project.md`, and a design's is in `design.json`, so it moves with them. Other files and folders keep theirs in Otterflo, and it follows them when you rename or move them. Uploaded images are kept by Otterflo, not as files, so they never show in Files, in Finder or in search.

Agents can see icons but never change them.

## Designs for a task

A design lives in a project's folder (or a teamspace's), like any other file. A task points at the designs it is about, and a design can be for more than one task.

**On a task:** the **Designs** section shows the designs linked to it, each with a preview.

- **+ New design** makes a design named after the task at the top of the task's project folder (or the teamspace's folder when the task has no project), already linked, and opens it.
- **or link one** picks a design you can see.
- A design's **···** menu has **Unlink**.

**On a design:** the header shows where it lives, such as **Sales › Projects › Holiday drop**, and a **For** row with a chip for each task it is linked to. Click a chip to open the task, or its **×** to unlink it. **+ Link a task** links another.

Links stay when you rename or move the design or the task. Deleting either one removes the link.

Agents see a task's designs in `get_task` and a design's tasks in `design_get_info`, and can link and unlink designs with `update_task` under the same rules as any other change to a task.
