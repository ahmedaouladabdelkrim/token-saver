import { cachedText } from "../cache.js";
import { invoke } from "./process.js";

export const runClaude = (input: string) => invoke("claude", ["-p"], input);

export async function runCachedClaude(context: string, prompt: string) {
  const key = process.env.ANTHROPIC_API_KEY;
  const model = process.env.ANTHROPIC_MODEL;
  if (!key || !model) throw new Error("Set ANTHROPIC_API_KEY and ANTHROPIC_MODEL for --api.");
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model, max_tokens: 4096,
      system: [cachedText("Use the supplied file excerpts as reference material for the user's task.")],
      messages: [{ role: "user", content: [cachedText(context), { type: "text", text: prompt }] }]
    })
  });
  if (!response.ok) throw new Error(`Anthropic HTTP ${response.status}: ${await response.text()}`);
  const data = await response.json() as {content: {type: string, text?: string}[], usage: object};
  for (const block of data.content) if (block.type === "text") console.log(block.text);
  console.error("Anthropic usage:", JSON.stringify(data.usage));
}
