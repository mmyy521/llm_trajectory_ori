import type { ApiConfig, ToolCall } from "./types";

export async function callLLM(
  systemPrompt: string,
  tools: object[],
  config: ApiConfig,
): Promise<ToolCall[]> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiToken) headers.Authorization = `Bearer ${config.apiToken}`;

  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: "Create the complete plan for the task described in the system prompt.",
    },
  ];
  const plan: ToolCall[] = [];
  const seenCalls = new Set<string>();
  const maxRounds = 100;

  for (let round = 0; round < maxRounds; round++) {
    const body = {
      model: config.model,
      messages,
      tools,
      tool_choice: "auto",
    };

    console.log(`[LLM] planning round ${round + 1}`, body);
    const response = await fetch(`${config.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`LLM API error ${response.status}: ${text}`);
    }

    const data = await response.json();
    console.log(`[LLM] response round ${round + 1}`, data);
    const message = data.choices?.[0]?.message;
    const toolCalls = message?.tool_calls ?? [];

    // No more calls means the model considers the plan complete.
    if (toolCalls.length === 0) {
      if (plan.length === 0) throw new Error("empty_plan");
      return plan;
    }

    // Preserve the assistant tool-call message for the next API round.
    messages.push({
      role: "assistant",
      content: message.content ?? null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      const rawArguments = tc.function?.arguments ?? "{}";
      const params = typeof rawArguments === "string"
        ? JSON.parse(rawArguments)
        : rawArguments;
      const call: ToolCall = { name: tc.function.name, params };
      const signature = `${call.name}:${JSON.stringify(call.params)}`;

      if (seenCalls.has(signature)) {
        throw new Error(`LLM repeated a planned action: ${signature}`);
      }
      seenCalls.add(signature);
      plan.push(call);

      // This is a planning acknowledgement, not physical execution. It lets
      // sequential-tool models continue with dependent actions such as place().
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify({
          status: "added_to_plan",
          instruction: "Continue planning any remaining actions. Do not repeat completed actions.",
        }),
      });
    }
  }

  throw new Error(`LLM planning exceeded ${maxRounds} rounds`);
}
