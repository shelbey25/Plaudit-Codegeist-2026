import { chat } from '@forge/llm';
import type { LlmPort, ToolAnswer, ToolRequest } from './llm';

/**
 * Forge LLMs, hosted by Atlassian. Every token is billed to the app's Forge
 * account. Newer Claude models reject temperature, so none is sent.
 */
export const MODEL = 'claude-sonnet-5-5';

export class ForgeLlm implements LlmPort {
  async callTool(request: ToolRequest): Promise<ToolAnswer> {
    const response = await chat({
      model: MODEL,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user },
      ],
      tools: [{ type: 'function', function: request.tool }],
      tool_choice: { type: 'function', function: { name: request.tool.name } },
      max_completion_tokens: request.maxTokens,
    });
    const call = response.choices?.[0]?.message?.tool_calls?.find((c) => c.function.name === request.tool.name);
    const raw = call?.function.arguments;
    return {
      // Documented as an object; parsed defensively in case it arrives as JSON text.
      arguments: typeof raw === 'string' ? safeParse(raw) : (raw ?? null),
      inputTokens: response.usage?.input_tokens ?? null,
      outputTokens: response.usage?.output_tokens ?? null,
    };
  }
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
