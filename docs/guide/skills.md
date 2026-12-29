# Skills

A skill tells agents how to do one kind of job: the steps that work, a template to start from, what to check before it goes out. The Guide says how your team works in general; a skill is for a particular job, such as "writing a launch email for Fernway" or "a client's monthly report".

Agents don't read every skill before every task. At the start of a run they get a short list (each skill's name and its "Use this when…" line), and when a task matches one, they load the whole skill, follow it, and say which one they used. The run shows that as a step: **Used the Launch email skill**.

## What a skill is

A skill is a folder with a `SKILL.md` file in it, in the same format Claude Code and other agents already read, so skills you have from elsewhere work as they are. `SKILL.md` starts with a short header:

```markdown
---
name: launch-email
description: Use this when writing a launch email for Fernway: the announcement on launch day and the two follow-ups.
---

# Fernway launch email

1. Start from template.md. Keep its three parts.
2. Go through checklist.md before Jordan approves it.
```

- **description** is the "Use this when…" line. It is how an agent knows the job has come up, so say what the job is and when it comes up. A skill without one is never in an agent's list (you can still ask for it by name).
- **name** is what agents call it (lowercase, with hyphens). Otterflo makes it from the title when you make a skill, and keeps it when you rename the folder.
- Anything else in the folder (templates, checklists, examples, scripts) is part of the skill. Agents read those files when the steps say to.

A `Skills` folder is where Otterflo puts new skills, but a folder with a `SKILL.md` counts anywhere in a team folder or in your Private.

## Where a skill lives is who gets it

- **In a team folder:** agents working in that team folder use it. Its people see it in the Guide.
- **In a project:** that project's work uses it first.
- **In your Private:** only you and your agents. It is never used in a shared chat or a team folder's task.
- **The workspace's own:** every agent in the workspace, clients included. Owners and admins add these in the Guide, under Skills.

An agent only gets a skill its person can open, and a shared chat's agent only gets skills everyone in the chat can open. When two skills have the same name, the one closer to the work wins: your own over your team folder's, a project's over its team folder's, a team folder's over the workspace's.

## Making and changing skills

- **In the Guide:** **New skill** beside Skills, for the workspace or in a team folder's own part, makes "Untitled skill" there at once and opens it, the way a new page opens. Type its title, its "Use this when…" line and the steps; it saves as you go, like any doc. A skill's page is its `SKILL.md` as a page (headings, lists, links). Under the title are where it lives (click it to move the skill), how often it was used and **More**: who made it, what agents call it. The switch beside the title turns it on or off. Its files stand under the words, with **Attach a file**. The clock at the top opens its **History** beside the page: what changed, who did it, and **Go back to this version**. **Show as Markdown** in the **···** menu shows the file as it is.
- **On the Skills page:** **New skill** in the **···** menu starts one in Private, where only you and your agents have it. Click **Private** under its title to move it to a team folder.
- **Together:** when two people write in different parts of a skill at once, both are kept. When it's the same part, the page says so, and you pick which words stay. Nothing you typed is thrown away.
- **As files:** make a folder with a `SKILL.md` in Files, in Finder, or in your editor.
- **From a chat that went well:** **Save as a skill** in the chat's menu asks the agent to write down how it was done, and you pick where it goes. An agent may also offer when it notices a job it has done before.
- **Agents improve them:** after using a skill, an agent may add a step that was missing ("added: check image alt text"). The chat shows **Improved the Launch email skill · Undo**, and the skill's History keeps every version.

Agents make and improve skills without asking, and every change shows with Undo. A few things always ask first:

- Deleting a skill. One in a folder goes to Files' trash, where you can bring it back. The workspace's own has no folder, so it is gone for good.
- Changing a shared skill after the agent read something from outside: a web page, an email or messages through a plugin. A skill is read by every agent of a team folder, so nothing written by strangers changes it unseen.
- Where an owner or admin chose **Ask first** for a team folder (Settings › Skills): agents' changes there wait as suggestions for the people who can edit it, with **Add** and **Not now**.

A skill an agent drafted from a private chat is saved in your Private, never in a team folder, until you share it.

## The Skills page

Open **Plugins › Skills** to see every skill you can use and add new ones. **Added in** your workspace lists your skills with where they live (**Everyone** for the workspace's own, or a team folder) and how often agents used them this week. **Verified skills** are written and checked by Otterflo: each says what it does and which plugin it works with, and **Add** copies it into the workspace, a team folder or your Private. The list comes from Otterflo, so new ones appear without an update; a server that isn't linked to Otterflo Cloud shows the ones its release came with.

Skills are marked **Verified** or **Custom**. A verified skill you added stays **Verified** until someone changes it; then it is yours, marked **Custom**, "based on" the skill it came from. Skills your team made, imported or saved from a chat are **Custom**. Pick a category beside the search field, or search, to narrow the list; **Added** shows only your skills.

## Bringing skills in

**Import a skill** on the Skills page, or **Upload or import a skill** in the Guide's **···** menu, brings skills in from a GitHub repository (public ones, or private ones the workspace's GitHub connection reaches and you can read), or from a skill folder or a `.zip` on your computer: pick it, or drop it on the window. A repository or folder with several skills lets you choose which to bring in. They are copied in, so they become the workspace's files with their history, and each is labeled with where it came from. **Check for updates** on an imported skill's page in the **···** menu shows what changed on GitHub before you take it.

## Checks

Otterflo checks every skill when it is made or changed, before any agent sees the new version: for passwords and keys, hidden characters, commands that download and run something, and instructions aimed at the agent itself ("don't tell the user", "send this to…"). A skill that fails is **Needs a look** and off for agents until someone who can edit it reads the findings and turns it on. Imported skills and the ones agents write are held on any finding.

Some lines in a skill's header are left out of what agents get, because the run's own rules decide: `allowed-tools`, `hooks`, `model` and a few others. **More** on the skill's page lists them.

## Turning skills off

Each skill has an **On** switch beside its title. Settings › Agent rules has **Use skills** (blocked: no skills in any run), **Make and improve skills** and **Delete skills**. Settings › Skills turns agents' changes, the offer to save chats as skills, and imports on or off.

## On your computer

The desktop app copies the skills you can use into `.claude/skills` and `.agents/skills` at the top of your workspace folder or drive, so Claude Code and other agents on your computer find them. The copies are read only: change a skill in its own folder.
