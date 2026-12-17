> Research by the `codex2` worker (OpenAI Codex CLI), read-only, 17 Dec 2026. Sources were shallow clones of the public repositories named below; no third-party code was copied or run.

# R2 — Coding-agent architecture and terminal UX research

**Research date:** 17 December 2026  
**Scope:** OpenAI Codex CLI, Moonshot Kimi CLI, Google Gemini CLI, and FlakeLedger  
**Method:** Read-only inspection of the supplied local source trees. No builds, installations, repository code execution, or file modifications.

## Executive summary

The three agents offer complementary lessons for FlakeLedger.

| Agent | Strongest architectural lesson | Strongest terminal UX lesson |
|---|---|---|
| Codex CLI | Separate execution, permissions, conversation state, and presentation | A restrained transcript with sophisticated streaming, diffs, and responsive terminal rendering |
| Kimi CLI | Separate model context from the event stream used by clients | Progressive rendering of tool activity, reasoning, approvals, and background tasks |
| Gemini CLI | Modular tool declarations, policy evaluation, and UI components | Semantic themes, responsive branding, configurable status information, and accessible layouts |

**Recommendation for FlakeLedger:** Build a TypeScript terminal application using Ink and React, backed by a deterministic, independently testable projection of the existing ledger. Retain the current CLI and reporting interfaces for automation.

The central visual element should be a **live record of verification evidence**. Conversation, model activity, and patch generation should occupy supporting roles.

FlakeLedger already has a compelling product identity in its execution model. A terminal interface can make that visible through:

- A live attempt history with explicit pass, failure, and infrastructure-error states.
- Reproduction evidence for the original failure.
- Separate progress for failing-seed and fresh-seed replay.
- A reviewable patch and guard results.
- Visible receipt and ledger integrity information.
- An unattended mode that produces the same evidence as the interactive interface.

## 0. Source conventions and limitations

Paths throughout this report use the following aliases.

| Alias | Local source root |
|---|---|
| `C/` | `./codex/codex-rs/` |
| `K/` | `./kimi-cli/src/kimi_cli/` |
| `G/` | `./gemini-cli/packages/` |
| `F/` | `FlakeLedger/` |

The report distinguishes source-defined functionality from recommendations. Registered tools can depend on the selected model, authentication, feature flags, operating system, and configuration. Their presence in source does not guarantee universal availability.

The repositories are shallow clones. Runtime behavior, performance, Windows compatibility, dependency sizes, and installation results were not experimentally verified. Some implementation families are described at directory level where the source is distributed across multiple modules.

---

# 1. Agent architecture

## 1.1 OpenAI Codex CLI

### Agent loop

Codex is a Rust application with substantial separation between the agent runtime and its terminal client.

The principal execution path can be understood as:

1. Accept a user submission.
2. Construct turn-specific context, including instructions, environment information, available tools, and permission settings.
3. Request a streamed model response.
4. Emit response events as model output arrives.
5. Dispatch requested tools through registered handlers.
6. Apply permission and sandbox decisions.
7. Feed tool results back into the conversation.
8. Continue inference until the turn completes, is interrupted, or encounters an error.
9. Record conversation and execution information for subsequent turns and resumption.

A session can outlive an individual model turn. This distinction makes it possible to support interruption, follow-up input, compaction, and persistence without treating every prompt as an independent process.

The source also contains specialized handling for turn suspension, context windows, parallel agent coordination, and retained tool output.

**Source evidence**

- `C/core/src/session/mod.rs`
- `C/core/src/session/turn.rs`
- `C/core/src/session/turn_context.rs`
- `C/core/src/session/turn_input.rs`
- `C/core/src/session/turn_suspension.rs`
- `C/core/src/codex_thread.rs`
- `C/core/src/tools/`
- `C/core/src/turn_diff_tracker.rs`

### Tool set

Codex's tool catalog is configuration-dependent. In the inspected source, the primary execution path relies heavily on shell-based repository inspection and structured patch application.

| Tool or family | Semantics |
|---|---|
| `exec_command` | Execute a command and capture output, exit status, or an ongoing process session |
| `write_stdin` | Send input to an existing process or poll it for additional output |
| `apply_patch` | Apply structured file additions, updates, and deletions |
| `update_plan` | Maintain an ordered plan and per-step status |
| `view_image` | Inspect a local image |
| `request_user_input` | Request a structured user decision |
| `request_permissions` | Request additional execution permissions |
| `list_mcp_resources` | Discover exposed MCP resources |
| `list_mcp_resource_templates` | Discover parameterized MCP resources |
| `read_mcp_resource` | Retrieve resource content |
| `tool_search` | Discover tools that are not immediately exposed |
| Multi-agent tools | Delegate work, communicate with agents, and coordinate their execution |
| Web search | Provider-supported search capability, subject to configuration |
| Plugin and dynamic tools | Extend the available tool surface |
| Context tools | Inspect or manage context availability in supported configurations |

**Important distinction:** The inspected Codex handler directory does not establish a universal native `ReadFile`, `Grep`, or `Glob` tool family comparable to Kimi's. Codex commonly obtains those capabilities through shell commands such as `rg` and file-reading utilities.

Its dedicated `apply_patch` operation is particularly valuable for reviewability. A patch expresses a bounded change that can be displayed, approved, and tracked.

**Source evidence**

- `C/core/src/tools/handlers/shell_spec.rs`
- `C/core/src/tools/handlers/unified_exec.rs`
- `C/core/src/tools/handlers/apply_patch.rs`
- `C/core/src/tools/handlers/apply_patch_spec.rs`
- `C/core/src/tools/handlers/plan.rs`
- `C/core/src/tools/handlers/view_image.rs`
- `C/core/src/tools/handlers/request_permissions.rs`
- `C/core/src/tools/handlers/mcp_resource.rs`
- `C/core/src/tools/handlers/tool_search.rs`
- `C/core/src/tools/handlers/multi_agents.rs`
- `C/core/src/tools/handlers/multi_agents_v2.rs`

### Sandboxing and approvals

Codex separates two decisions.

| Decision | Purpose |
|---|---|
| Sandbox policy | Determines what an executing process can access or modify |
| Approval policy | Determines when an operation requires an authorization decision |

The familiar sandbox configurations include read-only access, workspace-scoped writing, and unrestricted execution. The source also includes more granular permission configuration and platform-specific sandbox handling.

Approval policies include configurations such as `untrusted`, `on-request`, and `never`, with additional compatibility and granular policy behavior depending on the configuration schema.

An approval decision can be associated with a command, a proposed file change, or expanded permissions. The UI can communicate the affected operation before execution.

Windows has dedicated sandbox implementation paths. Equivalent user-facing policy names should not be interpreted as proof that every operating system uses identical isolation mechanisms.

**Source evidence**

- `C/core/config.schema.json`
- `C/core/src/sandboxing/`
- `C/core/src/windows_sandbox.rs`
- `C/core/src/windows_sandbox_read_grants.rs`
- `C/core/src/mcp_tool_approval_templates.rs`
- `C/tui/src/bottom_pane/approval_overlay.rs`
- `C/exec/src/cli.rs`

### Persistence and resume

Codex uses persisted conversation rollouts together with session metadata and indexing infrastructure.

The practical capabilities include:

- Interactive session selection.
- Resuming a previous conversation.
- Reconstructing historical messages and tool activity.
- Continuing work after an interruption.
- Forking conversations in supported interfaces.

Codex's conventional home directory is `~/.codex`, with configuration and session artifacts managed beneath it.

A useful architectural property is that the terminal is able to reconstruct conversation history from stored information.

**Source evidence**

- `C/core/src/session/`
- `C/core/src/session_rollout_init_error.rs`
- `C/rollout/`
- `C/state/`
- `C/tui/src/resume_picker.rs`
- `C/tui/src/slash_command.rs`

### Context compaction

Codex has an extensive compaction implementation.

The source includes:

- Context-budget calculation.
- Local compaction.
- Remote compaction paths.
- Model fallback handling.
- Historical content retention.
- Pending-input handling.
- Separate treatment of retained tool outputs.
- Manual compaction through `/compact`.

This is more sophisticated than simply deleting the oldest messages. A useful summary must preserve decisions, unfinished work, relevant constraints, and enough execution evidence to continue correctly.

**Source evidence**

- `C/core/src/compact.rs`
- `C/core/src/compact_token_budget.rs`
- `C/core/src/compact_remote_v2.rs`
- `C/core/src/compact_remote_history.rs`
- `C/core/src/compact_retained_tool_outputs.rs`
- `C/core/src/compact_pending_input.rs`
- `C/core/src/compact_model_fallback.rs`

### Project instructions

Codex recognizes:

- `AGENTS.md`
- `AGENTS.override.md`
- Global instructions in Codex home.
- Project and directory-scoped instructions.
- Configurable document discovery behavior.

The inspected global instruction loader explicitly checks `AGENTS.override.md` before `AGENTS.md`.

This hierarchy allows project-wide conventions and more specific directory-level instructions to coexist.

**Source evidence**

- `C/codex-home/src/instructions/mod.rs`
- `C/core/src/context/user_instructions.rs`
- `C/core/src/context/environments_instructions.rs`
- `C/core/src/session/mod.rs`
- `./codex/docs/agents_md.md`

### MCP

Codex supports MCP tool exposure, resource discovery, resource reading, and approval handling.

The architecture treats an MCP tool as another operation entering the execution and authorization system. Resource access and tool execution have distinct interfaces.

**Source evidence**

- `C/core/src/mcp_tool_call.rs`
- `C/core/src/mcp_tool_exposure.rs`
- `C/core/src/mcp_tool_approval_templates.rs`
- `C/core/src/tools/handlers/mcp.rs`
- `C/core/src/tools/handlers/mcp_resource.rs`
- `C/core/src/session/turn_start_mcp_tests.rs`

### Slash commands

Representative commands in the inspected command registry include:

| Command | Purpose |
|---|---|
| `/model` | Select model and reasoning effort |
| `/permissions` | Adjust available permissions |
| `/resume` | Restore a previous session |
| `/compact` | Summarize conversation context |
| `/diff` | Inspect the current Git diff, including untracked files |
| `/status` | Inspect session configuration and usage |
| `/statusline` | Configure status-line elements |
| `/theme` | Select a syntax-highlighting theme |

The command registry is a useful example of keeping command names, help descriptions, and availability together.

**Source:** `C/tui/src/slash_command.rs`

### Headless execution and JSON output

The primary automation entry point is `codex exec`.

Representative invocation forms include:

- `codex exec "Review this change"`
- `codex exec --json "Inspect the repository"`
- `codex exec resume ...`

The JSON mode emits a stream of machine-readable events. A consumer can distinguish lifecycle events, assistant messages, tool activity, and completion.

The exec interface also supports structured output-related options, making it suitable for integrations that require predictable final results.

**Source evidence**

- `C/exec/src/cli.rs`
- `C/exec/src/lib.rs`
- `C/exec/src/event_processor_with_jsonl_output.rs`
- `C/exec/src/event_processor_with_jsonl_output_tests.rs`
- `C/exec/tests/event_processor_with_json_output.rs`

### Configuration

Codex conventionally uses `~/.codex/config.toml`, with additional command-line overrides and project configuration behavior.

Its configuration surface includes model selection, reasoning effort, sandboxing, approvals, MCP servers, feature controls, and terminal preferences.

The repository contains a configuration schema that can support validation and editor integration.

**Source:** `C/core/config.schema.json`

---

## 1.2 Moonshot Kimi CLI

### Agent loop

Kimi CLI is a Python application organized around an agent runtime called **Soul** and a presentation-independent communication layer called **Wire**.

The distinction is valuable because the same agent execution can be represented through different interfaces.

A simplified execution cycle is:

1. Resolve the agent specification and available tools.
2. Restore or initialize model context.
3. Merge project instructions and runtime information.
4. Run a model step.
5. Stream reasoning, text, and tool requests.
6. Resolve approvals and execute tools.
7. Append tool results to context.
8. Continue until completion, interruption, or a step limit.
9. Compact context when required.
10. Record events for replay and session restoration.

The source includes retry handling, step limits, dynamic instruction injection, approval state, and separate context management.

**Source evidence**

- `K/soul/kimisoul.py`
- `K/soul/agent.py`
- `K/soul/context.py`
- `K/soul/toolset.py`
- `K/soul/message.py`
- `K/soul/dynamic_injection.py`
- `K/wire/`
- `K/agentspec.py`

### Tool set

Kimi provides the clearest explicit default tool inventory of the three inspected applications.

The default agent specification lists the following tools.

| Tool | Semantics |
|---|---|
| `Agent` | Delegate work to a configured subagent |
| `AskUserQuestion` | Request structured information from the user |
| `SetTodoList` | Replace or update the task checklist |
| `Shell` | Execute shell commands |
| `TaskList` | List background tasks |
| `TaskOutput` | Retrieve output from a background task |
| `TaskStop` | Stop a background task |
| `ReadFile` | Read textual file contents |
| `ReadMediaFile` | Read supported media content |
| `Glob` | Find paths matching a pattern |
| `Grep` | Search file contents |
| `WriteFile` | Create or replace a file |
| `StrReplaceFile` | Perform targeted string replacement |
| `SearchWeb` | Search external information sources |
| `FetchURL` | Retrieve content from a URL |
| `ExitPlanMode` | Leave planning mode |
| `EnterPlanMode` | Enter planning mode |

The default specification also declares three subagent roles.

| Role | Intended responsibility |
|---|---|
| `coder` | General software engineering |
| `explore` | Fast read-oriented codebase exploration |
| `plan` | Implementation planning and architecture exploration |

An especially important detail is that the default `explore` description explicitly calls its read-only behavior **prompt-enforced**. That is a behavioral constraint, with different guarantees from filesystem isolation.

The commented-out `SendDMail` and `Think` entries should not be counted as enabled default tools.

**Source evidence**

- `K/agents/default/agent.yaml`
- `K/agents/default/coder.yaml`
- `K/agents/default/explore.yaml`
- `K/agents/default/plan.yaml`
- `K/tools/`

### Sandboxing and approvals

Kimi has an explicit approval system.

The inspected response type includes:

- `approve`
- `approve_for_session`
- `reject`

The approval implementation also supports rejection feedback, automatic approval actions, and a YOLO setting.

This allows the user to authorize a particular action once or retain a scoped decision for the current session.

Kimi's read-only planning and exploration modes should be evaluated separately from operating-system isolation. I did not establish a default cross-platform OS sandbox equivalent to Codex's workspace sandbox in the inspected Kimi runtime.

**Source evidence**

- `K/soul/approval.py`
- `K/approval_runtime/`
- `K/cli/__init__.py`
- `K/ui/shell/visualize/_approval_panel.py`
- `K/agents/default/agent.yaml`

### Persistence and resume

Kimi has a particularly useful persistence model for FlakeLedger.

A session directory contains separate artifacts for:

| Artifact | Responsibility |
|---|---|
| `context.jsonl` | Model-facing conversation context |
| `wire.jsonl` | Recorded interaction and presentation events |
| Session metadata | Identity, working-directory association, and session information |
| Session state | Additional state required for continuation |

The storage implementation associates sessions with working-directory metadata and supports restoration of existing sessions.

CLI entry points include `--continue`, `--session`, and `--resume` behavior. Shell-mode session selection is also available through `/sessions` and its `/resume` alias.

The source explicitly distinguishes an omitted session argument, an empty session argument that opens a picker, and an explicit session identifier.

**Source evidence**

- `K/session.py`
- `K/session_state.py`
- `K/session_fork.py`
- `K/metadata.py`
- `K/cli/__init__.py`
- `K/ui/shell/session_picker.py`
- `K/ui/shell/replay.py`

### Context compaction

Kimi separates conversation context management from compaction logic.

Compaction is integrated into the agent lifecycle, with notification and hook support around the operation. The implementation includes handling for context limits and subsequent model steps.

Its separate Wire recording makes it possible to preserve a richer interaction history even when the model-facing representation becomes shorter.

That distinction is highly relevant to long-running test investigations.

**Source evidence**

- `K/soul/compaction.py`
- `K/soul/context.py`
- `K/soul/kimisoul.py`
- `K/hooks/`

### Project instructions

Kimi's project instruction loader is unusually explicit.

It discovers instructions from the project root down to the current working directory.

Within an individual directory:

1. `.kimi/AGENTS.md` is checked independently.
2. `AGENTS.md` is preferred over lowercase `agents.md`.
3. The `.kimi/` file can coexist with the ordinary file.
4. The loader handles size limits and truncation.

This means a project can maintain shared instructions for multiple agents and additional Kimi-specific guidance.

**Source evidence:** `K/soul/agent.py`, especially the discovery logic around lines 88–158.

### MCP

Kimi supports MCP integration through its tool-loading infrastructure and associated CLI functionality.

The source includes MCP authentication support, status rendering, and a shell command for inspecting MCP functionality.

**Source evidence**

- `K/mcp_oauth.py`
- `K/soul/toolset.py`
- `K/cli/`
- `K/ui/shell/mcp_status.py`
- `K/ui/shell/slash.py`

### Slash commands

Representative commands include:

| Command | Purpose |
|---|---|
| `/clear` | Clear conversation state according to the shell command's semantics |
| `/new` | Start a new session |
| `/title` | Set a conversation title |
| `/rename` | Alias for the title command |
| `/sessions` | Browse existing sessions |
| `/resume` | Alias for session browsing |
| `/task` | Inspect background task activity |
| `/mcp` | Inspect MCP functionality |
| `/undo` | Access the shell's undo operation |
| `/upgrade` | Access upgrade functionality |

Kimi separates shell-level commands from agent-level slash command handling.

**Source evidence**

- `K/ui/shell/slash.py`
- `K/soul/slash.py`

### Headless execution and JSON output

Kimi supports:

- `--print`
- `--input-format text`
- `--input-format stream-json`
- `--output-format text`
- `--output-format stream-json`
- `--final-message-only`

The CLI also defines an alias combining print mode, text output, and final-message-only behavior.

Support for structured streaming input is particularly useful for an application embedding a coding agent as a subprocess.

**Source evidence**

- `K/cli/__init__.py`, especially lines 59–60 and 230–280.
- `K/ui/`
- `K/wire/`

### Configuration

Kimi's default configuration location is `~/.kimi/config.toml`.

The CLI supports selecting a configuration file, including TOML and JSON input. Agent specifications are separately represented in YAML.

This gives three useful layers:

- Provider and model configuration.
- Agent behavior and tool composition.
- Session-specific execution state.

**Source evidence**

- `K/config.py`
- `K/cli/__init__.py`
- `K/agentspec.py`
- `K/agents/default/agent.yaml`

---

## 1.3 Google Gemini CLI

### Agent loop

Gemini CLI is a TypeScript application with a separation between its React/Ink interface and the agent functionality in `packages/core`.

The principal components include:

- A model client.
- Turn processing.
- Tool declarations and implementations.
- A tool scheduler.
- Policy evaluation.
- Conversation recording.
- Context compression.

Conceptually, the loop is:

1. Construct model and conversation configuration.
2. Collect applicable instructions and tool declarations.
3. Start a streamed model turn.
4. Convert model output into text and function-call events.
5. Schedule tool calls.
6. Evaluate applicable policies.
7. Collect confirmation where necessary.
8. Execute tools and return results to the model.
9. Continue generation until the turn reaches completion.
10. Record the interaction and update the terminal state.

Gemini's separation of a scheduler from the presentation layer is especially useful when multiple tools are pending or awaiting decisions.

**Source evidence**

- `G/core/src/core/client.ts`
- `G/core/src/core/turn.ts`
- `G/core/src/scheduler/scheduler.ts`
- `G/core/src/policy/policy-engine.ts`
- `G/core/src/agents/agent-scheduler.ts`
- `G/cli/src/ui/hooks/useGeminiStream.ts`

### Tool set

The tool declaration files provide explicit names and parameter definitions.

| Tool | Semantics |
|---|---|
| `read_file` | Read a file, including bounded line ranges |
| `read_many_files` | Read multiple files selected by include and exclude patterns |
| `list_directory` | Inspect directory contents |
| `glob` | Match filesystem paths |
| `grep_search` | Search text with pattern and filtering options |
| `write_file` | Create or replace a file |
| `replace` | Apply an instructed text replacement |
| `run_shell_command` | Execute a command, with background support in the declaration |
| `google_web_search` | Search the web through the configured provider |
| `web_fetch` | Retrieve and process web content |
| `write_todos` | Maintain a structured task list |
| `get_internal_docs` | Retrieve internal documentation |
| `activate_skill` | Activate an available skill |
| `ask_user` | Collect structured user input |
| `enter_plan_mode` | Enter planning mode |
| `exit_plan_mode` | Exit planning mode |
| `invoke_agent` | Invoke a registered agent |

The code also contains additional provider, extension, and integration-specific capabilities.

**Source evidence**

- `G/core/src/tools/tool-names.ts`
- `G/core/src/tools/definitions/base-declarations.ts`
- `G/core/src/tools/`
- `G/core/src/agents/`

### Sandboxing and approvals

Gemini has a dedicated policy engine and a separate sandbox execution layer.

The inspected approval-mode enumeration contains:

| Internal value | Behavior |
|---|---|
| `default` | Apply ordinary policy and confirmation requirements |
| `autoEdit` | Automatically approve eligible editing operations |
| `yolo` | Broad automatic approval behavior |
| `plan` | Restrict work to planning-oriented activity |

The use of a policy engine enables rules to be evaluated independently from the component displaying the approval.

Sandbox execution is separately configurable and implementation-dependent. Gemini includes support for external sandbox execution mechanisms, including container-oriented approaches.

Approval mode alone does not establish filesystem or process isolation.

**Source evidence**

- `G/core/src/policy/types.ts`
- `G/core/src/policy/policy-engine.ts`
- `G/cli/src/utils/sandbox.ts`
- `G/cli/src/config/settingsSchema.ts`
- `G/cli/src/ui/components/ToolConfirmationQueue.tsx`

### Persistence and resume

Gemini records conversations through a dedicated chat-recording service.

The inspected implementation constructs JSONL session filenames and contains compatibility handling for legacy JSON session paths.

Session management supports restoring prior conversations and integrating historical records into subsequent interaction.

The conventional Gemini configuration and session home is `~/.gemini`, with project-associated temporary and conversation storage.

**Source evidence**

- `G/core/src/services/chatRecordingService.ts`
- `G/core/src/services/chatRecordingTypes.ts`
- `G/core/src/services/chatRecordingService.test.ts`
- `G/cli/src/ui/commands/`
- `G/cli/src/config/`

### Context compaction

Gemini has a dedicated chat compression service.

Its responsibility is to reduce model-facing history when context usage demands it while preserving sufficient information for continued execution.

Compression is separate from chat recording, which is the correct architectural boundary for retaining a historical record.

**Source evidence**

- `G/core/src/context/chatCompressionService.ts`
- `G/core/src/context/chatCompressionService.test.ts`
- `G/core/src/core/client.ts`

### Project instructions

Gemini conventionally uses `GEMINI.md` for hierarchical project instructions.

Its configuration supports instruction discovery and memory-related behavior, including configurable context filenames and directory-aware loading.

The different default filename matters for repositories intended to support multiple agent clients.

**Source evidence**

- `G/core/src/utils/`
- `G/core/src/config/`
- `G/cli/src/config/settingsSchema.ts`
- `G/cli/src/ui/commands/`

### MCP

Gemini integrates MCP servers into its tool ecosystem.

The relevant responsibilities include:

- Server configuration.
- Connection management.
- Tool discovery.
- Tool registration.
- Policy evaluation.
- User-facing MCP inspection.

This architecture allows dynamically registered tools to participate in the same tool scheduling and confirmation flow used by built-in capabilities.

**Source evidence**

- `G/core/src/tools/`
- `G/core/src/policy/`
- `G/cli/src/config/settingsSchema.ts`
- `G/cli/src/ui/commands/`

### Slash commands

Representative command families include:

| Command | Purpose |
|---|---|
| `/help` | Discover commands and interaction behavior |
| `/model` | Select model configuration |
| `/theme` | Select the active visual theme |
| `/settings` | Inspect or modify settings |
| `/footer` | Configure footer information |
| `/memory` | Inspect project memory and instructions |
| `/mcp` | Inspect MCP integrations |
| `/compress` | Reduce conversation context |
| `/resume` | Access previous conversations |
| `/clear` | Clear the current conversation |

Command availability can depend on configuration and the current operating mode.

**Source evidence**

- `G/cli/src/ui/commands/`
- `G/cli/src/ui/commands/themeCommand.ts`
- `G/cli/src/ui/commands/footerCommand.tsx`

### Headless execution and JSON output

Gemini supports prompt-driven non-interactive execution and multiple output formats.

Representative forms include:

- `gemini -p "Review the current changes"`
- `gemini -p "Summarize this failure" --output-format json`
- `gemini -p "Investigate this test" --output-format stream-json`

The distinction between a final JSON result and a stream of JSON events is valuable for automation.

A batch integration can request one final object. An interactive supervisor can consume the event stream as work proceeds.

**Source evidence**

- `G/cli/src/nonInteractiveCli.ts`
- `G/cli/src/nonInteractiveCliAgentSession.ts`
- `G/cli/src/nonInteractiveCliCommands.ts`
- `G/cli/src/config/`

### Configuration

Gemini uses JSON settings, conventionally with user-level and project-level `settings.json` files under `.gemini`.

The configuration system covers:

- Model selection.
- Authentication.
- Context files.
- Tool settings.
- Policy and sandbox behavior.
- MCP servers.
- Themes and terminal presentation.
- Interaction preferences.

Its typed settings schema provides a useful model for configurable terminal applications.

**Source evidence**

- `G/cli/src/config/settingsSchema.ts`
- `G/cli/src/config/settings.ts`
- `G/core/src/config/`

---

# 2. Terminal UI deep-dive

## 2.1 Codex CLI

### Rendering architecture

Codex uses Rust terminal infrastructure centered on Ratatui and Crossterm.

Its UI is extensively decomposed into independently maintained rendering and interaction areas.

| Area | Responsibility |
|---|---|
| Chat widget | Conversation lifecycle and visible activity |
| History cells | Renderable transcript entries |
| Bottom pane | Composer, active controls, and approvals |
| Markdown renderer | Structured assistant text |
| Streaming controller | Incremental presentation |
| Diff renderer | Proposed and completed changes |
| Terminal layer | Rendering capabilities, sizing, and output |
| Pager | Expanded historical inspection |

**Source evidence**

- `C/tui/src/chatwidget.rs`
- `C/tui/src/history_cell/mod.rs`
- `C/tui/src/bottom_pane/`
- `C/tui/src/custom_terminal.rs`
- `C/tui/src/pager_overlay.rs`

### Layout

Codex's principal interaction pattern is a vertically organized conversation.

The layout prioritizes:

1. Historical interaction.
2. Current model or tool activity.
3. Pending authorization or selection.
4. A multiline composer.
5. Compact contextual information.

It maintains a strong visual distinction between completed work and the region that is still changing.

This is particularly effective for long-running code-generation sessions, where continuously repainting the entire historical transcript would be distracting.

### Transcript rendering

Codex represents historical entries as typed cells.

This supports different representations for:

- User input.
- Assistant messages.
- Shell execution.
- Tool activity.
- MCP activity.
- Changes to files.
- Agent collaboration.
- Session events.

Typed rendering is preferable to converting every event into a plain formatted string immediately. It allows the same underlying information to be displayed compactly, expanded, or reflowed.

**Source evidence**

- `C/tui/src/history_cell/mod.rs`
- `C/tui/src/history_cell/mcp.rs`
- `C/tui/src/multi_agents_history.rs`
- `C/tui/src/insert_history.rs`

### Markdown, syntax highlighting, and diffs

The source separates Markdown parsing and rendering from streaming management.

Code fences, headings, lists, inline emphasis, and other Markdown structures can receive distinct formatting. Syntax highlighting has its own theme selection path.

Diffs have separate model and rendering modules. That separation allows additions, deletions, context, and file-oriented information to be presented independently of ordinary assistant prose.

**Source evidence**

- `C/tui/src/markdown.rs`
- `C/tui/src/markdown_render.rs`
- `C/tui/src/markdown_stream.rs`
- `C/tui/src/markdown_text_merge.rs`
- `C/tui/src/diff_model.rs`
- `C/tui/src/diff_render.rs`
- `C/tui/src/theme_picker.rs`

### Streaming

Codex contains dedicated streaming machinery rather than delegating every partial response directly to terminal output.

The important pattern is incremental commitment:

- Completed content becomes stable history.
- Incomplete content remains mutable.
- New tokens update the current visible region.
- Completion finalizes the appropriate historical representation.

This reduces visual instability when Markdown structures are incomplete.

For example, an unfinished code fence or list should not cause the whole response to change formatting on every token.

**Source evidence**

- `C/tui/src/streaming/`
- `C/tui/src/markdown_stream.rs`
- `C/tui/src/markdown_text_merge.rs`
- `C/tui/src/insert_history.rs`

### Status and footer

Codex includes dedicated implementation for:

- Working-state indicators.
- Elapsed activity.
- Configurable status-line metrics.
- Context and usage information.
- Terminal title and program status integration.

The `/statusline` command exposes this as a user preference.

**Source evidence**

- `C/tui/src/status_indicator_widget.rs`
- `C/tui/src/statusline_metrics.rs`
- `C/tui/src/statusline_provider.rs`
- `C/tui/src/terminal_title.rs`
- `C/tui/src/terminal_program_status.rs`

### Approvals and dialogs

The bottom pane provides space for contextual authorization.

An approval can include the proposed command, change, or requested permission and the decisions available to the operator.

This keeps the operation being authorized close to the interaction that caused it.

Codex also has dedicated UI paths for model selection, themes, resumption, and extended transcript inspection.

**Source evidence**

- `C/tui/src/bottom_pane/approval_overlay.rs`
- `C/tui/src/bottom_pane/`
- `C/tui/src/resume_picker.rs`
- `C/tui/src/theme_picker.rs`
- `C/tui/src/pager_overlay.rs`

### Keybindings

The interaction model includes conventional terminal editing, history navigation, submission, interruption, cancellation, and selection controls.

Important patterns include:

- Enter to submit or select.
- Escape to back out of an active interaction.
- Arrow keys for selection and history.
- Ctrl+C for interruption or exit behavior appropriate to the current state.
- Keyboard access to expanded transcript and composer functionality.

Exact conditional bindings should be taken from the composer and active overlay implementation, particularly where terminal keyboard protocols differ.

**Source evidence**

- `C/tui/src/bottom_pane/chat_composer/`
- `C/tui/src/chatwidget.rs`
- `C/tui/src/app/`

### Welcome screen and motion

The supplied Codex checkout contains a distinctive **blossom welcome animation**.

The implementation comment specifies that:

- Onboarding presents a blossom animation.
- The animation ends in a full-color pose.
- Visible animation time pauses while the animation is hidden.
- Fresh conversations start in the settled state.
- A click can replay it.

The implementation is divided into geometry, lighting, paths, presentation policy, rendering, and sequence management.

This is a considerably more deliberate approach than repeatedly printing decorative characters.

Codex also has dedicated shimmer implementations for active status and summary activity.

| Effect | Implementation pattern |
|---|---|
| Blossom | Procedural geometry and sequenced rendering |
| Lighting | Separate lighting calculations |
| Shimmer | Time-dependent text styling |
| Working state | Dedicated status indicator |
| Reduced motion | Motion policy infrastructure |

I did not establish a general-purpose snowfall or star-particle system in the inspected Codex modules. The blossom and shimmer effects are the clearly evidenced animated treatments.

**Source evidence**

- `C/tui/src/empty_state_animation.rs`
- `C/tui/src/empty_state_animation/geometry.rs`
- `C/tui/src/empty_state_animation/lighting.rs`
- `C/tui/src/empty_state_animation/policy.rs`
- `C/tui/src/empty_state_animation/renderer.rs`
- `C/tui/src/empty_state_animation/sequence.rs`
- `C/tui/src/shimmer.rs`
- `C/tui/src/summary_shimmer.rs`
- `C/tui/src/motion.rs`
- `C/tui/src/onboarding/`

### Resize and small terminals

Codex includes explicit transcript reflow, custom terminal handling, and capability inspection.

The animation also has bounded geometry and presentation policy.

Useful design patterns include:

- Recalculate wrapping from terminal display width.
- Reflow history when necessary.
- Reserve space for the active composer.
- Reduce presentation complexity when constraints become tight.
- Keep active controls reachable.

**Source evidence**

- `C/tui/src/transcript_reflow.rs`
- `C/tui/src/custom_terminal.rs`
- `C/tui/src/terminal_capabilities.rs`
- `C/tui/src/terminal_size_telemetry.rs`
- `C/tui/src/empty_state_animation/policy.rs`

### Color, no-color, and Windows

Codex contains terminal palette and capability detection, syntax-theme infrastructure, and explicit diagnostic handling for `NO_COLOR`.

The inspected material does not establish that every individual visual treatment obeys `NO_COLOR` identically. That should be verified separately before claiming complete monochrome behavior.

Crossterm provides the underlying cross-platform terminal abstraction. Windows-specific execution isolation is separately implemented in core.

**Source evidence**

- `C/tui/src/color.rs`
- `C/tui/src/terminal_palette.rs`
- `C/tui/src/terminal_capabilities.rs`
- `C/tui/src/theme_picker.rs`
- `C/cli/src/doctor.rs`
- `C/core/src/windows_sandbox.rs`

### What FlakeLedger should learn

Adopt the following ideas:

- Typed historical entries.
- A small mutable execution region.
- Explicit transcript reflow.
- Dedicated diff rendering.
- Configurable status information.
- Motion that stops when hidden.
- An introduction that settles into a quiet working state.

---

## 2.2 Kimi CLI

### Rendering architecture

Kimi combines Python's Rich rendering ecosystem with prompt_toolkit-driven input.

Its shell has a dedicated visualization package containing specialized components for ongoing interaction.

| Component | Responsibility |
|---|---|
| `_blocks.py` | Renderable reasoning, content, and tool blocks |
| `_live_view.py` | Live presentation of changing output |
| `_approval_panel.py` | Authorization interactions |
| `_question_panel.py` | Structured questions |
| `_btw_panel.py` | Side-question presentation |
| `_input_router.py` | Route keyboard interaction |
| `_interactive.py` | Coordinate interactive visualization |

**Source evidence**

- `K/ui/shell/visualize/`
- `K/ui/shell/prompt.py`
- `K/ui/shell/console.py`

### Layout

Kimi uses a shell-oriented layout in which a conversation grows through terminal output while the prompt and active work remain accessible.

A typical interaction contains:

1. Welcome or session information.
2. Historical user and assistant activity.
3. Reasoning or composing activity.
4. Tool execution blocks.
5. Interactive approval or question panels.
6. Prompt and status information.

The source comments explicitly describe keeping spinners, content blocks, and tool calls visible during prompt interaction.

**Source evidence:** `K/ui/shell/prompt.py`, particularly the behavior documented around lines 1117 and 1776.

### Markdown and syntax highlighting

Kimi has its own Markdown rendering utilities built on Rich and markdown-it.

The source uses Rich's syntax facilities and resolves a configurable code theme.

The default code theme identifier includes `kimi-ansi`.

It also defines a neutral Markdown theme that suppresses many of Rich's default decorative styles while preserving useful distinctions such as links.

The result is an approach where ordinary assistant text can share the terminal's native appearance and code receives explicit syntax treatment.

**Source evidence**

- `K/ui/shell/console.py`
- `K/utils/rich/markdown.py`
- `K/utils/rich/syntax.py`
- `K/ui/shell/visualize/_blocks.py`

### Diff rendering

Kimi supports structured diff presentation.

The block implementation imports functionality for:

- Collecting diff hunks.
- Rendering a detailed diff panel.
- Rendering a summarized diff panel.

This is directly applicable to FlakeLedger, where a proposed test fix may need a concise summary in the main view and a detailed review on demand.

**Source evidence**

- `K/utils/rich/diff_render.py`
- `K/ui/shell/visualize/_blocks.py`

### Streaming

Kimi's incremental Markdown handling is one of the strongest patterns in the inspected source.

The block implementation includes a lazily initialized markdown-it parser for incremental token commitment.

It distinguishes:

- Stable content already committed.
- An uncommitted Markdown tail.
- Thinking and composing states.
- Optional exposure of streaming reasoning.
- Tool display blocks.

The UI can display a composing spinner over the part of the content still being formed.

This limits how much historical information must be repeatedly reformatted.

**Source evidence:** `K/ui/shell/visualize/_blocks.py`, particularly the incremental commitment and composing logic around lines 85–223.

### Status and footer

Kimi uses prompt_toolkit style and toolbar infrastructure.

The source includes:

- A dedicated theme definition for toolbar colors.
- Width-aware truncation using display-cell calculations.
- Prompt-mode-specific settings.
- Background task information.
- MCP status indicators.

**Source evidence**

- `K/ui/shell/prompt.py`
- `K/ui/theme.py`
- `K/ui/shell/task_browser.py`
- `K/ui/shell/mcp_status.py`

### Approvals and dialogs

Kimi has dedicated approval and question panels, with separate input-routing functionality.

This makes it possible to maintain a conversation while waiting for structured interaction.

The approval system supports authorizing once, authorizing for the session, and rejecting with feedback.

Additional interactive surfaces include:

- Session picker.
- Task browser.
- Setup and authentication.
- Side questions.
- MCP status.

**Source evidence**

- `K/ui/shell/visualize/_approval_panel.py`
- `K/ui/shell/visualize/_question_panel.py`
- `K/ui/shell/visualize/_btw_panel.py`
- `K/ui/shell/session_picker.py`
- `K/ui/shell/task_browser.py`
- `K/ui/shell/setup.py`

### Keybindings

Kimi's prompt is extensively customized.

A directly verified example is **Ctrl+X**, which toggles the current prompt mode.

The implementation checks whether another active prompt delegate owns input before changing modes.

Ctrl+C also has conditional handling while a prompt is running.

This is an important pattern for avoiding conflicts between:

- Text entry.
- A currently executing agent.
- An approval dialog.
- A selection list.
- A background task viewer.

**Source evidence**

- `K/ui/shell/prompt.py`, around lines 1287–1296 and 1412–1417.
- `K/ui/shell/keyboard.py`
- `K/ui/shell/visualize/_input_router.py`

### Themes

Kimi defines centralized terminal color themes.

The inspected code explicitly contains:

- `dark`
- `light`

It also provides separate style construction for task browsing, prompt rendering, and toolbar colors.

A centralized theme registry avoids scattering raw terminal colors throughout the application.

**Source evidence:** `K/ui/theme.py`

### Welcome screen

The shell contains a textual logo and a welcome message.

The welcome implementation builds a Rich table combining the logo with a grouped heading and help information.

The source also supports additional welcome information items.

This is a relatively compact, information-oriented introduction.

**Source evidence:** `K/ui/shell/__init__.py`, around lines 1473–1502.

### Loading animations

Kimi primarily uses Rich spinners and live refresh loops.

The inspected source establishes:

- A dots spinner for composing.
- A dots spinner for MCP connection status.
- Braille spinner frames.
- A refresh loop for side-question activity.

A benefit of this approach is that the motion is attached to an operation whose duration is unknown.

I did not establish a dedicated particle, snowfall, or procedural welcome animation in the inspected Kimi shell.

**Source evidence**

- `K/ui/shell/visualize/_blocks.py`
- `K/ui/shell/mcp_status.py`
- `K/ui/shell/__init__.py`, around lines 1173–1192.

### Resize and small terminals

Kimi uses terminal-width measurement and display-cell-aware truncation.

Its prompt implementation imports `get_cwidth`, which is important for wide Unicode characters.

The combination of Rich layout and prompt_toolkit means that ongoing output and editable input must be coordinated carefully.

The useful underlying pattern is to measure visible width and prioritize active work.

**Source evidence**

- `K/ui/shell/prompt.py`
- `K/ui/shell/visualize/_live_view.py`
- `K/ui/shell/visualize/_blocks.py`

### No-color and Windows

Kimi inherits terminal capability behavior from Rich and prompt_toolkit and has its own terminal styling configuration.

I did not verify complete application-wide `NO_COLOR` propagation across both rendering stacks.

Windows receives explicit attention in several places:

- A dedicated Windows keyboard listener.
- An extended-key mapping.
- Handling of UTF-16 surrogate issues originating in Windows clipboard data.

These are practical details that are easy to miss in Linux-first terminal applications.

**Source evidence**

- `K/ui/shell/keyboard.py`, around lines 207–286.
- `K/ui/shell/prompt.py`, around line 2056.
- `K/ui/shell/placeholders.py`
- `K/ui/shell/console.py`

### What FlakeLedger should learn

- Keep persistent evidence separate from model context.
- Use typed live blocks.
- Commit stable streaming content incrementally.
- Provide structured approval and question panels.
- Make background jobs independently inspectable.
- Pay attention to Windows clipboard and keyboard behavior.

---

## 2.3 Gemini CLI

### Rendering architecture

Gemini CLI uses a component-oriented React terminal interface.

A significant implementation detail is its dependency selection.

The inspected `G/cli/package.json` declares:

| Package | Declared version or resolution |
|---|---|
| `ink` | `npm:@jrichman/ink@6.6.9` |
| `react` | `19.2.4` |
| `ink-gradient` | `3.0.0` |
| `ink-spinner` | `5.0.0` |

Gemini therefore uses a pinned Ink fork in this checkout.

That matters when using Gemini as evidence for the capabilities of upstream Ink. Some behavior may depend on fork-specific changes or substantial application-level infrastructure.

### Layout

Gemini separates default and screen-reader layouts.

The default application is composed from components representing:

- Application header.
- Historical messages.
- Active streaming activity.
- Tool confirmations.
- Interactive input.
- Footer.
- Contextual dialogs.

A dedicated screen-reader layout demonstrates that accessibility can influence the entire rendering model.

**Source evidence**

- `G/cli/src/ui/layouts/DefaultAppLayout.tsx`
- `G/cli/src/ui/layouts/ScreenReaderAppLayout.tsx`
- `G/cli/src/ui/components/AppHeader.tsx`
- `G/cli/src/ui/components/InputPrompt.tsx`
- `G/cli/src/ui/components/Footer.tsx`

### Transcript rendering

Gemini uses history-item components to dispatch different message types to their corresponding renderers.

This supports specialized presentations for ordinary messages, tools, errors, confirmations, and changes.

React makes this structure approachable for TypeScript teams because each component can receive a typed representation of the relevant event.

**Source evidence**

- `G/cli/src/ui/components/HistoryItemDisplay.tsx`
- `G/cli/src/ui/components/messages/`
- `G/cli/src/ui/hooks/useGeminiStream.ts`

### Markdown, code, and diffs

Gemini has several distinct Markdown utilities.

The source supports:

- Structured Markdown display.
- Inline Markdown.
- Parsing utilities.
- Code colorization.
- Raw Markdown mode.
- Dedicated diff rendering.

The raw Markdown mode is particularly useful when fidelity to the original text matters.

For test-reliability work, a similar toggle could expose an original stack trace or unmodified test-runner output.

**Source evidence**

- `G/cli/src/ui/utils/MarkdownDisplay.tsx`
- `G/cli/src/ui/utils/InlineMarkdownRenderer.tsx`
- `G/cli/src/ui/utils/markdownParsingUtils.ts`
- `G/cli/src/ui/utils/CodeColorizer.ts`
- `G/cli/src/ui/components/RawMarkdownIndicator.tsx`
- `G/cli/src/ui/components/messages/DiffRenderer.tsx`

### Streaming

The Gemini interface has a dedicated stream-handling hook.

The hook receives agent events and updates visible UI state. History display, loading indication, and tool confirmation are separated into their own components.

The advantage is that a model token, a completed tool result, and a pending approval can each update the appropriate part of the interface.

The engineering risk is excessive React updates if every event triggers broad rerendering.

**Source evidence**

- `G/cli/src/ui/hooks/useGeminiStream.ts`
- `G/cli/src/ui/components/HistoryItemDisplay.tsx`
- `G/cli/src/ui/hooks/useLoadingIndicator.ts`
- `G/cli/src/ui/components/LoadingIndicator.tsx`

### Status and footer

Gemini has a configurable footer and dedicated configuration dialog.

This supports contextual information such as the selected environment, active model, or other runtime state according to the configured footer options.

The footer is separately manageable through `/footer`.

**Source evidence**

- `G/cli/src/ui/components/Footer.tsx`
- `G/cli/src/ui/components/FooterConfigDialog.tsx`
- `G/cli/src/ui/commands/footerCommand.tsx`

### Approvals and dialogs

Gemini's confirmation queue is a particularly relevant architectural feature.

Multiple tool requests can require decisions. A queue provides a predictable interaction order while preserving the pending operations.

The source also contains dedicated dialogs for theme selection, logout, rewind confirmation, and loop detection.

**Source evidence**

- `G/cli/src/ui/components/ToolConfirmationQueue.tsx`
- `G/cli/src/ui/components/messages/ToolConfirmationMessage.tsx`
- `G/cli/src/ui/components/ThemeDialog.tsx`
- `G/cli/src/ui/components/RewindConfirmation.tsx`
- `G/cli/src/ui/components/LoopDetectionConfirmation.tsx`

### Keybindings

Gemini centralizes keybinding definitions and supporting utilities.

That is a useful alternative to embedding every shortcut directly inside each React component.

Relevant interaction families include:

- Submission and multiline editing.
- Prompt history.
- Cancellation.
- Selection movement.
- Dialog confirmation.
- Mode changes.
- Shell-related interaction.

**Source evidence**

- `G/cli/src/ui/key/keyBindings.ts`
- `G/cli/src/ui/key/keybindingUtils.ts`
- `G/cli/src/ui/components/InputPrompt.tsx`

### Themes

Gemini has the most extensive visible theme system of the three inspected applications.

Its implementation includes semantic tokens, a theme manager, color utilities, and built-in theme families.

Examples present in the source tree include:

| Dark themes | Light themes |
|---|---|
| Default Dark | Default Light |
| Dracula | GitHub Light |
| GitHub Dark | Solarized Light |
| Tokyo Night | Xcode Light |
| Atom One Dark | Google Code Light |
| Ayu Dark | Ayu Light |
| ANSI Dark | ANSI Light |
| Holiday Dark | GitHub Light Colorblind |

The source also contains colorblind-oriented dark themes and a dedicated no-color theme.

Semantic tokens allow components to request a meaning such as warning or secondary text without depending on a fixed RGB value.

**Source evidence**

- `G/cli/src/ui/themes/semantic-tokens.ts`
- `G/cli/src/ui/themes/theme.ts`
- `G/cli/src/ui/themes/theme-manager.ts`
- `G/cli/src/ui/themes/color-utils.ts`
- `G/cli/src/ui/themes/builtin/`

### Welcome screen and branding

Gemini's header selects an ASCII logo based on available terminal width.

The implementation measures long and short logo variants and selects an appropriate presentation.

It applies a themed gradient and can display a version alongside the branding.

This is a practical example of an identity system that adapts to the available space.

**Source evidence**

- `G/cli/src/ui/components/Header.tsx`
- `G/cli/src/ui/components/AppHeader.tsx`
- `G/cli/src/ui/components/AsciiArt.ts`
- `G/cli/src/ui/components/ThemedGradient.tsx`

### Loading animations, gradients, and snowfall

Gemini has several distinct motion mechanisms.

#### Spinner

`CliSpinner.tsx` advances through a spinner's frame array.

#### Animated color

`GeminiSpinner.tsx` uses `tinygradient` and computes a current color from progress through brand colors.

This produces a time-varying color treatment.

#### Response loading

`GeminiRespondingSpinner.tsx` and `LoadingIndicator.tsx` provide response-specific activity presentation.

#### Snowfall

The inspected source contains a real `useSnowfall` hook.

It:

- Reads the active theme.
- References the Holiday theme.
- Examines conversation activity.
- Maintains snowflake state.
- Advances that state with a timed update.
- Overwrites selected logo positions with snow characters.

The header passes its selected ASCII title through this hook.

**Snowfall is a theme-specific treatment of the welcome artwork.** It should not be interpreted as a permanent effect across every Gemini conversation.

**Source evidence**

- `G/cli/src/ui/components/CliSpinner.tsx`
- `G/cli/src/ui/components/GeminiSpinner.tsx`
- `G/cli/src/ui/components/GeminiRespondingSpinner.tsx`
- `G/cli/src/ui/components/LoadingIndicator.tsx`
- `G/cli/src/ui/hooks/useSnowfall.ts`
- `G/cli/src/ui/themes/builtin/dark/holiday-dark.ts`
- `G/cli/src/ui/components/Header.tsx`

### Resize and small terminals

Gemini has terminal-size hooks and width-dependent component behavior.

The header chooses among different logo variants. Tool display has its own layout utilities.

The important lesson is that individual components can adapt according to their information priority.

A narrow terminal can retain meaningful status and eliminate low-priority decoration.

**Source evidence**

- `G/cli/src/ui/hooks/useTerminalSize.ts`
- `G/cli/src/ui/components/Header.tsx`
- `G/cli/src/ui/utils/toolLayoutUtils.ts`
- `G/cli/src/ui/layouts/DefaultAppLayout.tsx`

### No-color and Windows

Gemini includes a dedicated no-color theme and environment-aware theme management.

Windows-specific handling appears in clipboard, editor, shell completion, input, and suspension facilities.

The screen-reader layout provides an additional accessibility path.

**Source evidence**

- `G/cli/src/ui/themes/builtin/no-color.ts`
- `G/cli/src/ui/themes/theme-manager.ts`
- `G/cli/src/ui/utils/clipboardUtils.ts`
- `G/cli/src/ui/utils/editorUtils.ts`
- `G/cli/src/ui/hooks/useShellCompletion.ts`
- `G/cli/src/ui/hooks/useSuspend.ts`
- `G/cli/src/ui/layouts/ScreenReaderAppLayout.tsx`

### What FlakeLedger should learn

- Use semantic colors.
- Make layout components independently responsive.
- Centralize shortcuts.
- Support queued confirmations.
- Provide a dedicated accessibility presentation.
- Keep decorative animation conditional.
- Treat upstream Ink and Gemini's customized Ink environment as distinct engineering choices.

---

# 3. Cross-agent capability comparison

The table describes representative capabilities in the supplied source trees. “Conditional” indicates dependence on configuration, provider, runtime, or feature availability.

| # | Feature | Codex | Kimi | Gemini | Note |
|---:|---|---|---|---|---|
| 1 | Primary language | Rust | Python | TypeScript | Different runtime tradeoffs |
| 2 | Terminal framework | Ratatui/Crossterm | Rich/prompt_toolkit | React/Ink fork | Gemini is closest to FlakeLedger's stack |
| 3 | Separate agent core | Yes | Yes | Yes | Strong shared pattern |
| 4 | Multi-turn execution | Yes | Yes | Yes | Session survives individual turns |
| 5 | Streaming responses | Yes | Yes | Yes | All support incremental display |
| 6 | Typed tool requests | Yes | Yes | Yes | Enables specialized rendering |
| 7 | Dedicated file read | Shell-led | `ReadFile` | `read_file` | Different tool granularity |
| 8 | Multiple-file reading | Shell | Repeated reads/tools | `read_many_files` | Gemini has an explicit tool |
| 9 | Media reading | `view_image` | `ReadMediaFile` | Conditional file/media support | Model-dependent |
| 10 | Directory listing | Shell | Glob/shell | `list_directory` | Dedicated API varies |
| 11 | Glob | Shell | `Glob` | `glob` | Path matching |
| 12 | Content search | Shell/`rg` | `Grep` | `grep_search` | Search semantics differ |
| 13 | File creation | Patch/shell | `WriteFile` | `write_file` | Structured writes are reviewable |
| 14 | Targeted editing | `apply_patch` | `StrReplaceFile` | `replace` | Different matching strategies |
| 15 | Dedicated patch tool | Yes | Not in default list | Not in base list | Codex has explicit patch semantics |
| 16 | Shell execution | `exec_command` | `Shell` | `run_shell_command` | Common denominator |
| 17 | Ongoing command sessions | `write_stdin` | Background task tools | Background execution support | Process lifecycle matters |
| 18 | Background task listing | Execution-dependent | `TaskList` | Implementation-dependent | Kimi makes this explicit |
| 19 | Background output retrieval | `write_stdin` | `TaskOutput` | Execution-dependent | Useful for test supervision |
| 20 | Background task stopping | Execution controls | `TaskStop` | Execution controls | Cancellation semantics differ |
| 21 | Explicit planning | `update_plan` | `SetTodoList` | `write_todos` | Progress is structured |
| 22 | Planning mode | Supported | Enter/exit tools | Plan approval mode and tools | Enforcement differs |
| 23 | Structured user questions | Supported | `AskUserQuestion` | `ask_user` | Useful for bounded decisions |
| 24 | Subagents | Multi-agent handlers | YAML roles | Agent scheduler | Availability varies |
| 25 | Web search | Provider tool | `SearchWeb` | `google_web_search` | Provider-dependent |
| 26 | Web retrieval | Integration-dependent | `FetchURL` | `web_fetch` | Separate from search |
| 27 | MCP tools | Yes | Yes | Yes | Interoperability baseline |
| 28 | MCP authentication | Supported | OAuth module | Supported integration | Server-dependent |
| 29 | MCP resource discovery | Explicit tools | Integration-dependent | Integration-dependent | Codex has identifiable handlers |
| 30 | Dynamic capabilities | Dynamic/plugin tools | Agent toolset | Extensions/tool registry | Useful for optional integrations |
| 31 | OS-level sandbox | Dedicated implementation | Equivalent default unverified | Configurable external sandbox | Important security distinction |
| 32 | Workspace-scoped execution | Explicit policies | Tool/approval dependent | Sandbox/policy dependent | Do not assume equivalence |
| 33 | One-time approval | Yes | Yes | Yes | Common interaction |
| 34 | Session-scoped authorization | Supported | Explicit response | Policy-dependent | Scope must remain visible |
| 35 | Automatic approval | Configurable | `--yolo` | YOLO mode | Separate from isolation |
| 36 | Automatic edit mode | Policy-dependent | Action-dependent | `autoEdit` | Gemini exposes a dedicated mode |
| 37 | Approval feedback | Supported workflows | Explicit feedback | Confirmation-dependent | Useful for correcting requests |
| 38 | Persisted conversation | Rollouts | Context and Wire | Chat recording | All support continuity |
| 39 | JSONL persistence | Yes | Yes | Yes | Appropriate for incremental records |
| 40 | Separate model context and UI events | Distinct runtime representations | Explicit files | Recording and compression modules | Kimi is especially clear |
| 41 | Session resume | Yes | Yes | Yes | Long-running investigations benefit |
| 42 | Session selection | Picker | Picker | Session UI | Search and filtering matter |
| 43 | Session forking | Supported | Dedicated module | Session-dependent | Check exact semantics before integrating |
| 44 | Context compaction | Extensive | Dedicated compactor | Compression service | Preserve authoritative evidence separately |
| 45 | Manual context compression | `/compact` | Runtime command support | `/compress` | Exact names differ |
| 46 | Primary project instructions | `AGENTS.md` | `AGENTS.md` | `GEMINI.md` | Different defaults |
| 47 | Additional instruction file | `AGENTS.override.md` | `.kimi/AGENTS.md` | Configurable context names | Hierarchical loading |
| 48 | User configuration | TOML | TOML/JSON | JSON | Standard locations differ |
| 49 | Separate agent specification | Runtime configuration | YAML | Agent configuration | Kimi is particularly explicit |
| 50 | Slash commands | Registry | Shell/Soul registries | Command modules | Discoverability |
| 51 | Headless execution | `exec` | `--print` | `-p` | All useful for subprocess integration |
| 52 | Streaming machine output | `--json` | `stream-json` | `stream-json` | Event schemas differ |
| 53 | Single JSON result mode | Structured output options | Final-message options | `json` | Do not assume interchangeable schemas |
| 54 | Streaming structured input | Interface-dependent | Explicit `stream-json` | Interface-dependent | Helpful for embedding |
| 55 | Markdown display | Dedicated renderer | Rich Markdown | React Markdown components | All support rich transcripts |
| 56 | Syntax highlighting | Theme-aware | Rich/Pygments | Code colorizer | Performance should be budgeted |
| 57 | Diff presentation | Dedicated model/renderer | Hunk and summary panels | Diff component | Essential for patch review |
| 58 | Streaming Markdown stability | Dedicated stream modules | Incremental commitment | Stream/UI components | Kimi exposes the mechanism clearly |
| 59 | Typed history entries | History cells | Display blocks | History item components | Recommended for FlakeLedger |
| 60 | Working indicator | Status widget | Rich spinners | Spinner components | Use only during active work |
| 61 | Shimmer treatment | Dedicated modules | Not established | Animated color treatments | Different visual mechanisms |
| 62 | Gradient branding | Lighting/palette treatment | Not established | Themed gradient | Gemini explicitly supports gradients |
| 63 | Procedural welcome animation | Blossom | Static logo | Conditional snowfall | Distinct implementations |
| 64 | Snow particles | Not established | Not established | Holiday theme | Avoid copying branding effects |
| 65 | Status customization | `/statusline` | Toolbar settings | `/footer` | Information priority matters |
| 66 | Approval-specific UI | Overlay | Panel | Confirmation queue | All separate decisions from prose |
| 67 | Centralized theme handling | Palette and syntax themes | Dark/light registry | Semantic tokens | Gemini provides the widest selection |
| 68 | Dedicated monochrome theme | Complete behavior unverified | Framework-dependent | Explicit | Require semantic symbols regardless |
| 69 | Reduced-motion infrastructure | Explicit motion module | Limited evidence | Effect-specific controls | FlakeLedger should define one global policy |
| 70 | Responsive width handling | Reflow and capabilities | Display-cell measurement | Terminal-size hook | Three distinct strategies |
| 71 | Screen-reader layout | Accessibility behavior varies | Framework-dependent | Dedicated layout | Gemini is a useful reference |
| 72 | Windows-specific handling | Terminal and sandbox paths | Keyboard and clipboard paths | Clipboard/editor/input paths | Must be tested independently |
| 73 | Original output inspection | Pager/history | Replay and blocks | Raw Markdown mode | Critical for diagnostic evidence |
| 74 | Configuration schema | JSON schema | Typed configuration | Typed settings schema | Supports validation |
| 75 | Runtime/UI separation | Strong | Strong through Wire | Strong through core package | The most important shared pattern |

---

# 4. FlakeLedger design brief

## 4.1 Existing product and architectural constraints

The existing FlakeLedger README describes the product as a system that finds intermittent tests, requests fixes from Tirion, and provides reviewers with replay evidence.

Its most important principle is:

> Models propose; code and execution decide.

That principle should determine the terminal's visual hierarchy.

The existing workflow includes:

| Stage | Existing responsibility | Relevant source |
|---|---|---|
| Hunter | Record seed, test order, and outcome | `F/src/runner.ts` |
| Classification | Decide whether evidence establishes a flake | `F/src/classify.ts` |
| Fixer | Request a candidate patch through the configured agent | `F/src/fixer.ts` |
| Guards | Reject inappropriate changes | `F/src/guards.ts` |
| Verifier | Reproduce the base failure and replay candidate seeds | `F/src/verifier.ts` |
| Publisher | Manage publication intent and effects | `F/src/publisher.ts` |
| Reporter | Generate evidence-based summaries | `F/src/reporter.ts` |
| Ledger | Store and verify authoritative records | `F/src/ledger.ts` |
| Receipt | Identify verification evidence | `F/src/receipt.ts` |

The README reports an official unattended run of **71,098 attempts over 6 hours and 25 minutes**.

That is a significant design constraint. A TUI that creates an independent visible component for every attempt will eventually become expensive and difficult to navigate.

The interface should support:

- Several hours of unattended operation.
- Tens of thousands of attempt records.
- Multiple candidate fixes.
- Long stretches without model activity.
- Recovery after interruption.
- Review of completed runs.
- Machine-readable output without terminal dependencies.

**Source evidence**

- `F/README.md`
- `F/src/shift.ts`
- `F/src/ledger.ts`
- `F/src/receipt.ts`
- `F/src/verify-run.ts`
- `F/src/run-lock.ts`
- `F/src/run-data.ts`
- `F/src/report.ts`

## 4.2 Original visual concept — The verification desk

FlakeLedger should feel like an instrument for inspecting test reliability.

The distinguishing visual language should come from three objects:

1. **Attempt marks** showing what actually happened.
2. **Replay tracks** showing how a candidate was verified.
3. **Receipt records** showing the evidence a reviewer can inspect later.

The visual identity should be quiet enough to leave open throughout an overnight run.

### Design principles

- Evidence occupies the primary region.
- Current activity is always identifiable.
- Failed checks remain visible after subsequent progress.
- Every verdict has a path to its underlying records.
- Model-generated explanations are visibly labeled.
- Selection and live execution remain independent.
- Color supplements symbols and labels.
- The interface remains useful without animation.

## 4.3 Proposed main layout

The following is an illustrative wireframe. Its counts and identifiers are fictional.

```text
 FlakeLedger  /  shift 018                         02:14:36  RUNNING
 main · 8c42e19                              local · publish off
 ───────────────────────────────────────────────────────────────────

  ATTEMPTS       FLAKY       PATCHED      VERIFIED       BLOCKED
    18,420          7            4             3              1

  Test                                      Recent attempts    State
  ───────────────────────────────────────────────────────────────────
  > clock advances after retry             ···×······×·····    REPLAY
    worker releases its lock               ················    PASS
    queue drains in order                  ·×····×·········    DETECTED
    cache expires at boundary              ···············!    ERROR
    reconnect restores session             ················    PASS

  ── clock advances after retry ─────────────────────────────────────

  Base reproduction    [####]             4/4 reproduced
  Failing seeds        [########----]     8/12 passed
  Fresh seeds          [------------]     0/24 pending

  Candidate  67be42a       Guards  PASS       Ledger  VALID
  Latest     Seed 18427 passed in 316 ms

 ───────────────────────────────────────────────────────────────────
 [Enter] Evidence   [D] Diff   [R] Receipts   [/] Find   [?] Help
```

### Main layout regions

| Region | Purpose | Behavior |
|---|---|---|
| Identity line | Repository, run, elapsed time | Always available |
| Policy line | Execution target and publication status | Always visible when effects are possible |
| Summary | Aggregate counts | Updated from ledger projection |
| Test list | Flakes, current work, and infrastructure errors | Scrollable and filterable |
| Attempt history | Recent observed outcomes | Bounded-width visualization |
| Inspector | Selected test or candidate | Changes with selection |
| Activity line | Most recent meaningful event | Updated without transcript flooding |
| Shortcut footer | Context-sensitive actions | Changes according to active view |

The design avoids a large permanent logo, a giant chat composer, and repeated bordered cards. The principal elements are aligned text, restrained separators, and evidence.

## 4.4 Responsive layouts

### Wide terminals — 120 columns and above

Use a two-column arrangement.

```text
 Tests and attempt history          Selected evidence
 ─────────────────────────────      ─────────────────────────────
 Selected test                      Base reproduction
 Other candidates                   Guard results
 Infrastructure failures            Failing-seed replay
                                    Fresh-seed replay
                                    Receipt information
```

The selected test remains visible while its evidence is inspected.

### Standard terminals — 80–119 columns

Use the stacked main layout with the current selection's inspector below the test list.

### Compact terminals — 55–79 columns

Collapse secondary metrics into a single line.

```text
 FlakeLedger  02:14:36  RUNNING
 18420 attempts · 7 flaky · 3 verified

 > clock advances        ·×···×··  REPLAY
   queue drains          ···×····  FLAKY
   cache expires         ·······!  ERROR

 Failing seeds     8/12
 Fresh seeds       0/24
 Guards            PASS

 Enter inspect   / find   ? help
```

### Very small terminals

Below approximately 55 columns or 12 usable rows, present a compact status view.

```text
 FlakeLedger · RUNNING
 18,420 attempts
 7 flaky · 3 verified

 clock advances
 Replay 8/12

 ! 1 runner error
 ? help
```

These thresholds are proposed starting points and should be validated against real terminal screenshots.

### Non-interactive terminals

For redirected output or non-TTY execution:

- Disable cursor movement.
- Disable animated rendering.
- Avoid alternate-screen operations.
- Output append-only summaries or JSONL.
- Preserve meaningful exit codes.

The TUI should never be a requirement for running a shift.

---

## 4.5 Visual identity and color system

### Recommended default themes

**Dark theme:** Night Shift  
**Light theme:** Daybook

Both use a muted blue-green accent, warm diagnostic colors, and strong neutral typography. The scheme is designed around the semantics of reliability evidence.

| Semantic token | Night Shift | Daybook | Purpose |
|---|---|---|---|
| `canvas` | `#101619` | `#F7F8F6` | Optional application background |
| `surface` | `#172126` | `#EDF1EF` | Selected or contextual region |
| `surfaceRaised` | `#203036` | `#E1E9E6` | Dialog selection |
| `textPrimary` | `#E6EEEF` | `#17282D` | Primary content |
| `textSecondary` | `#A7BAC0` | `#465E65` | Supporting information |
| `textMuted` | `#879DA5` | `#586E75` | Low-priority metadata |
| `rule` | `#34474F` | `#C3D0CD` | Separators |
| `accent` | `#72D6C1` | `#006C60` | Focus and active selection |
| `focus` | `#ABDFFF` | `#145C8D` | Keyboard focus |
| `running` | `#82C5FF` | `#175E96` | Current activity |
| `pass` | `#8BD6A1` | `#216B3A` | Observed successful result |
| `failure` | `#FF948B` | `#AC342F` | Observed test failure |
| `unstable` | `#F2C879` | `#885900` | Mixed evidence or suspected flake |
| `runnerError` | `#D8ACFF` | `#743E9D` | Infrastructure or runner error |
| `blocked` | `#FFB477` | `#93470F` | Guard or policy rejection |
| `receipt` | `#9CC9E8` | `#295C7C` | Evidence IDs and links |
| `proposed` | `#C0B4E9` | `#62518B` | Model-proposed information |
| `diffAdded` | `#91D6AA` | `#236A3C` | Added code |
| `diffRemoved` | `#FA9C94` | `#A43731` | Removed code |

These are proposed starting colors. Contrast combinations require validation against actual terminal backgrounds and both theme variants.

### Background policy

Use the user's terminal background by default.

Full RGB background fills should be optional because terminal users frequently choose transparent backgrounds, customized palettes, and accessibility themes.

### Color capability fallback

| Environment | Rendering policy |
|---|---|
| True color | Use semantic RGB tokens |
| 256 colors | Map tokens to suitable palette entries |
| 16 colors | Use basic semantic ANSI colors |
| `NO_COLOR` | Suppress color and decorative animation |
| `TERM=dumb` | Plain text with no cursor-dependent interface |
| Non-TTY | Append-only text or structured output |

### Accessible symbols

| Meaning | Unicode | ASCII fallback |
|---|---|---|
| Pass | `·` | `.` |
| Test failure | `×` | `x` |
| Runner error | `!` | `!` |
| Pending | `○` | `o` |
| Active | `▶` | `>` |
| Verified | `✓` | `OK` |
| Blocked | `■` | `#` |
| Unknown | `?` | `?` |

Do not encode pass and failure entirely through green and red.

A screen-reader view should expand compact symbols into words.

---

## 4.6 Live attempt visualization

### Attempt history

For each test, display a bounded recent history.

```text
 checkout reconnect    ·····×·····×···········
 clock boundary        ···×··×··········×·····
 lock recovery         ······················!
```

Each mark represents an observed execution when space permits.

### Outcome semantics

| Mark | Meaning |
|---|---|
| `·` | Test passed |
| `×` | Test failed |
| `!` | Runner or infrastructure error |
| `?` | Incomplete or unavailable outcome |
| Blank | No recorded attempt |

There should be a visible distinction between a failing assertion and a test infrastructure failure.

The existing README explicitly states that a runner error alone does not establish a flake.

**Source evidence**

- `F/README.md`
- `F/src/classify.ts`
- `F/src/runner.ts`

### Historical compression

At larger scales, switch from individual attempt marks to time or count buckets.

For example:

- Latest 32 attempts.
- Last 500 attempts grouped into 50 buckets.
- Entire shift grouped into 60 intervals.

Each bucket should retain counts for:

- Passed attempts.
- Failed attempts.
- Runner errors.
- Incomplete attempts.

A bucket containing one failure among many passes must remain visibly distinguishable from an all-pass bucket.

The legend should indicate whether the display represents individual attempts or aggregated buckets.

### Selection behavior

Selecting a test should expose:

- Test identifier.
- Current classification.
- Number of observations.
- Number of test failures.
- Number of infrastructure failures.
- First and most recent failure.
- Seed and order of the selected attempt.
- Commit identifier.
- Relevant output and trace.

Selection should remain stable as other tests update. A live dashboard that constantly reorders the focused row is difficult to operate.

---

## 4.7 Verification visualization

The verifier is FlakeLedger's strongest product differentiator.

It deserves more visual prominence than model-thinking indicators or conversational output.

### Dedicated verification view

```text
 VERIFY  clock advances after retry
 ─────────────────────────────────────────────────────────────

 Base       8c42e19
 Candidate  67be42a

 1  Patch guards                                PASS
    Allowed paths · change size · policy

 2  Original failure on base                    REPRODUCED
    Seed 18427   FAIL
    Seed 29204   FAIL
    Seed 41802   FAIL

 3  Previously failing seeds                    3/3 PASS
    [############################]

 4  Fresh seeds                                 14/24
    [################------------]

    Latest     10482 · PASS · 316 ms
    Remaining  10

 Verdict    PENDING
```

### Important semantic constraints

A correct display must distinguish:

1. A test failing on the base commit.
2. A previously failing test passing on the candidate.
3. A fresh test passing on the candidate.
4. A runner error.
5. A skipped or unavailable result.
6. A guard preventing verification.

A failed test on the base can be positive evidence that an original failure was successfully reproduced.

The UI should use the label `REPRODUCED` for that verification step, while retaining `FAIL` as the underlying test outcome.

### Progress bars

Use determinate progress only when the denominator is known.

| Operation | Presentation |
|---|---|
| Known replay seeds | Numeric fraction and progress track |
| Unknown test discovery | Count and active label |
| Waiting for model response | Quiet activity indicator |
| Running an individual test | Elapsed duration |
| Waiting for authorization | Static decision panel |
| Waiting for external CI | Last observed state and last update time |

A completed progress bar must never substitute for the verifier's actual verdict.

**Source evidence**

- `F/src/verifier.ts`
- `F/src/guards.ts`
- `F/src/receipt.ts`
- `F/src/classify.ts`

---

## 4.8 Ledger and receipt visualization

The inspected FlakeLedger source shows two related concepts.

### Existing ledger integrity

`F/src/ledger.ts` contains:

- Canonical JSON handling.
- SHA-256 hashing.
- `verifyChain`.
- Invalid JSON handling.
- Ledger loading and recovery.
- Run and effect keys.

### Existing receipt identity

`F/src/receipt.ts` constructs a receipt identifier using a hash of selected values, including:

- Run identifier.
- Task identifier.
- Candidate SHA.
- Failing seeds.
- Fresh seeds.

The receipt identifier and the ledger integrity chain serve different purposes.

A receipt ID alone does not establish that every execution artifact has been cryptographically authenticated.

### Proposed receipt inspector

```text
 RECEIPT  7a31d2bf…92c8
 ─────────────────────────────────────────────────────

 Run              shift-018
 Task             clock-retry-014
 Base             8c42e19
 Candidate        67be42a

 Guards           PASS
 Base reproduced  3/3
 Failing replay   3/3 PASS
 Fresh replay     24/24 PASS

 Ledger chain     VALID
 Checked records  18,420
 Last verified    03:25:14

 [E] Evidence  [D] Diff  [V] Verify again
```

The example values are illustrative.

### Chain visualization

A compact visual chain can represent evidence milestones.

```text
 Detected ── Patch ── Guards ── Base ── Replay ── Receipt
    ✓          ✓         ✓        ✓        ✓         ✓
```

If the integrity check fails:

```text
 Ledger integrity  INVALID
 First affected record  18,396
 Verification status    Untrusted
```

The UI must preserve the actual verification result and expose the underlying error.

Do not imply tamper-proof storage, trusted timestamps, independent signatures, or externally authenticated evidence unless those guarantees are separately implemented.

**Source evidence**

- `F/src/ledger.ts`
- `F/src/receipt.ts`
- `F/src/verify-run.ts`
- `F/src/run-data.ts`

---

## 4.9 Patch review and model activity

FlakeLedger's existing Fixer delegates candidate generation to a headless coding agent.

A terminal interface should preserve that boundary.

### Suggested patch inspector

```text
 CANDIDATE  67be42a                       PROPOSED BY TIRION
 ────────────────────────────────────────────────────────────

 2 files changed     +14  -6

 > src/clock.ts                               +10  -4
   test/clock.test.ts                          +4  -2

 Guard results
 ✓ Allowed files
 ✓ Patch size
 ✓ Protected configuration

 [Enter] Inspect file    [V] Verification    [Esc] Back
```

The exact guard labels should come from the available guard implementation.

### Model output policy

Model-generated information should be grouped under explicit headings.

- Proposed explanation.
- Proposed patch.
- Suggested root cause.
- Model activity.

Observed information should use separate labels.

- Observed failure.
- Executed seed.
- Guard result.
- Verification verdict.
- Published effect.

This prevents a persuasive model explanation from appearing to be an established test result.

**Source evidence**

- `F/src/fixer.ts`
- `F/src/omega/`
- `F/src/guards.ts`
- `F/src/verifier.ts`

---

## 4.10 Publishing and approvals

The existing README describes a publication state machine that includes:

`DETECTED → QUEUED → PATCHING → PATCHED → GUARD_OK → REPLAY_OK → PUSH_INTENT → PUSHED → PR_INTENT → PR_OPEN → SONAR_PENDING → READY_FOR_REVIEW`

The interface should display these states using readable labels while retaining the underlying state identifier in the evidence view.

### Example publication decision

```text
 PUBLISH CANDIDATE

 Repository    example/project
 Branch        flakeledger/clock-retry-014
 Candidate     67be42a
 Verification  PASS
 Destination   Draft pull request

 This action will push a branch and create a draft PR.

 > Review evidence
   Authorize this publication
   Cancel
```

### Recommended rules

- Display the repository and destination.
- Show the verified candidate SHA.
- Display the intended external effect.
- Preserve the current publication policy.
- Keep existing intent-ledger and recovery logic authoritative.
- Avoid triggering an effect merely because a corresponding component rendered.
- Never equate a UI confirmation with successful publication.

Where unattended publishing is already explicitly authorized, the TUI should reflect the configured policy without introducing a mandatory interactive gate.

**Source evidence**

- `F/src/publisher.ts`
- `F/src/effects.ts`
- `F/src/remote.ts`
- `F/src/sonar.ts`
- `F/src/run-lock.ts`

---

# 5. Motion and interaction design

## 5.1 Original motion language

FlakeLedger's motion should arise from recorded execution events.

The welcome experience can use an **attempt line** that resolves into a verification record.

```text
 FlakeLedger

 · · · × · · · × · ·
       └───────┘
       replay evidence
```

This visual is derived from FlakeLedger's domain and can be drawn with a few terminal cells.

### Recommended effects

| Effect | Trigger | Duration | Behavior |
|---|---|---:|---|
| Attempt arrival | New recorded result | 100–150 ms | New mark briefly receives emphasis |
| Replay progress | Seed completes | 80–150 ms | Advance the completed track |
| Active test | Test running | 120 ms/frame | Small changing indicator |
| Receipt completion | Receipt recorded | 200–300 ms | Brief emphasis on receipt ID |
| Guard failure | Rejection recorded | Immediate | Static blocked label |
| Welcome line | Explicit interactive startup | Up to 600 ms | Draw a short sequence of attempt marks |
| Waiting for external CI | Polling state | Slow or static | Display last update time |
| Background inactivity | No pending work | None | Stop timers |

### Avoid

- Continuous decorative snowfall.
- Persistent star or particle fields.
- Animated backgrounds.
- Flashing failure indicators.
- Simulated percentage progress.
- Animated elapsed-time digits unrelated to meaningful work.
- Replaying startup animation whenever a view changes.
- High-frequency updates that interfere with reading.

Gemini's snowfall and Codex's blossom provide evidence that terminal animation can be expressive. FlakeLedger has a different visual vocabulary available through its own execution records.

## 5.2 Reduced motion

Provide one centralized motion policy.

| Setting | Behavior |
|---|---|
| `auto` | Enable restrained motion when the environment supports it |
| `off` | Disable all time-driven decorative movement |
| `reduced` | Permit direct state updates and static progress |
| `full` | Enable the optional welcome and completion treatments |

Proposed CLI controls:

- `--motion=off`
- `--motion=reduced`
- `--motion=auto`
- `--motion=full`
- `--no-color`
- `--plain`

The application's default precedence should make an environment request for reduced motion or monochrome output effective without additional configuration.

Honor `NO_COLOR`, non-TTY operation, screen-reader mode, and an explicit FlakeLedger reduced-motion setting.

Node terminal applications cannot universally discover OS-level reduced-motion preferences across all terminal emulators. Expose an explicit override and document any supported environment integration.

## 5.3 Keybindings

Use a centralized action map.

| Key | Action |
|---|---|
| `↑` / `↓` | Select previous or next test |
| `j` / `k` | Alternative list navigation |
| `Enter` | Open selected evidence |
| `Esc` | Return to the previous view |
| `/` | Search or filter tests |
| `Tab` | Change active region |
| `Shift+Tab` | Move to the previous region |
| `D` | Inspect the candidate diff |
| `R` | Open receipts |
| `V` | Inspect verification |
| `L` | Open ledger details |
| `A` | Inspect attempt history |
| `E` | Inspect runner errors |
| `F` | Toggle follow-live mode |
| `?` | Show help |
| `Ctrl+C` | Interrupt according to the current execution contract |
| `Q` | Request exit from the dashboard |

Single-letter shortcuts should be inactive during text editing.

The distinction between leaving a dashboard and terminating a running shift must be explicit. An attached observer can disconnect safely when the execution architecture supports it. A foreground-owned shift requires a defined shutdown path.

## 5.4 Command palette

A small command palette can complement visible keyboard shortcuts.

Suggested commands:

| Command | Purpose |
|---|---|
| `/tests` | Browse observed tests |
| `/failures` | Filter observed failures |
| `/flakes` | Show classified flaky tests |
| `/errors` | Show infrastructure failures |
| `/replay` | Inspect replay evidence |
| `/diff` | Inspect candidate changes |
| `/receipts` | Browse receipts |
| `/ledger` | Inspect ledger integrity |
| `/runs` | Browse previous shifts |
| `/report` | Inspect report information |
| `/policy` | Display execution and publication policy |
| `/theme` | Select appearance |
| `/motion` | Set motion preference |
| `/help` | Show available commands |

Commands that execute work should be distinguishable from commands that merely inspect evidence.

---

# 6. Node 24 implementation options

## 6.1 Option A — Ink and React

### Architecture

Use TypeScript and React components rendered by Ink.

Suggested component boundaries:

- `RunHeader`
- `SummaryLine`
- `TestList`
- `AttemptStrip`
- `VerificationPanel`
- `ReceiptInspector`
- `PatchDiff`
- `ApprovalDialog`
- `StatusFooter`
- `CommandPalette`

The components should receive prepared view data from a separate application-state layer.

### Advantages

- Fits the existing TypeScript application.
- Familiar component composition.
- Declarative layout.
- Convenient state-based updates.
- Strong support for isolated component testing.
- Relatively straightforward onboarding for React developers.
- Suitable for dialogs, selections, filters, and responsive panels.

### Costs and risks

- Requires React and Ink.
- React reconciliation and terminal layout have runtime overhead.
- Dependency tree is larger than a minimal custom renderer.
- Large lists require explicit windowing.
- Streaming output needs batching.
- Terminal scrollback and alternate-screen behavior require careful handling.
- Gemini's pinned fork demonstrates that sophisticated applications may eventually need framework-specific work.

### Windows Terminal

Ink is a reasonable candidate for modern Windows Terminal and PowerShell environments.

The implementation should be validated for:

- ConPTY-backed execution.
- Raw input.
- Ctrl+C behavior.
- Resizing.
- Unicode width.
- Clipboard paste.
- Terminal restoration.
- Redirected output.

### Testability

Strong.

Use component snapshots, deterministic input simulation, fake time, and separately tested pure state projections.

**Overall assessment:** Best starting point for FlakeLedger.

---

## 6.2 Option B — A small custom ANSI renderer

### Architecture

Implement a fixed terminal screen representation.

Each visible cell contains:

- Grapheme or character.
- Display width.
- Foreground style.
- Background style.
- Text attributes.

Each frame produces a target screen. A diff compares it with the previous screen and emits only the necessary cursor movements and changed runs.

### Advantages

- Precise control over terminal output.
- Potentially small production dependency footprint.
- Predictable bounded screen memory.
- Efficient sparse updates when properly implemented.
- Direct control over alternate-screen behavior.
- Straightforward frame-level golden testing.
- Well suited to dense attempt histories.

### Costs and risks

The rendering algorithm is only one part of the engineering work.

A reliable implementation must also handle:

- Grapheme segmentation.
- Combining characters.
- East Asian wide characters.
- Emoji width inconsistencies.
- End-of-line wrapping.
- ANSI style transitions.
- Truncated cells.
- Raw keyboard decoding.
- Escape-sequence ambiguity.
- Bracketed paste.
- Focus events.
- Terminal resizing.
- Screen restoration after failure.
- Interrupt behavior.
- Output backpressure.
- Windows terminal differences.
- Accessibility alternatives.

A custom renderer may need a small Unicode-width dependency even if it otherwise uses only Node built-ins.

### Windows Terminal

Modern Windows Terminal can support ANSI cursor positioning and styling, but compatibility becomes the application's responsibility.

Extra care is needed when raw input is unavailable or the program runs under a terminal wrapper.

### Testability

Excellent for deterministic screen-buffer testing.

More expensive for real terminal interoperability testing.

**Overall assessment:** Attractive if profiling demonstrates that framework overhead or precision requirements justify owning a terminal renderer.

---

## 6.3 Option C — Other Node terminal libraries

The following assessment is an engineering comparison. Package versions, maintenance status, native binary availability, and Node 24 compatibility were not independently verified against external registries.

| Library family | Strength | Main concern for FlakeLedger |
|---|---|---|
| Blessed / Neo-blessed | Traditional widgets, lists, windows, and input | Maintenance, typing, and compatibility require evaluation |
| Terminal-kit | Extensive low-level terminal capabilities | More imperative application structure |
| OpenTUI | High-performance terminal rendering and layout | Native/runtime distribution and Node 24 compatibility need validation |
| React-based Ink alternatives | Familiar component model | Smaller ecosystems or different runtime assumptions |
| Clack prompts | Polished setup and guided prompts | Insufficient alone for a continuously updating dashboard |
| Chalk / picocolors | Lightweight semantic color formatting | Requires a separate layout and interaction system |
| Ora / cli-spinners | Simple activity indication | Does not solve screen management or dashboards |

A lightweight prompt library can supplement an application for onboarding. It does not replace a dashboard renderer.

## 6.4 Decision matrix

Scores are engineering judgments on a five-point scale. Higher is better.

| Criterion | Ink + React | Custom ANSI | Blessed family | Terminal-kit | OpenTUI |
|---|---:|---:|---:|---:|---:|
| TypeScript developer experience | 5 | 4 | 3 | 3 | 4 |
| Initial implementation speed | 5 | 2 | 4 | 3 | 4 |
| Dependency economy | 3 | 5 | 3 | 3 | 2 |
| Layout control | 4 | 5 | 4 | 4 | 5 |
| High-frequency update potential | 3 | 5 | 3 | 4 | 5 |
| Component testability | 5 | 4 | 3 | 3 | 4 |
| Deterministic frame testing | 4 | 5 | 3 | 4 | 4 |
| Windows implementation simplicity | 4 | 2 | 3 | 3 | 3 |
| Accessibility implementation | 4 | 2 | 3 | 3 | 3 |
| Long-term maintenance effort | 4 | 2 | 3 | 3 | 3 |
| Fit for existing FlakeLedger | 5 | 4 | 3 | 3 | 3 |
| **Total / 55** | **46** | **40** | **35** | **36** | **40** |

These scores do not represent measured benchmarks.

## 6.5 Dependency cost

| Option | Expected direct dependency profile | Ongoing engineering cost |
|---|---|---|
| Ink | `ink`, `react`, optional text-width and test utilities | Moderate |
| Custom ANSI | Node built-ins plus optional width/input helpers | High |
| Blessed family | Widget framework plus supporting types/utilities | Moderate |
| Terminal-kit | Terminal framework plus application-specific layout logic | Moderate to high |
| OpenTUI | Renderer and potentially platform-specific runtime dependencies | Requires distribution evaluation |
| Plain CLI | Existing Node output facilities | Low |

Exact installed sizes and transitive package counts require lockfile analysis or installation measurements, which were outside this read-only task.

## 6.6 Recommendation

**Choose upstream Ink and React for the first implementation.**

Keep the renderer replaceable by defining a small UI-facing state interface.

Use the following constraints:

1. The execution engine remains usable without React.
2. Import the TUI only when an interactive dashboard is requested.
3. Keep recorded evidence outside component state.
4. Render only visible test rows.
5. Batch high-volume event updates.
6. Avoid rendering complete ledger contents.
7. Provide plain and JSONL alternatives from the beginning.
8. Evaluate a custom renderer only after measuring actual bottlenecks.

There is no need to adopt Gemini's Ink fork automatically. Its source is evidence that a production-quality terminal application requires careful integration work.

---

# 7. Proposed implementation architecture

## 7.1 Separate execution from presentation

The existing FlakeLedger modules should retain their current execution responsibilities.

```text
 Existing FlakeLedger execution
 ─────────────────────────────────────────────────
 Hunter → Classifier → Fixer → Guards → Verifier
                                      → Publisher
                       │
                       ▼
                Existing ledger
                       │
                       ▼
             Read-only event adapter
                       │
                       ▼
          Deterministic state projection
              │          │          │
              ▼          ▼          ▼
          Ink TUI    Plain text    JSONL
```

The diagram describes a proposed interface around the existing application.

The TUI should not become responsible for deciding whether a test is flaky or a patch has been verified.

## 7.2 Suggested module organization

These are proposed files. None were created during this research.

| Proposed path | Responsibility |
|---|---|
| `src/ui/index.ts` | Interactive UI entry point |
| `src/ui/capabilities.ts` | TTY, color, Unicode, motion, and input capabilities |
| `src/ui/events.ts` | Typed UI-facing event definitions |
| `src/ui/project.ts` | Convert execution records to display state |
| `src/ui/store.ts` | Subscribe to projected state |
| `src/ui/selectors.ts` | Compute bounded visible information |
| `src/ui/theme.ts` | Semantic theme definitions |
| `src/ui/keys.ts` | Centralized keyboard actions |
| `src/ui/layout.ts` | Responsive layout selection |
| `src/ui/App.tsx` | Root application component |
| `src/ui/components/AttemptStrip.tsx` | Attempt visualization |
| `src/ui/components/TestList.tsx` | Windowed test selection |
| `src/ui/components/VerificationPanel.tsx` | Base and candidate replay status |
| `src/ui/components/ReceiptInspector.tsx` | Receipt evidence |
| `src/ui/components/PatchDiff.tsx` | Reviewable changes |
| `src/ui/components/ApprovalDialog.tsx` | External-effect authorization |
| `src/ui/plain.ts` | Append-only human output |
| `src/ui/jsonl.ts` | Machine-readable events |
| `src/ui/replay.ts` | Historical run browsing |

## 7.3 Event model

Define UI-facing events by adapting existing records and execution notifications.

Suggested event families:

| Event | Meaning |
|---|---|
| `run.started` | A shift began |
| `attempt.recorded` | A completed attempt was recorded |
| `test.classified` | Classification changed |
| `candidate.requested` | The Fixer requested a patch |
| `candidate.received` | A candidate was returned |
| `guard.completed` | A guard produced a result |
| `base.reproduced` | Original failure reproduction was observed |
| `replay.started` | Replay began |
| `replay.result` | An individual replay completed |
| `verification.completed` | The verifier produced a verdict |
| `receipt.created` | Receipt information became available |
| `publication.intent` | An external effect was recorded as intended |
| `publication.completed` | An external effect completed |
| `ledger.checked` | An integrity check completed |
| `run.completed` | The shift reached completion |

These names are proposals. Adapt them to the existing ledger schema instead of introducing duplicate authoritative records.

The event projection should preserve:

- Existing identifiers.
- Run association.
- Commit and candidate identity.
- Seed and order.
- Existing event ordering.
- Authoritative result.
- Timestamp when available.
- Links to original evidence.

Where an event is transient and has not been durably recorded, the interface should avoid presenting it as durable evidence.

## 7.4 Performance strategy

The official run cited in the README averaged approximately **3.1 attempts per second** over its full duration.

Burst throughput can be substantially higher than that average.

A reasonable first set of performance targets is:

| Metric | Proposed target |
|---|---|
| Normal dashboard refresh | 5–10 updates per second |
| Maximum motion refresh | 12 frames per second |
| Idle rendering | No periodic repaint except meaningful elapsed-time updates |
| Attempt history per visible row | 24–64 cells |
| Main-list rendering | Visible rows plus a small overscan |
| Input response | Below 100 ms under expected load |
| Event processing | Incremental updates |
| Full history | Retrieve on demand |
| Resize handling | Coalesce rapid consecutive resize notifications |

Additional guidance:

- Preserve all ledger events even when rendering is throttled.
- Keep per-test aggregate counters.
- Use bounded recent-history buffers.
- Load detailed records on demand.
- Avoid reparsing the complete ledger for every frame.
- Avoid recalculating all test classifications in React.
- Separate terminal rendering time from execution timing measurements.

The dashboard must not materially perturb the intermittent behavior it is trying to observe.

## 7.5 Headless and machine output

Suggested CLI extensions:

| Invocation | Intended behavior |
|---|---|
| `flakeledger watch` | Open a live observer for an available run |
| `flakeledger watch --run <id>` | Inspect a specific run |
| `flakeledger watch --plain` | Append-only human-readable updates |
| `flakeledger watch --jsonl` | Structured event stream |
| `flakeledger watch --motion=off` | Static interactive rendering |
| `flakeledger watch --no-color` | Monochrome presentation |
| `flakeledger receipts` | Browse available receipt information |
| `flakeledger inspect <id>` | Open a specific evidence record |

These invocations are design proposals. The existing CLI contract should be checked before adding them.

Machine-readable output should:

- Use stdout exclusively for the requested data format.
- Keep human diagnostics on stderr.
- Avoid ANSI styling in structured output.
- Include a schema version.
- Preserve stable identifiers.
- Support incremental processing.
- Make terminal failures independent of execution verdicts.

## 7.6 Windows Terminal requirements

FlakeLedger's development environment makes Windows support a first-release concern.

The implementation should cover:

1. Windows Terminal with PowerShell 7.
2. Windows PowerShell 5.1.
3. Command Prompt.
4. VS Code integrated terminal.
5. A redirected pipe.
6. A noninteractive CI environment.
7. WSL terminal sessions where available.

Specific checks:

- Detect `stdin.isTTY` and `stdout.isTTY` independently.
- Avoid entering raw mode where unsupported.
- Handle Ctrl+C explicitly.
- Restore the cursor after normal exits and recoverable errors.
- Handle terminal resizing during input and during replay.
- Avoid assuming every glyph has width one.
- Test paths containing spaces.
- Display Windows paths without accidental escape interpretation.
- Preserve Unicode clipboard text.
- Avoid parsing ANSI escape sequences from untrusted test output as UI commands.

The clipboard handling in Kimi and editor and shell handling in Gemini provide useful examples of platform-specific concerns.

## 7.7 Terminal output safety

FlakeLedger processes test names, error messages, repository paths, subprocess logs, and model-generated text.

These should be treated as untrusted display data.

The renderer should prevent embedded terminal controls from unexpectedly:

- Moving the cursor.
- Clearing the screen.
- Changing the terminal title.
- Creating arbitrary hyperlinks.
- Writing to the clipboard.
- Overwriting previously displayed evidence.

Display sanitization should preserve the underlying evidence according to the application's existing storage and secret-handling rules.

The existing `scrub` functionality in `F/src/ledger.ts` is relevant, although secret redaction and terminal-control sanitization are separate responsibilities.

## 7.8 Test strategy

### Pure projection tests

Verify that the interface produces the correct display state for:

- All-pass history.
- Genuine mixed pass/failure history.
- Runner errors without test failures.
- Reproduced base failure.
- Candidate replay failure.
- Fresh-seed failure.
- Guard rejection.
- Interrupted shift.
- Duplicate or replayed records.
- Invalid ledger chain.
- Incomplete publication intent.
- Completed publication.

### Layout snapshots

Capture deterministic frames at several dimensions.

| Columns | Rows | Scenario |
|---:|---:|---|
| 40 | 10 | Minimal status |
| 60 | 16 | Compact mode |
| 80 | 24 | Standard terminal |
| 100 | 30 | Extended detail |
| 120 | 35 | Wide split layout |
| 180 | 50 | Large monitor |

Repeat for:

- Dark theme.
- Light theme.
- No color.
- ASCII-only symbols.
- Reduced motion.
- Long test identifiers.
- Wide Unicode text.

### Interaction tests

Test:

- Selection stability during incoming events.
- Search input.
- Approval dismissal.
- Confirmation queue behavior.
- Context-sensitive keyboard commands.
- Resize during a dialog.
- Ctrl+C during execution.
- Observer exit.
- Interrupted evidence replay.

### Performance and reliability tests

Use recorded or synthetic event fixtures corresponding to:

- 10,000 attempts.
- 71,098 attempts.
- 100,000 attempts.
- Rapid bursts of completion events.
- Large stack traces.
- Multiple concurrent candidates.
- A slow terminal output stream.

Assert that enabling the UI leaves classification and verification results unchanged.

---

# 8. Top 20 recommendations for FlakeLedger

Effort estimates are relative engineering estimates for the existing TypeScript project.

- **S:** Localized implementation, roughly one to two engineering days.
- **M:** Several coordinated components, roughly three to seven engineering days.
- **L:** Significant integration, lifecycle, or platform work, roughly one to three engineering weeks.

Actual effort depends on existing interfaces and automated test coverage.

| Rank | Recommendation | Inspiration | Effort | Expected benefit |
|---:|---|---|:---:|---|
| 1 | Build a deterministic read-only projection of existing ledger records | Kimi Wire, Codex events | M | Establishes one source for all UI views |
| 2 | Separate the execution engine from terminal presentation | All three | M | Preserves unattended execution and existing automation |
| 3 | Display base reproduction, failing-seed replay, and fresh-seed replay separately | FlakeLedger's verifier | M | Makes verification understandable and defensible |
| 4 | Clearly distinguish test failure, runner error, and verified reproduction | Existing classification semantics | S | Prevents misleading conclusions |
| 5 | Add a compact live attempt strip per test | Original FlakeLedger design | M | Exposes intermittent behavior at a glance |
| 6 | Provide plain and JSONL output alongside interactive rendering | Codex exec, Gemini headless | M | Supports CI, automation, and external supervisors |
| 7 | Build a receipt inspector with ledger-integrity information | Existing ledger and receipt implementation | M | Makes reviewer evidence directly accessible |
| 8 | Introduce semantic dark, light, and monochrome themes | Gemini | S | Improves consistency and accessibility |
| 9 | Window the test list and bound visible attempt history | Codex history management | M | Keeps long runs responsive |
| 10 | Provide a structured candidate diff with guard results | Codex and Kimi diff rendering | M | Improves patch review |
| 11 | Preserve existing run recovery and support historical browsing | Kimi sessions, Gemini recording | L | Makes overnight work inspectable after interruption |
| 12 | Implement responsive layouts and terminal-size handling | All three | M | Supports laptop windows and split terminals |
| 13 | Centralize keyboard actions and context-sensitive help | Gemini keybindings | S | Makes interaction predictable |
| 14 | Show publication policy and effect intent prominently | Codex approvals, existing publisher | M | Reduces accidental or misunderstood side effects |
| 15 | Keep model explanations visually separate from observed facts | FlakeLedger's core principle | S | Protects evidence credibility |
| 16 | Add a unified reduced-motion and no-color policy | Codex motion, Gemini themes | S | Supports quiet and accessible operation |
| 17 | Add a filterable task and test browser with stable selection | Kimi task browser | M | Improves investigation of large suites |
| 18 | Implement deterministic snapshot and event-replay tests | All three | M | Prevents terminal regressions without live model calls |
| 19 | Establish a Windows Terminal and redirected-output compatibility matrix | Kimi and Gemini platform handling | M | Reduces platform-specific reliability issues |
| 20 | Add a short event-driven attempt-line welcome treatment | Original FlakeLedger design | S | Gives the application a recognizable identity |

---

# 9. Recommended delivery sequence

## Phase 1 — Trustworthy observer

Build the read-only projection, bounded history, plain output, JSONL output, and basic Ink dashboard.

Include:

- Shift summary.
- Test list.
- Attempt history.
- Runner-error distinction.
- Verification progress.
- Terminal capability handling.

**Acceptance criterion:** Watching a run produces no difference in the recorded classification or verification results.

## Phase 2 — Evidence inspection

Add:

- Individual attempt details.
- Base reproduction evidence.
- Candidate diff.
- Guard results.
- Receipt inspector.
- Ledger-integrity status.
- Historical run browsing.

**Acceptance criterion:** A reviewer can trace a displayed verification verdict back to its recorded evidence.

## Phase 3 — Operational interaction

Add:

- Structured publication decisions where required.
- Task filtering.
- Contextual command palette.
- Session and run navigation.
- Windows-specific compatibility testing.
- Screen-reader presentation.

**Acceptance criterion:** Interactive actions preserve the existing authorization, run-lock, intent-ledger, and recovery contracts.

## Phase 4 — Visual refinement

Add:

- Final dark and light color calibration.
- Optional attempt-line introduction.
- Restrained progress transitions.
- Configurable footer.
- Performance profiling against long-run fixtures.

**Acceptance criterion:** The application remains comfortable and understandable during several hours of continuous execution, including with animation and color disabled.

---

# 10. Final recommendation

FlakeLedger should adopt **Codex's disciplined transcript and execution presentation, Kimi's separation of context and recorded interaction, and Gemini's component-based semantic theming**.

Its own identity should come from the reliability investigation itself.

The most valuable first screen is one that answers six questions immediately:

1. How many test attempts have been observed?
2. Which tests have demonstrated intermittent behavior?
3. Which original failures were reproduced?
4. Which candidate patches survived replay?
5. Which findings are blocked or affected by infrastructure errors?
6. Where is the evidence supporting each verdict?

Build that interface in TypeScript on Node 24 using Ink and React, with bounded rendering and a framework-independent state projection. Preserve the existing ledger, verifier, and publisher as the authorities for execution outcomes.

**The defining experience should be watching uncertain failures become reproducible, reviewable evidence.**