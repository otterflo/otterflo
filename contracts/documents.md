# Documents

**Status: built (2026-11-27), API, renderer and sandbox images.** Agents read office files and PDFs, search finds the words inside them, and agents make Word, Excel, PowerPoint and PDF files. The built-in agent has only Otterflo's tools and no shell, so reading and converting are MCP tools that run on Otterflo's side (`apps/api/src/documents`). Coding agents get the same tools, and Python with document libraries in their sandboxes ("Sandbox images"). The other MCP tools are in `contracts/product-api.md`, "MCP server"; search in `contracts/search.md`; the design renderer in `contracts/design.md`, "Screenshots and export". No new screens: the two tools appear on the agent rules settings page like any other.

## Formats

| Extension | Read (`read_document`) | Made by `convert_document` |
|---|---|---|
| `.pdf` | Text, page by page | From Markdown, HTML or text, through the design renderer |
| `.docx` | Headings, paragraphs, lists and tables, in order | From Markdown, HTML or text |
| `.xlsx` | Every sheet's cells, by address | From CSV or a JSON table |
| `.pptx` | Each slide's title, text, tables and speaker notes | From Markdown slides |
| `.csv` | Cells, by address, as a sheet | |

- The format is told by the file's bytes, not only its name: a PDF must start with `%PDF-`, the Office files must be zip archives holding the parts of their kind (`word/document.xml`, `xl/workbook.xml`, `ppt/presentation.xml`). A file whose bytes don't match its extension is a tool error.
- Password-protected files, macro files (`.docm`, `.xlsm`, `.pptm`) and the old binary formats (`.doc`, `.xls`, `.ppt`) are not read: the tool error says so. Scanned PDFs without a text layer read as pages with no text, and the answer says so; there is no OCR.
- Images, charts, drawings, comments and tracked changes are left out. A docx's text is its accepted text: inserted runs count, deleted runs don't.

## `read_document`

| Input | Notes |
|---|---|
| `path` | A workspace path, as the file tools take it |
| `pages` | PDFs and decks: the pages (slides) to read, such as `"3"`, `"2-5"` or `"1,4-6"`. Default: from the first, as many as the limits allow. A tool error for other formats |
| `sheet` | Spreadsheets: a sheet's name (any case) or its number from 1. Default: every sheet, in order, as many as the limits allow. A tool error for other formats |
| `rows` | Spreadsheets and CSV: the sheet's rows to show, by their row numbers, such as `"1-200"`, `"501-1000"` or `"501-"`. Default: from the first row with a value |
| `offset` | Word files: start this many characters into the text, to read on after a cut answer. A tool error for other formats |

The answer has two parts, like `read_file`'s: details as JSON, then the document as Markdown text.

```json
{
  "path": "/Finance/Q4 budget.xlsx",
  "version": 3,
  "format": "xlsx",
  "size": 48213,
  "sheets": [
    { "name": "Summary", "range": "A1:F24", "rows": 24, "columns": 6 },
    { "name": "Detail", "range": "A1:H1180", "rows": 1180, "columns": 8 }
  ],
  "shown": "Summary A1:F24, Detail rows 1-476",
  "truncated": true,
  "note": "Cut at 100,000 characters. Read on with sheet \"Detail\" and rows \"477-1180\"."
}
```

- `pages` (PDFs) or `slides` (decks) is the file's count; `characters` (Word files) is the length of its whole text. `sheets` lists every sheet with its used range, whether shown or not (a sheet that isn't shown gives the range its file records). `shown` says, in words, what the text holds. `truncated` is true when the text stops before what was asked; `note` then says how to read on. `note` also explains an empty answer (a scan, an empty sheet).
- **The text** is Markdown:
  - **docx:** headings as `#` to `######` (Title and Heading 1 are `#`), paragraphs, lists (`-` and `1.`, nested by two spaces), tables as Markdown tables with the first row as the header.
  - **pdf:** each page under `## Page N`, its lines as pdf.js reads them, with a blank line where the text jumps.
  - **pptx:** each slide under `## Slide N: <title>`, then its text boxes, lists and tables, then `> Notes: …` for its speaker notes.
  - **xlsx and csv:** each sheet under `## Sheet: <name> (<range>)`, as a table whose header row is the column letters and whose first column is the row number, so every cell has its address. Empty rows inside the range show as empty rows. Hidden sheets are read too, and say `hidden: true` in `sheets`. A cell shows its value: numbers as stored (`0.15`, not `15%`), dates as `2026-11-27` (or with the time), `TRUE` and `FALSE`, errors as Excel writes them (`#DIV/0!`). A formula with no stored value shows as `=SUM(B2:B9)`. A CSV is one sheet named after the file, separated by commas (or by semicolons or tabs when its first line has no comma).
  - `|` inside a cell is written `\|`, and line breaks inside a cell become spaces.
- It only reads, so it runs without asking unless a rule says otherwise (group "Read files and tasks").

## `convert_document`

| Input | Notes |
|---|---|
| `path` | The source: a text file in the workspace (UTF-8), at most 5 MiB |
| `to` | `docx`, `pdf`, `xlsx` or `pptx` |
| `outputPath` | Where to save, ending in `.<to>`, inside a team folder. Missing folders are made, as `write_file` makes them. A file there already gets a new version |
| `pageSize` | `pdf` only: `letter` (the default) or `a4` |

| Source | `to` |
|---|---|
| Markdown (`.md`, `.markdown`) | `docx`, `pdf`, `pptx` |
| HTML (`.html`, `.htm`) | `docx`, `pdf` |
| Text (`.txt`): paragraphs split at blank lines | `docx`, `pdf` |
| CSV (`.csv`) | `xlsx` |
| A JSON table (`.json`) | `xlsx` |

- **Markdown** is CommonMark with GitHub's tables (marked). Headings, paragraphs, bold, italic, inline code, links, lists (nested), block quotes, code blocks, tables and rules carry over. Images become their alt text. Raw HTML inside Markdown is dropped.
- **HTML** keeps the same kinds of things, read from its elements (`h1`–`h6`, `p`, `ul`, `ol`, `li`, `table`, `blockquote`, `pre`, `code`, `strong`, `em`, `a`, `hr`, `br`); `script`, `style` and every attribute but `href` are ignored. It is never loaded in a browser as it came: the PDF is drawn from the same clean blocks as the docx.
- **Slides** (`pptx`): slides are separated by a line of `---`. Each slide's first heading is its title; a slide with nothing but a title (and one line below it) is a title slide. Lists become bullets, tables become tables, and a paragraph that starts `Notes:` becomes the speaker notes. 16:9, at most 200 slides.
- **JSON tables** (`xlsx`): an array of objects (the keys, in the order first seen, become a bold header row, frozen), an array of arrays (rows as given), or `{ "sheets": [{ "name", "rows" }] }` with either kind of rows. Numbers and booleans keep their type, `YYYY-MM-DD` strings become dates, `null` is an empty cell, objects and arrays are written as JSON text.
- **CSV** (`xlsx`): RFC 4180, comma-separated (semicolons or tabs when the first line has no comma). A cell that is a plain number (`-12`, `3.5`, `1e3`) becomes a number, except one with a leading zero (`007`, an ID); everything else stays text.
- **No formulas.** A cell that starts with `=` (or `+`, `-`, `@` and is not a number) is written as text, never as a formula, so a spreadsheet made from untrusted text can't run anything when it is opened.
- **PDF** is drawn by the design renderer (`apps/design-renderer`), the headless Chromium that already prints design exports; there is no second browser. The API turns the blocks into plain HTML (no scripts, no links, no images) with its own print stylesheet, and asks for a paged PDF ("The renderer's paged PDFs"). Without the renderer (`DESIGN_RENDERER_URL` unset), `to: "pdf"` is a tool error; the other formats still work.
- **The answer:** `{ path, version, size, created, from, format, pages?, slides?, sheets? }`: the saved file, its new version, whether it was made, the source path, the format, and how many pages (PDF), slides or sheets it has. `from` also tells the built-in agent that the source didn't change (`contracts/builtin-agent.md`, "Tool result": its changed paths are the result's `path`).
- **Approval cards** say "Save <output name>" and "<agent> wants to save <outputPath>, made from <path>."
- **It is an edit.** The file is saved as "<agent> for <person>", like `write_file`. It follows the edit rules:
  - it is in the "Write files" group and asks by default, like `write_file`; Accept edits lets it run without asking (`contracts/agent-runs.md`, "Run modes");
  - a task run saves only inside its task's team folder, and a run kept to one folder (`writeScope`) only there;
  - inside a GitHub repo folder it is refused, as `write_file` is (`contracts/github.md`, "Repo mounts");
  - Keep and Rewind work on the new version like on any other.

## Limits

These tools parse files that anyone in the workspace, or any agent, can upload, so every limit is checked before work starts or enforced while it runs.

| What | Limit |
|---|---|
| A file to read | 25 MiB. Larger files are a tool error before any byte is parsed |
| The text of one answer | 100,000 characters, cut at a block's end; `truncated` and `note` say how to read on |
| PDF pages in one answer | 50 |
| Rows of a sheet in one answer | 1,000, and the first 100 columns of its used range (the rest are left out, with a note) |
| Slides in one answer | 100 |
| A zip part (an Office file's XML) | 64 MiB unpacked as its header says, and never more than that is unpacked. Over 1 MiB, a part that unpacks to more than 200 times its packed size is refused as a zip bomb. At most 10,000 entries, and 160 MiB unpacked in all |
| Time | 20 s for one file or one conversion, counted once the worker's code has loaded (loading has 30 s of its own), then its worker is stopped and the answer is a tool error |
| Memory | Each file is parsed in a worker thread of its own, with a 512 MiB heap. Running out stops that worker only |
| At once | 2 workers per API instance. Tool calls go before search indexing, and a tool call that waits more than 30 s for a worker is a tool error ("busy, try again") |
| A conversion's source | 5 MiB of text; at most 100,000 cells and 50 sheets in a spreadsheet, 200 slides in a deck, 300 pages in a PDF |
| A file written | 50 MiB |

- **PDFs** are read with pdf.js (`unpdf`'s build, pure JavaScript) with `eval` off, no font loading and no network: pdf.js never fetches anything. Password-protected PDFs are refused; pdf.js leaves out text outside the page.
- **Office files** are unzipped with `fflate`, one part at a time, only the parts the format needs, each capped at the size its header gives. The XML is read with `htmlparser2` in XML mode, which never expands a DTD's entities, so a billion-laughs file is just text.
- **Workers** get no environment variables, no service tokens and no storage access: the API reads the bytes with the person's own storage token and hands them over. A worker that answered ends by itself; one that runs over its time, or out of memory, is stopped.
- **Packages** (all pure JavaScript, each at least 7 days old when added on 2026-11-27): `unpdf` 2.2.1 (PDFs), `htmlparser2` 12.0.0 (Office XML and HTML), `marked` 18.2.1 (Markdown), `docx` 9.16.0 (writing .docx). `fflate` (zip) and `pptxgenjs` (writing .pptx) were in the API already. The .xlsx writer is Otterflo's own, on `fflate`.

## Search

`search` and `GET /v1/workspaces/:id/search` find the words inside documents (`contracts/search.md`, "Index"):

- **Indexed:** `.pdf`, `.docx`, `.xlsx` and `.pptx` files of at most 25 MiB, read with the same code and limits as `read_document`, as plain text (no Markdown marks; a sheet's cells row by row, separated by spaces). `.csv` was indexed as text already. At most 1 MiB of text per file, as for every file.
- A document that can't be read (broken, encrypted, past a limit) is found by its name and path only, and the failure is logged, not retried.
- **Kept current** from storage change events, as every file is. Documents came in with index format 2 (the format is 3 now, with grep's columns: `contracts/search.md`, "Index"): when the API starts, it backfills each workspace indexed with an older format, and a backfill from format 1 reads every document again even when its version is indexed already.
- **`grep_files` still reads text files only**, from the storage service, which holds bytes, not text (`contracts/search.md`, "MCP tools"). Its trigram index only picks the candidate files that storage then reads (`contracts/search.md`, "grep_files and the index"), so a document's indexed text never reaches it. The words inside documents are found with `search`.

## The renderer's paged PDFs

`POST /render` (`contracts/design.md`, "Screenshots and export") takes one more field for documents:

- `page: { size: "letter" | "a4", margin }` (`margin` in CSS pixels, 0 to 192). With it, `format` must be `pdf`, and the call holds one artboard with `height` null. The renderer prints that artboard flowing across pages of that size (`@page`, Chromium's own page breaks), instead of one page at the artboard's size. Its `width` is ignored: the page's width less its margins is used.
- At most 300 pages: a longer document answers `413`. The other limits (30 s, the 64 MiB body, the sanitizer, no requests out) are the same.

## Sandbox images

The coding agents' images (`sandbox/Dockerfile`, the `base` stage) have Python 3 (Debian's, 3.13) with `python-docx`, `openpyxl`, `python-pptx` and `pypdf`, so coding agents can make and read documents with scripts. They live in a virtual environment at `/opt/otterflo-python`, first on `PATH`, so `python3` and `pip` are its. The versions are pinned with their hashes in `sandbox/python-requirements.txt`, at least 7 days old, installed from wheels only. The built-in agent's image has no Python: it has no shell.

## Later

- Images in documents: reading a document's images (for a model that sees images), and putting workspace images into a docx, PDF or deck.
- A brand kit for documents: the workspace's fonts and colors in the files `convert_document` makes, as designs use it.
- OCR for scanned PDFs.
- Formulas in spreadsheets made from JSON, opt-in and checked against an allowlist of functions.
