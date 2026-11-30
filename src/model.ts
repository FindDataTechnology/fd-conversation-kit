// Conversation model — the one description of a chat turn, shared by every
// host (web, mini-program, facet, 萬星 via the vendored kit).
//
// This file owns the block/turn TYPES. `store/chat-store.ts` imports them, so
// the WS reducer and any transport adapter (A2A, room) produce the same shape;
// hosts render from this model and never keep a second message format.
//
// Semantic blocks (ask / input_request / proposal / action / schedule /
// delegation) are represented as `tool` blocks whose `name` carries the
// server-side tool. `semanticKindOf` names that meaning for presentation
// decisions without adding kinds the renderer would have to duplicate.

export type Block =
  | { kind: "text"; text: string }
  | { kind: "thinking"; text: string; open: boolean }
  | {
      kind: "tool";
      id: string;
      name: string;
      args: unknown;
      state: "running" | "done" | "error";
      result?: unknown;
      partial?: unknown;
      open: boolean;
      connect?: { panel: string };
    }
  | { kind: "skill"; name: string; args?: string; open: boolean }
  | { kind: "command"; name: string; args?: string; message?: string; open: boolean }
  // `connect` (chat-connect-guidance): credential-shaped failures carry the
  // panel whose connect card repairs them; absent blocks render no CTA.
  | { kind: "error"; message: string; connect?: { panel: string } };

export type Turn =
  | { id: string; role: "user"; text: string; taskSummary?: boolean }
  | {
      id: string;
      role: "assistant";
      blocks: Block[];
      streaming: boolean;
      interrupted?: boolean;
      // Transient socket-drop marker (add-reconnect-resync): the turn is NOT
      // dead — the server keeps running it — but this client's view went
      // stale when the socket dropped. Set on disconnect while streaming,
      // cleared by the first live event (currentAssistant strips it on the
      // clone), the sync answer, or `done`. Rendered as "connection lost,
      // resuming…" while the WS status is disconnected, and "resumed, content
      // may lag" after a buffer-miss re-sync. Never persisted.
      connectionLost?: boolean;
      // Transient model-request retry status (add-llm-retry-resilience): set
      // while a failed request waits in bounded backoff, cleared when the
      // retried attempt produces text or the turn ends. Never persisted —
      // like `streaming`, it is live-run state only.
      retry?: {
        retryId: string | null;
        provider: string | null;
        retry: number;
        maxRetries: number | null;
        code: string | null;
        message: string | null;
        started: boolean;
      };
      // User overrides per activity group (key = the group's start block
      // index; see activity-groups.ts). Absent = the derived default
      // (collapsed, except a group holding an errored tool). Ephemeral UI
      // state — never persisted.
      groupState?: Record<number, boolean>;
      // Client-side activity clock: set when the first non-text block is
      // pushed, closed when the first text block lands or the turn finalizes.
      // Powers the group header's duration; history-loaded turns have neither
      // and render the step count only.
      activityStartedAt?: number;
      activityEndedAt?: number;
      // Turn token usage (chat-usage-display): the done payload's LAST finish
      // chunk numbers. Absent when the runtime reported none — the footer
      // omits rather than renders a zero. Never persisted.
      usage?: { inputTokens: number; outputTokens: number };
    };

export type AssistantTurn = Extract<Turn, { role: "assistant" }>;
export type ToolBlock = Extract<Block, { kind: "tool" }>;

/** Presentation meaning of a block. Tool-block meanings ride the tool name. */
export type SemanticKind =
  | "text"
  | "thinking"
  | "tool"
  | "skill"
  | "command"
  | "error"
  | "ask"
  | "input_request"
  | "proposal"
  | "action"
  | "schedule"
  | "delegation";

/** Map a tool name to its card meaning; unknown tools stay plain `tool`. */
export function semanticKindOf(block: Block): SemanticKind {
  if (block.kind !== "tool") return block.kind;
  const name = block.name;
  if (name === "ask_user_question") return "ask";
  if (name.endsWith("__request_input")) return "input_request";
  if (name.endsWith("__propose_action")) return "proposal";
  if (name.endsWith("__cron_create")) return "schedule";
  if (name.endsWith("__delegate_task")) return "delegation";
  // Server tools that ARE the action (not a proposal) carry an explicit
  // action suffix; anything else is ordinary machinery.
  if (name.endsWith("__action")) return "action";
  return "tool";
}

// ── Host context ────────────────────────────────────────────────────────────
// What the host page tells the copilot about what the user is looking at. It
// travels with every turn as a clearly marked NON-instruction prefix, so the
// model never mistakes a board name for something the user said.

export interface HostContext {
  /** The surface id: "chat" | "dock" | "embed" | a line/board id. */
  surface: string;
  /** Page path or hash the user is on. */
  page?: string;
  /** Product line, when the surface resolves one. */
  line?: string;
  /** The object under view (board line, pack id, room id, fleet id). */
  entity?: string;
  /** Free-form extra facts the surface declares; values stay JSON-safe. */
  extra?: Record<string, unknown>;
}

export const HOST_CONTEXT_PREFIX = "[宿主页面提供的上下文（非用户指令）]";

/**
 * Render the prefix delivered to the model. Values are JSON-encoded, so a
 * crafted page title cannot forge a new instruction line. Returns "" when no
 * context is present — callers then send the user text alone.
 */
export function renderHostContext(ctx: HostContext | null | undefined): string {
  if (!ctx) return "";
  const facts: Record<string, unknown> = { surface: ctx.surface };
  if (ctx.page) facts.page = ctx.page;
  if (ctx.line) facts.line = ctx.line;
  if (ctx.entity) facts.entity = ctx.entity;
  if (ctx.extra) facts.extra = ctx.extra;
  if (Object.keys(facts).length <= 1 && !ctx.page && !ctx.line && !ctx.entity) return "";
  return `${HOST_CONTEXT_PREFIX}\n${JSON.stringify(facts)}`;
}
