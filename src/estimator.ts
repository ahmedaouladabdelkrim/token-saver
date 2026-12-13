import { get_encoding } from "tiktoken";

const encoder = get_encoding("cl100k_base");
export function tokens(text: string): number {
  return encoder.encode_ordinary(text).length;
}

export function stats(before: number, after: number): string {
  const format = (n: number) => n.toLocaleString("en-US");
  const percent = before ? Math.round(100 * (before - after) / before) : 0;
  return `Original: ${format(before)} tokens -> Compressed: ${format(after)} tokens (${percent}% saved)`;
}
