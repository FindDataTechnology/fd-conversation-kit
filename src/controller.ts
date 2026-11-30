// ConversationController — the only seam a presentation layer (chat-kit) may
// use. It must not depend on a module singleton store: hosts that have no
// zustand (facet) or that wrap another transport (萬星) inject their own.
//
// `createMemoryController` is the reference implementation: a real, usable
// controller for hosts whose transport is their own (and the base for tests).

import type { HostContext, Turn } from "./model.js";
import type { TurnEvent } from "./types.js";
import { renderHostContext } from "./model.js";
import { applyTurnEvent, emptyAssistantTurn } from "./turn-stream.js";

export type ConversationStatus = "idle" | "connecting" | "connected" | "disconnected";

export interface ConversationSnapshot {
  turns: Turn[];
  streaming: boolean;
  status: ConversationStatus;
}

export interface SendOptions {
  /** Host-page context, delivered with this turn as a marked prefix. */
  context?: HostContext;
  /** Override the text sent to the model while keeping the visible text. */
  wireText?: string;
}

export interface ConversationController {
  getSnapshot(): ConversationSnapshot;
  subscribe(listener: () => void): () => void;
  send(text: string, opts?: SendOptions): void;
  stop(): void;
  retry(): void;
  loadEarlier?(): void | Promise<void>;
}

export interface MemoryControllerOptions {
  status?: ConversationStatus;
  /** Called when a prompt is sent; the host transports it and feeds events back. */
  onSend?: (text: string, opts?: SendOptions) => void;
  onStop?: () => void;
  onRetry?: () => void;
  nextId?: () => string;
}

export interface MemoryController extends ConversationController {
  /** Fold a transport event into the open assistant turn. */
  ingest(ev: TurnEvent): void;
  /** Close the open turn (optionally with usage). */
  finish(usage?: { inputTokens: number; outputTokens: number }): void;
  /** Close the open turn with an error block. */
  fail(message: string): void;
}

let fallbackSeq = 0;
const defaultId = () => `mem-${Date.now().toString(36)}-${(fallbackSeq++).toString(36)}`;

/**
 * A controller backed by local state. Hosts using it own the transport: they
 * call `ingest` for each event and `finish`/`fail` at the end.
 */
export function createMemoryController(options: MemoryControllerOptions = {}): MemoryController {
  const nextId = options.nextId ?? defaultId;
  const listeners = new Set<() => void>();
  let snap: ConversationSnapshot = {
    turns: [],
    streaming: false,
    status: options.status ?? "idle",
  };

  const notify = () => {
    for (const fn of listeners) fn();
  };
  const set = (next: Partial<ConversationSnapshot>) => {
    snap = { ...snap, ...next };
    notify();
  };
  const withOpenAssistant = (mutate: (turn: ReturnType<typeof emptyAssistantTurn>) => void) => {
    const turns = snap.turns.slice();
    const tail = turns[turns.length - 1];
    const turn = tail && tail.role === "assistant" && tail.streaming ? tail : emptyAssistantTurn(nextId());
    mutate(turn as ReturnType<typeof emptyAssistantTurn>);
    if (tail !== turn) turns.push(turn);
    else turns[turns.length - 1] = turn;
    return turns;
  };

  return {
    getSnapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(text, opts) {
      const wire = opts?.wireText ?? [renderHostContext(opts?.context), text].filter(Boolean).join("\n\n");
      const turns = snap.turns.slice();
      turns.push({ id: nextId(), role: "user", text });
      turns.push(emptyAssistantTurn(nextId()));
      set({ turns, streaming: true });
      options.onSend?.(wire, opts);
    },
    stop() {
      const turns = snap.turns.map((t) =>
        t.role === "assistant" && t.streaming ? { ...t, streaming: false, interrupted: true } : t,
      );
      set({ turns, streaming: false });
      options.onStop?.();
    },
    retry() {
      options.onRetry?.();
    },
    ingest(ev) {
      const turns = withOpenAssistant((turn) => {
        const next = applyTurnEvent(turn, ev);
        Object.assign(turn, next);
      });
      set({ turns, streaming: true });
    },
    finish(usage) {
      const turns = snap.turns.map((t) =>
        t.role === "assistant" && t.streaming
          ? { ...t, streaming: false, ...(usage ? { usage } : {}) }
          : t,
      );
      set({ turns, streaming: false });
    },
    fail(message) {
      const turns = withOpenAssistant((turn) => {
        turn.blocks.push({ kind: "error", message });
        turn.streaming = false;
      });
      set({ turns, streaming: false });
    },
  };
}
