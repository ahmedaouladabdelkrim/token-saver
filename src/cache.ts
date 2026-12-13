export function cachedText(text: string) {
  return { type: "text", text, cache_control: { type: "ephemeral" } };
}
