// Room-SSE and AG-UI adapters — hold a native event stream to the one shared
// turn model. Like `a2a.ts`, these never read bytes: the host decodes its SSE
// frames and hands them here; this file only projects frames onto TurnEvent
// (via the sink) so every window renders the same blocks.
//
// A sink is anything with the MemoryController's stream lifecycle:
// `ingest` folds a TurnEvent, `finish` closes the turn, `fail` closes it with
// an error. `createMemoryController()` satisfies it, and so does a host's own
// controller for a transport it already owns.

import type { TurnEvent } from "./types.js";

export interface TurnSink {
  ingest(ev: TurnEvent): void;
  finish(usage?: { inputTokens: number; outputTokens: number }): void;
  fail(message: string): void;
}

/** A decoded frame source. The host owns bytes/EventSource and its reconnect. */
export interface FrameSource<F> {
  subscribe(handler: (frame: F) => void): () => void;
  /** Release the underlying stream (EventSource.close / reader.cancel). */
  close?(): void;
}

/** Wire a frame source into a sink; the returned teardown unsubscribes and closes. */
function attach<F>(
  source: FrameSource<F>,
  sink: TurnSink,
  apply: (sink: TurnSink, frame: F) => void,
): () => void {
  const off = source.subscribe((frame) => apply(sink, frame));
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    off();
    source.close?.();
  };
}

// ── Room SSE ────────────────────────────────────────────────────────────────
// The 知语 room emits seq-less overlay frames (`event: overlay`) carrying
// agent_start / agent_thinking / agent_delta / agent_done, plus persistent
// `event: approval` frames. Text is already deltas, unlike A2A.

export interface RoomSseFrame {
  /** SSE event name (`overlay` / `approval` / null for default `message`). */
  event?: string | null;
  /** Parsed JSON payload. */
  data?: unknown;
}

function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** A pending approval / interrupt becomes an open proposal card. */
function emitApproval(sink: TurnSink, data: Record<string, unknown>): void {
  const rawId = data.interruptId ?? data.id;
  const id = typeof rawId === "string" && rawId ? rawId : "pending";
  sink.ingest({
    type: "tool_start",
    toolCallId: `interrupt-${id}`,
    // `__propose_action` → semanticKindOf renders the proposal card.
    name: "mcp__room__propose_action",
    args: data,
  });
}

/** Fold one decoded room frame into the sink's open turn. */
export function applyRoomSseFrame(sink: TurnSink, frame: RoomSseFrame): void {
  const data = record(frame.data);
  if (!data) return;
  if (frame.event === "approval") {
    emitApproval(sink, data);
    return;
  }
  if (frame.event !== "overlay") return;
  switch (data.type) {
    case "agent_thinking":
      if (typeof data.delta === "string") sink.ingest({ type: "thinking", delta: data.delta });
      return;
    case "agent_delta":
      if (typeof data.delta === "string") sink.ingest({ type: "text", delta: data.delta });
      return;
    case "agent_done":
      sink.finish();
      return;
    case "agent_error":
      sink.fail(typeof data.message === "string" ? data.message : "agent error");
      return;
    default:
      // agent_start is lifecycle only: the turn was opened when the prompt was
      // sent, so there is no block to add.
      return;
  }
}

/** Attach a room-SSE source to a sink. Teardown unsubscribes and closes it. */
export function attachRoomSse(source: FrameSource<RoomSseFrame>, sink: TurnSink): () => void {
  return attach(source, sink, applyRoomSseFrame);
}

// ── AG-UI ───────────────────────────────────────────────────────────────────
// CopilotKit/law-bench/ERP run events: TEXT_MESSAGE_CONTENT deltas, tool call
// lifecycle, and a RUN_FINISHED whose `outcome.interrupts` means the run is
// waiting for a human decision.

export interface AguiEvent {
  type: string;
  /** TEXT/THINKING deltas. */
  delta?: unknown;
  toolCallId?: unknown;
  toolCallName?: unknown;
  /** TOOL_CALL_RESULT payload. */
  content?: unknown;
  /** RUN_ERROR message. */
  message?: unknown;
  /** RUN_FINISHED outcome: { type: "success" | "interrupt", interrupts?: [...] }. */
  outcome?: unknown;
  [key: string]: unknown;
}

/** Fold one decoded AG-UI event into the sink's open turn. */
export function applyAguiFrame(sink: TurnSink, ev: AguiEvent): void {
  switch (ev.type) {
    case "TEXT_MESSAGE_CONTENT":
      if (typeof ev.delta === "string") sink.ingest({ type: "text", delta: ev.delta });
      return;
    case "THINKING_TEXT_MESSAGE_CONTENT":
      if (typeof ev.delta === "string") sink.ingest({ type: "thinking", delta: ev.delta });
      return;
    case "TOOL_CALL_START":
      if (typeof ev.toolCallId === "string") {
        sink.ingest({
          type: "tool_start",
          toolCallId: ev.toolCallId,
          name: typeof ev.toolCallName === "string" ? ev.toolCallName : ev.toolCallId,
          args: {},
        });
      }
      return;
    case "TOOL_CALL_ARGS":
      if (typeof ev.toolCallId === "string") {
        sink.ingest({
          type: "tool_update",
          toolCallId: ev.toolCallId,
          name: typeof ev.toolCallName === "string" ? ev.toolCallName : ev.toolCallId,
          partialResult: ev.delta,
        });
      }
      return;
    case "TOOL_CALL_RESULT":
      if (typeof ev.toolCallId === "string") {
        sink.ingest({ type: "tool_end", toolCallId: ev.toolCallId, result: ev.content });
      }
      return;
    case "RUN_FINISHED": {
      const outcome = record(ev.outcome);
      const interrupts = Array.isArray(outcome?.interrupts) ? outcome.interrupts : [];
      for (const it of interrupts) {
        const data = record(it);
        if (data) emitApproval(sink, data);
      }
      sink.finish();
      return;
    }
    case "RUN_ERROR":
      sink.fail(typeof ev.message === "string" ? ev.message : "run error");
      return;
    default:
      // RUN_STARTED and the *_START/*_END envelopes carry no visible block.
      return;
  }
}

/** Attach an AG-UI source to a sink. Teardown unsubscribes and closes it. */
export function attachAgui(source: FrameSource<AguiEvent>, sink: TurnSink): () => void {
  return attach(source, sink, applyAguiFrame);
}
