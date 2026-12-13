/**
 * Claude (Opus 5.5) as writer and reviewer: JSON answers constrained by a JSON schema, optional images,
 * multi-turn revisions (the full assistant content goes back unchanged), server-side refusal fallback.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlockParam, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages";
import { readFileSync } from "node:fs";
import { CLAUDE_MODEL } from "./config";
import { sniffImage } from "./util";

let client: Anthropic | null = null;
const api = () => (client ??= new Anthropic({ maxRetries: 3, timeout: 20 * 60 * 1000 }));

export type Effort = "low" | "medium" | "high" | "xhigh";
/** schema null = free JSON (the schema is described in the system prompt and checked by code). */
export type Conversation = { system: string; schema: object | null; messages: BetaMessageParam[]; usd: number };

export function imageBlock(path: string): BetaContentBlockParam {
  const buf = readFileSync(path);
  return { type: "image", source: { type: "base64", media_type: sniffImage(buf), data: buf.toString("base64") } };
}

export function startConversation(system: string, schema: object | null): Conversation {
  return { system, schema, messages: [], usd: 0 };
}

/** Send one user turn and return the parsed JSON answer. The exchange is appended to the conversation. */
export async function ask<T>(conv: Conversation, content: string | BetaContentBlockParam[], effort: Effort): Promise<T> {
  conv.messages.push({ role: "user", content });
  const params = {
    model: CLAUDE_MODEL,
    max_tokens: 64000,
    system: conv.system,
    messages: conv.messages,
    thinking: { type: "adaptive" },
    output_config: conv.schema ? { effort, format: { type: "json_schema", schema: conv.schema } } : { effort },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
  // The installed SDK types lag the API for some of these fields; the request shape follows the current docs.
  const msg = await api().beta.messages.stream(params as never).finalMessage();
  const u = msg.usage;
  conv.usd += ((u.input_tokens ?? 0) * 4 + (u.output_tokens ?? 0) * 20 + (u.cache_read_input_tokens ?? 0) * 0.2 + (u.cache_creation_input_tokens ?? 0) * 5) / 1e6;
  if (msg.stop_reason === "refusal") throw new Error(`Claude declined (${(msg as { stop_details?: { category?: string } }).stop_details?.category ?? "no category"})`);
  if (msg.stop_reason === "max_tokens") throw new Error("Claude ran out of output tokens");
  conv.messages.push({ role: "assistant", content: msg.content as never });
  const text = msg.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
  try {
    if (!conv.schema) {
      const a = text.indexOf("{"), b = text.lastIndexOf("}");
      return JSON.parse(text.slice(a, b + 1)) as T;
    }
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Claude answer was not valid JSON: ${text.slice(0, 300)}`);
  }
}

/** One-shot question with a fresh conversation. */
export async function askOnce<T>(system: string, schema: object, content: string | BetaContentBlockParam[], effort: Effort): Promise<{ data: T; usd: number }> {
  const conv = startConversation(system, schema);
  const data = await ask<T>(conv, content, effort);
  return { data, usd: conv.usd };
}
