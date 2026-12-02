// fd-conversation-kit — a transport-agnostic conversation model for AI chat
// surfaces. Hosts project their transport onto TurnEvent / A2aFrame, then
// render one block/turn shape.
//
// Status: headless core only. The React presentation layer ships separately and
// is intentionally not in this package yet.

export type {
  AskQuestionItem,
  AskQuestionOption,
  TurnEvent,
} from "./types.js";

export type {
  AssistantTurn,
  Block,
  HostContext,
  SemanticKind,
  ToolBlock,
  Turn,
} from "./model.js";
export { HOST_CONTEXT_PREFIX, renderHostContext, semanticKindOf } from "./model.js";

export {
  applyTurnEvent,
  emptyAssistantTurn,
  foldTurnEvents,
  openAssistantTurn,
} from "./turn-stream.js";

export { EMPTY_A2A_TURN, a2aTurn, a2aTurnBlocks, reduceA2aFrame, textOfFrame } from "./a2a.js";
export type { A2aAsk, A2aFrame, A2aTurnState } from "./a2a.js";

export { createMemoryController } from "./controller.js";
export type {
  ConversationController,
  ConversationSnapshot,
  ConversationStatus,
  MemoryController,
  MemoryControllerOptions,
  SendOptions,
} from "./controller.js";

export {
  applyAguiFrame,
  applyRoomSseFrame,
  attachAgui,
  attachRoomSse,
} from "./adapters.js";
export type { AguiEvent, FrameSource, RoomSseFrame, TurnSink } from "./adapters.js";
