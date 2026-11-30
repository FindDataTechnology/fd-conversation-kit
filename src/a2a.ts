// A2A `message/stream` adapter — the 萬星 transport's projection into the
// shared conversation model.
//
// Frames arrive already decoded ({ event, doc }) from the host's byte parser;
// this file never reads bytes. It mirrors the shipped 萬星 semantics:
//   * text frames are CUMULATIVE (the full answer so far), not deltas;
//   * `event: ask` opens an inquiry card (id + questions + deadline);
//   * an `error` event or an error payload marks the turn failed without
//     killing the transcript.
// The result feeds the same Block/Turn model every other host renders.

import type { AskQuestionItem } from "./types.js";
import type { AssistantTurn, Block } from "./model.js";

export interface A2aFrame {
  /** SSE event name (`ask` / `error` / null for default `message`). */
  event?: string | null;
  /** Parsed JSON payload. */
  doc?: unknown;
}

export interface A2aAsk {
  askId: string;
  questions: AskQuestionItem[];
  deadlineAt: number;
}

export interface A2aTurnState {
  text: string;
  ask: A2aAsk | null;
  error: string | null;
  /** Last frame was a thinking heartbeat (liveness only; no draft rides the wire). */
  thinking: boolean;
  /** Stream closed (`done`). A stopped turn also ends here. */
  done: boolean;
}

export const EMPTY_A2A_TURN: A2aTurnState = {
  text: "",
  ask: null,
  error: null,
  thinking: false,
  done: false,
};

/** Concatenate every text part in a frame's result tree, in order. */
export function textOfFrame(doc: unknown): string {
  const out: string[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    const parts = (v as { parts?: unknown }).parts;
    if (Array.isArray(parts)) {
      for (const p of parts) {
        const text = (p as { text?: unknown } | null)?.text;
        if (typeof text === "string" && text) out.push(text);
      }
    }
    for (const k of Object.keys(v as Record<string, unknown>)) {
      if (k !== "parts") walk((v as Record<string, unknown>)[k]);
    }
  };
  walk((doc as { result?: unknown } | null)?.result ?? doc);
  return out.join("");
}

function askOf(doc: unknown): A2aAsk | null {
  const d = doc as Record<string, unknown> | null | undefined;
  if (!d || typeof d.askId !== "string" || !d.askId) return null;
  const deadline = Number(d.deadlineAt);
  if (!Number.isFinite(deadline)) return null;
  if (!Array.isArray(d.questions)) return null;
  const questions = d.questions
    .filter(
      (q): q is AskQuestionItem =>
        !!q && typeof q === "object" && typeof (q as AskQuestionItem).id === "string" &&
        typeof (q as AskQuestionItem).question === "string",
    )
    .slice(0, 4);
  return questions.length ? { askId: d.askId, questions, deadlineAt: deadline } : null;
}

function errorOf(doc: unknown): string | null {
  const e = (doc as { error?: unknown } | null)?.error;
  if (!e) return null;
  if (typeof e === "string") return e;
  const message = (e as { message?: unknown }).message;
  return typeof message === "string" && message ? message : "stream error";
}

/** Fold one decoded frame. Cumulative text replaces the previous text. */
export function reduceA2aFrame(state: A2aTurnState, frame: A2aFrame): A2aTurnState {
  if (frame.event === "thinking") {
    // Liveness only: the serving plane sends no draft text on this frame.
    return { ...state, thinking: true };
  }
  if (frame.event === "done") {
    return { ...state, done: true };
  }
  if (frame.event === "ask") {
    const ask = askOf(frame.doc);
    return ask ? { ...state, ask, thinking: false } : state;
  }
  const err = errorOf(frame.doc);
  const text = textOfFrame(frame.doc);
  return {
    text: text || state.text,
    ask: state.ask,
    error: err ?? (frame.event === "error" ? "stream error" : state.error),
    thinking: false,
    done: state.done,
  };
}

/** Project the turn state onto the shared block model. */
export function a2aTurnBlocks(state: A2aTurnState): Block[] {
  const blocks: Block[] = [];
  if (state.text) blocks.push({ kind: "text", text: state.text });
  if (state.ask) {
    blocks.push({
      kind: "tool",
      id: `ask-${state.ask.askId}`,
      name: "ask_user_question",
      args: { askId: state.ask.askId, questions: state.ask.questions, deadlineAt: state.ask.deadlineAt },
      state: "running",
      open: true,
    });
  }
  if (state.error) blocks.push({ kind: "error", message: state.error });
  return blocks;
}

/** A finished assistant turn from the folded state. */
export function a2aTurn(id: string, state: A2aTurnState): AssistantTurn {
  return { id, role: "assistant", blocks: a2aTurnBlocks(state), streaming: !state.done };
}
