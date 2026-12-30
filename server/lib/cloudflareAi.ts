import type { AskModel } from "./planText";

const MODEL = "@cf/openai/gpt-oss-20b";
const TIMEOUT_MS = 25_000;

export type AiBinding = {
  run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
};

type ChatReply = { choices?: Array<{ message?: { content?: string | null } }> };

export function createCloudflareModel(ai: AiBinding): AskModel {
  return async (instructions, text, schema) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("AI timed out")), TIMEOUT_MS);
    });
    try {
      const reply = (await Promise.race([
        ai.run(MODEL, {
          messages: [
            { role: "system", content: instructions },
            { role: "user", content: text },
          ],
          response_format: { type: "json_schema", json_schema: schema },
          reasoning_effort: "low",
          temperature: 0,
          max_tokens: 4000,
        }),
        timeout,
      ])) as ChatReply;
      const content = reply.choices?.[0]?.message?.content;
      if (!content) throw new Error("AI sent an empty reply");
      return content;
    } finally {
      clearTimeout(timer);
    }
  };
}
