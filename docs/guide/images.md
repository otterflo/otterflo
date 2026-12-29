# Images agents make

Agents can make pictures for your work: a hero image for a page, a product shot, an icon, a background, the image for a social post. Each one is saved as a file in your workspace, with versions like any other file.

## Ask for one

Ask in a chat or a task: "Make a wide hero image for the spring launch, warm morning light, our otter mascot on the left." Any agent can do it, Otterflo's own or one you connected, such as Claude Code. The agent writes a full description for the image model, and can give it up to four of your images to edit or to follow, such as your logo or a photo of the product. It can only use images you can open.

Images are for pictures. Charts, diagrams and layouts with text are better built as a design or a document, which you can change later.

## Where it goes

- **In a chat**, the image goes into the chat's own files, which everyone in the chat can open. Later you find it in your Private, under **From chats**.
- **In a task**, it goes into the task's project folder, or its team folder.
- **Somewhere you name**: "save it as Marketing/Spring launch/hero.png". A file already there gets a new version, so the agent then follows your rule for saving files too: if saving files asks first, so does that image. If the model makes a JPEG instead of a PNG, it goes beside the name you gave, never over another file. A place the agent can't write is refused before anything is spent.
- **In a design**, the agent can also add the image to the design's assets, so it can place it on an artboard. It follows your rule for adding images to designs.

The run shows each image as a line with a small preview, such as **Generated hero.png · Undo**, and its step names the file it saved and its type. Undo deletes the image, after asking, or brings back the version it replaced. In a shared chat, someone who can't open the folder the image is in sees the line hidden.

If a run has read your own accounts, such as your mail, it asks you before it saves an image where others can see it, or adds one to a design others can open. The card says where. If the place the agent named turns out to be one it can't write, the image is kept in the run's own folder only when saving there wouldn't have asked you.

## Size and effort

Unless the agent asks for a size, the run's [effort](files-and-chats.md#model-and-effort) decides it:

| Effort | Size |
|---|---|
| Low, Medium | 1K (1024 × 1024 for a square) |
| High, Extra high | 2K |
| Max, Ultra | 4K |

More effort also lets the image model think longer about the picture before it draws it. The shape is up to the agent: square for an icon, 16:9 for a banner, 9:16 for a story.

## Which model, and what it costs

Otterflo uses the best image model your workspace can use, the same way the run's own model is served:

- **With your workspace's own model keys**, it needs a Google key (Settings › Models): it uses Google's Nano Banana 3, and Nano Banana 2.1 when the first is busy. Google offers these models on its paid tier only. A workspace whose keys are all from other providers can't make images until an owner or admin adds a Google key.
- **On this server's included AI**, when the server's operator turned images on.
- **On Otterflo Cloud's models**, through Otterflo Cloud.

An image costs a few cents: at Google's prices about $0.03 at 1K, $0.05 at 2K and $0.11 at 4K, plus the words of the request. It counts against the run's budget and your monthly budgets, like the agent's own model calls, and **Usage** shows images on a line of their own. Before each image, Otterflo sets aside the most it could cost (about 50 cents) and gives the rest back once it's made, so a run that's nearly out of budget may not make one. Through Otterflo Cloud, an image is charged what Otterflo Cloud charged for it, and when your plan has less left than an image could cost, the agent says so before anything is made.

## When it doesn't make one

The image model turns down some requests, such as ones its safety rules block. The agent tells you why, and nothing is charged. If the model only answers in words, the agent says so and tries a different description if you ask. If Google refuses the key itself, the agent says only that, and never repeats Google's words, which can name the key.

## Turning it off

Settings › Agent rules › **Generate images**: **Always allow** (the default), **Ask first** or **Blocked**. In **Ask before changes** and **Accept edits**, agents ask before each image.
