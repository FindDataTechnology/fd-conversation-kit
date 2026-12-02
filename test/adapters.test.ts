import { test } from "node:test";
import assert from "node:assert/strict";

import {
  attachAgui,
  attachRoomSse,
  createMemoryController,
} from "../src/index.js";
import type { AguiEvent, RoomSseFrame, Turn } from "../src/index.js";

function assistantTurn(t: Turn | undefined) {
  assert.ok(t && t.role === "assistant");
  return t;
}

/** A decoded frame source that records its teardown, like an EventSource. */
function fakeSource<F>() {
  let handler: ((f: F) => void) | null = null;
  const src = {
    closed: 0,
    subscribe(h: (f: F) => void) {
      handler = h;
      return () => {
        if (handler === h) handler = null;
      };
    },
    close() {
      src.closed++;
    },
    push(f: F) {
      handler?.(f);
    },
  };
  return src;
}

test("room-sse: overlay deltas, approval and done project to shared blocks", () => {
  const c = createMemoryController();
  c.send("q");
  const src = fakeSource<RoomSseFrame>();
  attachRoomSse(src, c);

  src.push({ event: "overlay", data: { type: "agent_start", memberId: "m" } });
  src.push({ event: "overlay", data: { type: "agent_thinking", delta: "hmm" } });
  src.push({ event: "overlay", data: { type: "agent_delta", delta: "hi" } });
  src.push({ event: "overlay", data: { type: "agent_delta", delta: " there" } });
  src.push({ event: "approval", data: { interruptId: "i1", action: "accept" } });
  src.push({ event: "overlay", data: { type: "agent_done" } });

  const turn = assistantTurn(c.getSnapshot().turns[1]);
  assert.deepEqual(turn.blocks, [
    { kind: "thinking", text: "hmm", open: true },
    { kind: "text", text: "hi there" },
    {
      kind: "tool",
      id: "interrupt-i1",
      name: "mcp__room__propose_action",
      args: { interruptId: "i1", action: "accept" },
      state: "running",
      open: false,
    },
  ]);
  assert.equal(turn.streaming, false);
});

test("room-sse: agent_error fails the turn with an error block", () => {
  const c = createMemoryController();
  c.send("q");
  const src = fakeSource<RoomSseFrame>();
  attachRoomSse(src, c);
  src.push({ event: "overlay", data: { type: "agent_error", message: "boom" } });
  const turn = assistantTurn(c.getSnapshot().turns[1]);
  assert.deepEqual(turn.blocks.at(-1), { kind: "error", message: "boom" });
  assert.equal(turn.streaming, false);
});

test("room-sse: teardown unsubscribes and closes the source once", () => {
  const c = createMemoryController();
  c.send("q");
  const src = fakeSource<RoomSseFrame>();
  const stop = attachRoomSse(src, c);
  stop();
  stop();
  assert.equal(src.closed, 1);
  src.push({ event: "overlay", data: { type: "agent_delta", delta: "late" } });
  assert.deepEqual(assistantTurn(c.getSnapshot().turns[1]).blocks, []);
});

test("ag-ui: text, tool lifecycle and RUN_FINISHED project to shared blocks", () => {
  const c = createMemoryController();
  c.send("q");
  const src = fakeSource<AguiEvent>();
  attachAgui(src, c);

  src.push({ type: "RUN_STARTED" });
  src.push({ type: "TEXT_MESSAGE_CONTENT", delta: "你好" });
  src.push({ type: "TOOL_CALL_START", toolCallId: "c1", toolCallName: "search" });
  src.push({ type: "TOOL_CALL_ARGS", toolCallId: "c1", delta: '{"q":1}' });
  src.push({ type: "TOOL_CALL_RESULT", toolCallId: "c1", content: "ok" });
  src.push({ type: "RUN_FINISHED", outcome: { type: "success" } });

  const turn = assistantTurn(c.getSnapshot().turns[1]);
  assert.deepEqual(turn.blocks, [
    { kind: "text", text: "你好" },
    {
      kind: "tool",
      id: "c1",
      name: "search",
      args: {},
      state: "done",
      result: "ok",
      partial: '{"q":1}',
      open: false,
    },
  ]);
  assert.equal(turn.streaming, false);
});

test("ag-ui: an interrupt outcome opens the proposal card and closes the run", () => {
  const c = createMemoryController();
  c.send("q");
  const src = fakeSource<AguiEvent>();
  attachAgui(src, c);
  src.push({
    type: "RUN_FINISHED",
    outcome: {
      type: "interrupt",
      interrupts: [{ id: "i1", action: "accept_quote", reason: "r", payload: { q: 1 } }],
    },
  });
  const turn = assistantTurn(c.getSnapshot().turns[1]);
  assert.equal(turn.blocks.length, 1);
  const card = turn.blocks[0];
  assert.ok(card && card.kind === "tool");
  assert.equal(card.name, "mcp__room__propose_action");
  assert.equal(card.id, "interrupt-i1");
  assert.equal(turn.streaming, false);
});

test("ag-ui: RUN_ERROR fails the turn; teardown closes the source once", () => {
  const c = createMemoryController();
  c.send("q");
  const src = fakeSource<AguiEvent>();
  const stop = attachAgui(src, c);
  src.push({ type: "RUN_ERROR", message: "boom" });
  const turn = assistantTurn(c.getSnapshot().turns[1]);
  assert.deepEqual(turn.blocks.at(-1), { kind: "error", message: "boom" });
  stop();
  stop();
  assert.equal(src.closed, 1);
  src.push({ type: "TEXT_MESSAGE_CONTENT", delta: "late" });
  assert.equal(assistantTurn(c.getSnapshot().turns[1]).blocks.length, 1);
});
