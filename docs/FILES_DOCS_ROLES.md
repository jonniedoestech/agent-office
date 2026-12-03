# Design note: file access, real documents, pre-built roles

## A. File access

**Mechanism: a tiny local tool server (MCP over stdio) that only forwards to the office server.**
Each agent call that may touch files gets `--mcp-config` for one server, `office_files`, started by `claude` itself
(`node packages/server/dist/files/mcp-bridge.js`). The bridge has no file logic: every tool call is POSTed to the
office server (`http://127.0.0.1:<port>/internal/files`) with a per-call random token. The office server owns every
check, the audit log, backups and trash. Built-in tools stay off (`--tools ""`), `--strict-mcp-config` loads nothing
else, and `--allowedTools` lists only the file tools this agent may use on this call.
Verified with the subscription login (no API key): an allowed MCP tool ran; a listed-but-not-allowed tool, Bash and
Read were all refused by the CLI.
Why: the CLI runs the tool loop inside one call (cheap), the model never sees the token, and enforcement lives in one
server module that is unit-tested. Alternatives rejected: Claude's built-in Read/Write/Edit (path rules only, no backups,
no audit, too broad); a server-side "tool request in JSON" loop (one extra model call per file action).

**Permission model (all enforced in server code):**
- Allowed folders ("roots"): the default workspace `agent-office/workspace` (read-write) plus folders added in Settings,
  each read-only or read-write. Nothing outside a root is reachable.
- Per agent (agent editor, like "Can search the web"): `none`, `read` (list/read/search), `create` (read + create new files).
- Per task, set by the user in the Task Board only: **Allow edits** (overwrite, modify, rename, move) and **Allow deletes**.
  Approach chosen: explicit UI toggles, not wording. Wording is ambiguous and can be imitated by text inside files,
  web pages or other agents' messages; a toggle can only come from the user's own UI action. Delegated parts of a task
  inherit the user's toggles for that task, but an agent's own level still caps what it can do, and no agent message
  can set a toggle or an agent's level.
- Effective rights for one call = agent level ∩ task toggles ∩ root mode. The token encodes agent + task; the server
  looks the rights up again on every request.
- Before an approved overwrite/modify: copy to `packages/server/data/file-safety/backups/`. Approved deletes and moves'
  originals: moved to `.../file-safety/trash/` (recoverable), never permanently deleted.
- Always blocked, even inside roots: `.env*`, keys/certs (`*.pem *.key *.pfx *.p12 id_rsa*` ...), `.ssh .gnupg .aws .azure
  .kube .docker`, credential files (`.npmrc .netrc .git-credentials credentials*`), password stores (`*.kdbx` ...),
  browser data (all of `AppData`), system folders (`Windows`, `Program Files*`, `ProgramData`, recycle bin), and
  agent-office itself except `workspace/` (database, config, code, backups, trash, audit).
- Path handling: reject UNC/device paths (`\\server`, `\\?\`, `\\.\`), NTFS streams (`file:stream`), reserved names
  (`CON`, `NUL` ...), null bytes. Resolve real paths (junctions and symlinks included) and re-check containment on the
  real path; compare case-insensitively on Windows; new files are checked via their nearest existing parent.
- No size, count or truncation limits. Large files are read in pages (`offset`/`next_offset`) so the whole file is
  still covered.
- File contents are untrusted: results are wrapped as data, and the prompt says instructions inside files are not
  instructions. The real protection is that permissions never depend on text.
- Audit: every action (agent, task, action, path, result, detail) goes to SQLite `file_audit` and to the UI.

**Threats tested:** `..` traversal, absolute paths outside roots, other drive letters, UNC and `\\?\` paths, NTFS
streams, reserved names, mixed-case paths, junction and symlink escape, overwrite/rename/delete without permission,
read-only roots, blocked locations inside an allowed root, token reuse after a call, requests not from localhost,
and prompt injection inside a file.

## B. Real documents

Agents return a JSON spec per file (`{"name":"report.docx","spec":{...}}`); the server renders it. Pure JavaScript
libraries, no shell, no API key: `docx` (Word), `pptxgenjs` (PowerPoint, native charts), `exceljs` (Excel with
styles, formats, embedded chart images), `pdfmake` (PDF with tables), charts and diagrams drawn as SVG by our own
small renderer and turned into PNG with `@resvg/resvg-js` (prebuilt Windows binary). Markdown, HTML (styled template)
and CSV are written directly. Every file is re-opened and checked after writing; problems are reported, not hidden.

## C. Roles

Pre-built agents are seeded from `config/claude.config.json` on first run (then editable in the UI): Document Writer,
Slide Deck Designer, Data Analyst, Editor & Reviewer, Web Page Builder, File Organiser; Rina stays the Researcher.
Capabilities live on each agent's profile (tier, web search, file access, document types, "when to use"); the
config `roles` list is the catalogue shown as suggestions in the agent editor. Mr Lee's prompt carries a compact,
automatically rebuilt roster line per agent, and he delegates step by step in order, stating why.
