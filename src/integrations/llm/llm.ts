/** One structured answer from a language model, through a single forced function call. */
export interface ToolRequest {
  system: string;
  user: string;
  tool: { name: string; description: string; parameters: Record<string, unknown> };
  maxTokens: number;
}

export interface ToolAnswer {
  /** The function's arguments, or null when the model did not call it. */
  arguments: unknown;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface LlmPort {
  callTool(request: ToolRequest): Promise<ToolAnswer>;
}
