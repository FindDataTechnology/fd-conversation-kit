// Minimal wire types the conversation model consumes. A host maps its own
// transport payloads onto these; nothing here depends on a specific server.

export interface AskQuestionOption {
  label: string;
  value: string;
  description?: string;
}

export interface AskQuestionItem {
  id: string;
  question: string;
  header?: string;
  detail?: string;
  options?: AskQuestionOption[];
  multiSelect?: boolean;
  intent?: { kind: "plan-review"; approve: string } | Record<string, unknown>;
}

/** The turn-scoped events that produce blocks. Hosts project their stream onto these. */
export type TurnEvent =
  | { type: "agent_start"; sessionId?: string }
  | { type: "text"; delta: string; sessionId?: string }
  | { type: "thinking"; delta: string; sessionId?: string }
  | { type: "tool_start"; toolCallId: string; name: string; args: unknown; sessionId?: string }
  | { type: "tool_update"; toolCallId: string; name: string; partialResult: unknown; sessionId?: string }
  | {
      type: "tool_end";
      toolCallId: string;
      name?: string;
      result: unknown;
      isError?: boolean;
      connect?: { panel: string };
      sessionId?: string;
    }
  | { type: "skill_use"; name: string; args?: string; sessionId?: string }
  | { type: "command_use"; name: string; args?: string; message?: string; sessionId?: string }
  | {
      type: "retry_scheduled";
      retryId: string | null;
      provider: string | null;
      retry: number | null;
      maxRetries?: number;
      delayMs: number | null;
      failure: { code: string | null; message: string | null };
    }
  | { type: "retry_started"; retryId: string | null; retry: number | null };
