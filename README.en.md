# dsh-agent-files

**English** · [简体中文](README.md)

In its own **Settings → Agent files** tab, this plugin does two things:

- configure a **Global Agent** that applies to every session automatically (author text or upload files), and toggle the built-in **compile & test switch**;
- pre-configure reusable agent files that you tick for the **current session** from the composer's Agent files button.

DeepSeek Harness 插件：在设置页为每个会话自动配置「全局 Agent」，并继续支持输入栏的会话级 agent 文件选择。

## What it does

### Global Agent (applies to every session)

The Global Agent card at the top of the Settings tab supports two forms that can be active together. Changes apply to every
session immediately and survive a restart:

- **Write**: author instructions directly in the text area (role, general rules, checklists, …). Saving puts the text into every
  session's runtime context; save an empty text to clear it.
- **Upload files**: pick one or more plain-text files (`.md`, `.txt`, `.json`, …). Their text is copied into the plugin's
  `agents.json`, so moving or deleting the originals later does not break anything; nothing is sent over the network. Files can be
  previewed and removed individually.
- **Compile and test after development (built-in switch)**: replaces the separate `dsh-compile-test-switch` plugin and is off
  by default. While off, every session's system prompt carries the "skip builds/tests after development" policy (with an explicit
  user request still winning); on restores normal verification. Toggling applies immediately without a restart. If you previously
  enabled the standalone plugin, disable it to avoid two entry points and a duplicate policy section.

The composer's Agent files panel footer shows the current global state (authored characters, uploaded file count, whether
compile/test is off).

### Per-session agent files

- **Settings → Agent files**: add, edit, preview and delete agent files. Each entry has a display name, a file and an optional
  note. A live status line shows whether the file is readable, its size and modification time.
- **Choosing a file without typing paths**: **Choose file…** opens an in-app file list (starting at the last used folder, else
  your home directory) — click folders to go deeper, click a file name to select it. **Choose another folder…** jumps elsewhere
  with the system folder chooser. The path field still accepts a pasted absolute path.
- **Composer → Agent files button**: opens a multi-select panel listing the configured entries. Ticking an entry applies to the
  current session immediately; the button shows the single selected name or `N files`, and shows a **Global** badge when global
  content is active.
- **Session-only**: the selection lives in host memory keyed by session id, is dropped when the session is disposed, and is never
  written to a session log or to another session. A new session, a resumed session after a restart, or another window starts
  with nothing selected.
- **Injection**: every prompt assembly carries the full text of the Global Agent content and the files selected for that session
  in the runtime context (the tail block of the conversation), wrapped in clear begin/end markers that state whether each block
  is global or session-only. Global content comes first and takes priority in the injection budget. The model needs no tool call
  to read them, and switching files does not invalidate the system-prompt prefix cache.

## Install

From a checkout of this directory:

1. **Plugins → Add plugin** and pick this directory, or
2. `dsh plugin --profile <name> add <absolute path to this directory>`

The profile mounts the row from `cordis.patch.yml` (`id: agent-files`, `name: dsh-agent-files`) and the browser half loads from
the `./client` export. Restart DSH once after installing if the rows are not picked up automatically.

If you previously enabled the standalone `dsh-compile-test-switch`, disable it now; the same switch is built into this plugin.

## Configuration

Everything is stored in `$DSH_HOME/storages/dsh-agent-files/agents.json` (normally `~/.dsh/storages/dsh-agent-files/`). The Host
plugin is the only writer; the Settings tab edits that file through the plugin's RPC service.

The file holds the per-session entries plus a `global` object:

```json
{
  "entries": [
    { "id": "f-…", "name": "Code review rules", "filePath": "D:\\notes\\rules.md", "description": "" }
  ],
  "global": {
    "text": "Authored global Agent text",
    "files": [
      { "id": "g-…", "name": "global.md", "content": "Text copy of an uploaded file", "uploadedAt": 1730000000000 }
    ],
    "compileTestAfterDev": false
  }
}
```

An entry needs:

| Field | Notes |
| --- | --- |
| Display name | Shown in the picker. Defaults to the file name when left empty. |
| File | Chosen with **Choose file…** (in-app file list, folders navigable). A pasted absolute path also works: `D:\notes\agent.md`, `/home/me/agent.md`, or `~/agent.md` (`~` is expanded). Relative paths are rejected. |
| Note | Optional one-line description shown under the name. |

Duplicate paths are rejected so one file maps to one entry. DSH's native file chooser only returns directories, so the plugin
lists the directory's subfolders and files and you click the file you want; **Choose another folder…** inside the list opens that
native chooser to jump to another directory.

## Limits

- Session files: **60,000 characters** per file and **160,000 characters** per request; truncation is annotated inside the
  injected block.
- Global authored text is capped at **60,000 characters**; up to **20** uploaded files, each at most **60,000 characters**, with
  at most **160,000 characters** of global content in total.
- Global content takes priority in the **160,000-character** per-request injection budget; session files use what remains.
- Session file text is cached and re-read when the file's modification time or size changes. Global content is stored in
  `agents.json` and applies immediately after an edit.
- The plugin only reads configured files and never edits, moves or uploads them; uploading copies text into local configuration.
- Unreadable or missing session files are reported to the model as `[读取失败: …]` instead of failing the request, and are flagged
  in the picker.
- Session selections live in memory; global content and the compile/test switch persist.

## Files

| File | Purpose |
| --- | --- |
| `index.js` | Host plugin: storage, global Agent text/files/switch, per-session selection, `systemPrompt.context` injection, `agentFiles` service |
| `selection.js` | Pure session-selection helpers |
| `typert.host.js` | Typert manifest exposing the `agentFiles` methods to the browser |
| `client.js` | Browser half: composer picker + Settings tab (global Agent authoring/upload and switch) |
| `cordis.patch.yml` | Bundle patch inserting the Host row |

## License

This project is licensed under the GNU Affero General Public License v3.0 only (AGPL-3.0-only). See [LICENSE](LICENSE) for the full text.
