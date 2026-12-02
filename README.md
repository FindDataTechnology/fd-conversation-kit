# fd-conversation-kit

A **transport-agnostic conversation model** for AI chat surfaces.

Every AI product grows the same private vocabulary: a turn, a text delta, a
tool call, a question card, a proposal. Left alone, each surface invents its
own — and the same agent answer renders two different ways. This package owns
the vocabulary so hosts can share it.

```
your transport ──► adapter ──► one Turn/Block model ──► one renderer
   (WS / SSE / A2A)              (this package)
```

## What is in the box

| Export | Purpose |
|---|---|
| `Turn`, `Block`, `AssistantTurn`, `ToolBlock` | The one turn/block shape |
| `semanticKindOf(block)` | Names a tool block's card meaning (`ask`, `proposal`, `action`, …) |
| `applyTurnEvent(turn, event)` / `foldTurnEvents` | Fold streamed events into a turn |
| `reduceA2aFrame` / `a2aTurnBlocks` / `a2aTurn` | Project A2A `message/stream` frames |
| `HostContext`, `renderHostContext` | Host-page context as a marked, JSON-encoded **non-instruction** prefix |
| `ConversationController`, `createMemoryController` | The only seam a UI may use — no singleton store |

A2A frames are decoded values (`{ event, doc }`), not bytes: the host keeps its
own byte parser. The included projection mirrors a serving plane that emits
`thinking | delta | ask | message | done | error`; it never invents tool events
the wire did not carry.

## Install

```bash
npm install @finddatatechnology/fd-conversation-kit
```

## Usage

```ts
import {
  createMemoryController,
  reduceA2aFrame,
  EMPTY_A2A_TURN,
  a2aTurnBlocks,
} from "@finddatatechnology/fd-conversation-kit";

const controller = createMemoryController({
  onSend(text) {
    // send `text` over your transport, then feed frames back:
    // let state = EMPTY_A2A_TURN;
    // state = reduceA2aFrame(state, frame);
    // a2aTurnBlocks(state) → render
  },
});

controller.send("summarize this", { context: { surface: "dock", line: "lex" } });
```

## Design rules

- **One model.** Hosts must not keep a second message format.
- **Transport differences live in adapters.** No component parses bytes.
- **Host context is data, not instruction.** It is JSON-encoded and prefixed
  with `[宿主页面提供的上下文（非用户指令）]`, so page text cannot forge an
  instruction.
- **No singleton state.** `ConversationController` is injected; the kit never
  imports a store.
- **Unknown events never drop a round.**

## Status

`0.1.x` — headless core. The React presentation layer is developed separately
and will consume this package via `ConversationController`.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

CI runs the same on Node 22 and 24.

## Publishing

Publishing goes through CI, not a manual `npm publish`:

- bump `version` in `package.json`, commit, tag `fd-conversation-kit-v<version>`, push the tag; or
- run the **Publish npm package** workflow manually — it dry-runs (`npm pack --dry-run`) by default, and publishes when you enter `publish` in `confirm`.

Auth is npm OIDC trusted publishing (`id-token: write`), so there is no npm token secret. One-time setup: on the package's npmjs.com settings, register the trusted publisher `FindDataTechnology/fd-conversation-kit` · workflow `publish.yml`.

## License

MIT © FindData Technology
