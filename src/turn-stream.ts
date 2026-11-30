// The transport-agnostic turn reducer. One place that knows how a streamed
// event becomes a block on an assistant turn; the WS store and any other
// host's controller fold through it instead of re-deriving the rules.
//
// Rules mirror the shipped chat store (text segments break on tool blocks,
// errored tools stay open), minus the store's UI-only state (activity clock,
// pending question, group overrides) which stays with the host.

import type { AssistantTurn, Block, ToolBlock, Turn } from "./model.js";
import type { TurnEvent } from "./types.js";

/** A fresh open assistant turn. */
export function emptyAssistantTurn(id: string): AssistantTurn {
  return { id, role: "assistant", blocks: [], streaming: true };
}

function withBlock(turn: AssistantTurn, mutate: (blocks: Block[]) => void): AssistantTurn {
  const blocks = turn.blocks.slice();
  mutate(blocks);
  return { ...turn, blocks };
}

function findTool(blocks: Block[], id: string): ToolBlock | undefined {
  return blocks.find((b): b is ToolBlock => b.kind === "tool" && b.id === id);
}

/**
 * Fold one WS turn event into an assistant turn. Unknown events return the
 * turn unchanged — an unrecognized frame must never drop the round.
 */
export function applyTurnEvent(turn: AssistantTurn, ev: TurnEvent): AssistantTurn {
  switch (ev.type) {
    case "text":
      return withBlock(turn, (blocks) => {
        const last = blocks[blocks.length - 1];
        if (last && last.kind === "text") blocks[blocks.length - 1] = { ...last, text: last.text + ev.delta };
        else blocks.push({ kind: "text", text: ev.delta });
      });

    case "thinking":
      return withBlock(turn, (blocks) => {
        const last = blocks[blocks.length - 1];
        if (last && last.kind === "thinking")
          blocks[blocks.length - 1] = { ...last, text: last.text + ev.delta };
        else blocks.push({ kind: "thinking", text: ev.delta, open: true });
      });

    case "tool_start":
      return withBlock(turn, (blocks) => {
        blocks.push({
          kind: "tool",
          id: ev.toolCallId,
          name: ev.name,
          args: ev.args,
          state: "running",
          open: false,
        });
      });

    case "tool_update":
      return withBlock(turn, (blocks) => {
        const b = findTool(blocks, ev.toolCallId);
        if (b) blocks[blocks.indexOf(b)] = { ...b, partial: ev.partialResult };
      });

    case "tool_end":
      return withBlock(turn, (blocks) => {
        const b = findTool(blocks, ev.toolCallId);
        if (!b) return;
        const next: ToolBlock = {
          ...b,
          state: ev.isError ? "error" : "done",
          result: ev.result,
          open: ev.isError ? true : b.open,
        };
        if (ev.isError && ev.connect) next.connect = ev.connect;
        else delete next.connect;
        blocks[blocks.indexOf(b)] = next;
      });

    case "skill_use":
      return withBlock(turn, (blocks) => {
        blocks.push({ kind: "skill", name: ev.name, args: ev.args, open: false });
      });

    case "command_use":
      return withBlock(turn, (blocks) => {
        blocks.push({ kind: "command", name: ev.name, args: ev.args, message: ev.message, open: true });
      });

    // Status events (retry_*) carry no block; they stay on the host turn.
    default:
      return turn;
  }
}

/** Fold an ordered replay log onto a fresh assistant turn (reconnect resync). */
export function foldTurnEvents(id: string, events: TurnEvent[]): AssistantTurn {
  return events.reduce(applyTurnEvent, emptyAssistantTurn(id));
}

/** The last assistant turn when it is still open, else a fresh one appended. */
export function openAssistantTurn(turns: Turn[], id: string): { turns: Turn[]; turn: AssistantTurn } {
  const tail = turns[turns.length - 1];
  if (tail && tail.role === "assistant" && tail.streaming) return { turns, turn: tail };
  const turn = emptyAssistantTurn(id);
  return { turns: [...turns, turn], turn };
}
