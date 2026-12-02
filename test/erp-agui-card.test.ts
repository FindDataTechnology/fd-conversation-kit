// ERP AG-UI interrupt → kit ActionCard seam. The live fixture comes from
// `fd-erp-agui` (propose run, side-effect free); the kit has no block
// interpreter, so this test host owns the mapping and the transport stub.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActionCard } from "@finddatatechnology/chat-kit";
import type { ActionCardTransport, ActionProposal } from "@finddatatechnology/chat-kit";

import { attachAgui, createMemoryController, semanticKindOf } from "../src/index.js";
import type { AguiEvent, AssistantTurn, ToolBlock } from "../src/index.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/erp-agui-interrupt.ndjson", import.meta.url));

function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** The captured NDJSON stream, with the provenance header skipped. */
function liveFrames(): AguiEvent[] {
  return readFileSync(FIXTURE, "utf8")
    .split("\n")
    .filter((line) => line.trim() && !line.trimStart().startsWith("#"))
    .map((line) => JSON.parse(line) as AguiEvent);
}

/** Replay the live propose run through the shared AG-UI adapter. */
function proposedInterrupt(): { block: ToolBlock; interrupt: Record<string, unknown>; turn: AssistantTurn } {
  const controller = createMemoryController();
  controller.send("接受报价 Q-1");
  const frames = liveFrames();
  const off = attachAgui({
    subscribe(handler) {
      for (const frame of frames) handler(frame);
      return () => {};
    },
  }, controller);
  off();

  const turns = controller.getSnapshot().turns;
  const tail = turns.at(-1);
  assert.ok(tail && tail.role === "assistant");
  assert.equal(tail.streaming, false, "RUN_FINISHED closes the turn");
  const block = tail.blocks.find((b): b is ToolBlock => b.kind === "tool" && semanticKindOf(b) === "proposal");
  assert.ok(block, "interrupt produced a proposal block");
  const interrupt = record(block.args);
  assert.ok(interrupt);
  return { block, interrupt, turn: tail };
}

/** Host glue: an AG-UI interrupt is a destructive pending action proposal. */
function toActionProposal(interrupt: Record<string, unknown>): ActionProposal {
  const payload = record(interrupt.payload) ?? {};
  return {
    proposalId: String(interrupt.id),
    state: "pending",
    impact: String(interrupt.reason ?? ""),
    target: String(payload.quoteRef ?? ""),
    tier: String(interrupt.action ?? ""),
    risk: "destructive",
  };
}

/** Host glue: the kit transport calls back with the proposal id; record it. */
function stubTransport(seen: string[]): ActionCardTransport {
  return {
    async approve(id, _userArgs) {
      seen.push(`approve:${id}`);
      return { ok: true, state: "executed" };
    },
    async reject(id) {
      seen.push(`reject:${id}`);
      return { ok: true, state: "rejected" };
    },
  };
}

test("live ERP fixture maps to a pending proposal carrying the interrupt payload", () => {
  const { block, interrupt, turn } = proposedInterrupt();

  assert.equal(block.id, "interrupt-approve-accept-quote-assess-t1");
  assert.equal(block.name, "mcp__room__propose_action");
  assert.equal(interrupt.id, "approve-accept-quote-assess-t1");
  assert.equal(interrupt.action, "accept_quote");

  const proposal = toActionProposal(interrupt);
  assert.deepEqual(proposal, {
    proposalId: "approve-accept-quote-assess-t1",
    state: "pending",
    impact: "接受报价将创建采购订单（副作用）",
    target: "Q-1",
    tier: "accept_quote",
    risk: "destructive",
  });
  // The preceding text frame survives; the interrupt is a separate card, not a
  // replacement for the agent's answer.
  assert.ok(turn.blocks.some((b) => b.kind === "text" && b.text.includes("需你批准")));
});

test("kit ActionCard renders the live proposal and its transport gets the interrupt id", async () => {
  const { interrupt } = proposedInterrupt();
  const proposal = toActionProposal(interrupt);
  const seen: string[] = [];
  const transport = stubTransport(seen);
  const html = renderToStaticMarkup(createElement(ActionCard, { proposal, transport }));

  assert.match(html, /data-testid="action-card-pending"/);
  assert.match(html, /data-testid="action-confirm"/);
  assert.match(html, /data-testid="action-cancel"/);
  assert.match(html, /data-risk="destructive"/);
  assert.match(html, /接受报价将创建采购订单（副作用）/); // impact (reason)
  assert.match(html, /Q-1/); // target (payload.quoteRef)
  assert.match(html, /accept_quote/); // tier (interrupt.action)
  assert.match(html, /data-proposal-id="approve-accept-quote-assess-t1"/);

  // Static markup does not dispatch clicks; assert the id the rendered card
  // carries is the id a host transport is called with.
  const renderedId = html.match(/data-proposal-id="([^"]+)"/)?.[1];
  assert.ok(renderedId);
  await transport.approve(renderedId, {});
  await transport.reject(renderedId);
  assert.deepEqual(seen, [
    "approve:approve-accept-quote-assess-t1",
    "reject:approve-accept-quote-assess-t1",
  ]);
});
