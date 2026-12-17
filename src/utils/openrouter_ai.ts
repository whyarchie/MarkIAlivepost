import { AppError } from "./AppError";
import { INJECTION_GUARD, type AiPrompt } from "./ai_prompt";
import FoundryAi from "./foundry_ai";

// OpenRouter is OpenAI-compatible, so we call it directly with fetch — no SDK
// dependency. The model is env-configurable (OPENROUTER_MODEL) so it can be
// tuned without a code change; the default below is a strong, cost-effective
// model for our structured-JSON summarization tasks (patient summary and
// hospital overview). Alternatives worth trying via the env var:
//   - anthropic/claude-haiku-4.5   (higher quality instruction-following/JSON)
//   - anthropic/claude-sonnet-5    (top-tier, pricier)
//   - openai/gpt-4o-mini           (cheaper)
//   - google/gemini-2.5-flash-lite (cheapest)
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "google/gemini-3.8-flash";

// Cap the completion length. When max_tokens is omitted, OpenRouter reserves
// credits for the model's full output ceiling (e.g. 65535 for gemini-2.5-flash)
// and rejects the request with a 402 if the balance can't cover that worst case,
// even though our JSON summaries use only a fraction of it. 18000 leaves
// headroom for low-effort reasoning tokens plus the structured JSON answer
// while staying well within a small credit balance. Override with
// OPENROUTER_MAX_TOKENS if a model/task needs more headroom.
const DEFAULT_MAX_TOKENS = 18000;

// Our tasks are structured-JSON summarisation, which doesn't need deep reasoning.
// Some endpoints (e.g. gemini-3.8-flash) require reasoning and reject
// `enabled: false` with a 400, so we default to "low" effort (override with
// OPENROUTER_REASONING_EFFORT=none|minimal|low|medium|high|xhigh|max).
const DEFAULT_REASONING_EFFORT = "low";
const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

function resolveReasoningConfig(): {
  reasoning: { enabled: false } | { effort: Exclude<ReasoningEffort, "none">; exclude: true };
  hasExplicitEffort: boolean;
} {
  const envEffort = process.env.OPENROUTER_REASONING_EFFORT?.trim().toLowerCase();
  const hasExplicitEffort = Boolean(
    envEffort && REASONING_EFFORTS.includes(envEffort as ReasoningEffort),
  );
  const effort: ReasoningEffort = hasExplicitEffort
    ? (envEffort as ReasoningEffort)
    : DEFAULT_REASONING_EFFORT;

  if (effort === "none") {
    return { reasoning: { enabled: false }, hasExplicitEffort };
  }
  return { reasoning: { effort, exclude: true }, hasExplicitEffort };
}

async function sendOpenRouterRequest(apiKey: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      // Optional attribution headers OpenRouter uses for its dashboard/rankings.
      "HTTP-Referer": process.env.OPENROUTER_SITE_URL || "https://alivepost.app",
      "X-Title": "Alivepost",
    },
    body: JSON.stringify(body),
  });
}

function buildRequestBody(): Record<string, unknown> {
  const model = process.env.OPENROUTER_MODEL || DEFAULT_MODEL;

  const parsedMaxTokens = Number(process.env.OPENROUTER_MAX_TOKENS);
  const maxTokens =
    Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0
      ? Math.floor(parsedMaxTokens)
      : DEFAULT_MAX_TOKENS;

  return {
    model,
    // Low temperature keeps the structured JSON output stable and parseable.
    temperature: 0.2,
    // Explicit cap avoids OpenRouter reserving credits for the model's full
    // output ceiling, which triggers a 402 on low balances (see note above).
    max_tokens: maxTokens,
  };
}

function buildMessages({ SystemPrompt, Prompt }: AiPrompt) {
  // A separate system/user split gives the system prompt inherent priority.
  return [
    { role: "system", content: `${SystemPrompt}\n\n${INJECTION_GUARD}` },
    { role: "user", content: Prompt },
  ];
}

function resolveProvider(): string {
  return (process.env.AI_PROVIDER || "openrouter").trim().toLowerCase();
}

function assertOpenRouterProvider(provider: string): void {
  if (provider !== "openrouter") {
    throw new AppError(`Unknown AI_PROVIDER "${provider}" (use "openrouter" or "foundry")`, 500);
  }
}

function getApiKey(): string {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new AppError("AI is not configured (OPENROUTER_API_KEY missing)", 500);
  }
  return apiKey;
}

// AI_PROVIDER picks the backend: "openrouter" (default) or "foundry"
// (Claude on Microsoft Foundry, see foundry_ai.ts). Callers keep importing this
// module either way, so switching is an .env change only.
export default async function OpenRouterAi(input: AiPrompt): Promise<string> {
  const provider = resolveProvider();
  if (provider === "foundry") return FoundryAi(input);
  assertOpenRouterProvider(provider);
  return callOpenRouter(input);
}

async function callOpenRouter(input: AiPrompt): Promise<string> {
  const apiKey = getApiKey();
  const baseBody = {
    ...buildRequestBody(),
    messages: buildMessages(input),
  };

  const { reasoning, hasExplicitEffort } = resolveReasoningConfig();

  let response = await sendOpenRouterRequest(apiKey, { ...baseBody, reasoning });

  if (!response.ok) {
    let detail = await response.text().catch(() => "");
    // Some non-reasoning endpoints reject the `reasoning` parameter with a 400.
    // When using the default config, retry once without `reasoning`.
    if (
      !hasExplicitEffort &&
      response.status === 400 &&
      /reasoning/i.test(detail) &&
      !/mandatory/i.test(detail)
    ) {
      response = await sendOpenRouterRequest(apiKey, baseBody);
      if (!response.ok) {
        detail = await response.text().catch(() => "");
      }
    }
    if (!response.ok) {
      throw new AppError(
        `AI request failed (${response.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
        502,
      );
    }
  }

  const data = (await response.json()) as {
    choices?: {
      message?: { content?: string };
      finish_reason?: string;
      error?: { code?: number; message?: string };
    }[];
  };

  const choice = data.choices?.[0];

  // OpenRouter can answer HTTP 200 yet attach a per-choice error (e.g. an
  // upstream 429 rate limit) alongside PARTIAL content. Treat that as a failure —
  // never hand the partial text to callers, who would cache the garbage.
  if (choice?.error) {
    throw new AppError(
      `AI upstream error (${choice.error.code ?? "unknown"}): ${String(choice.error.message ?? "").slice(0, 200)}`,
      502,
    );
  }

  // A non-"stop" finish (e.g. "length") means the model was cut off mid-answer —
  // for our structured-JSON tasks that yields unparseable partial output, which
  // callers might otherwise cache. Fail loudly so the caller can retry/keep the
  // previous good result instead of storing garbage.
  if (choice?.finish_reason && choice.finish_reason !== "stop") {
    throw new AppError(
      `AI response was truncated (finish_reason: ${choice.finish_reason})`,
      502,
    );
  }
  console.log(choice?.message?.content)
  // Empty string is safe: both callers' parsers tolerate an empty/blank response.
  return choice?.message?.content ?? "";
}

export type StreamTextOptions = {
  maxTokens?: number;
  onDelta: (delta: string) => void;
};

/**
 * Streaming variant for prose-only answers (e.g. the Discover summary that
 * renders before recommendation cards are ready). Emits each text delta via
 * `onDelta` and resolves with the full accumulated text.
 *
 * Foundry falls back to a non-streaming call that emits a single delta.
 */
export async function streamOpenRouterText(
  input: AiPrompt,
  options: StreamTextOptions,
): Promise<string> {
  const provider = resolveProvider();
  if (provider === "foundry") {
    const text = await FoundryAi(input);
    if (text) options.onDelta(text);
    return text;
  }
  assertOpenRouterProvider(provider);

  const apiKey = getApiKey();
  const baseBody: Record<string, unknown> = {
    ...buildRequestBody(),
    messages: buildMessages(input),
    stream: true,
  };
  if (options.maxTokens && options.maxTokens > 0) {
    baseBody.max_tokens = Math.floor(options.maxTokens);
  }

  const { reasoning, hasExplicitEffort } = resolveReasoningConfig();

  let response = await sendOpenRouterRequest(apiKey, { ...baseBody, reasoning });

  if (!response.ok) {
    let detail = await response.text().catch(() => "");
    if (
      !hasExplicitEffort &&
      response.status === 400 &&
      /reasoning/i.test(detail) &&
      !/mandatory/i.test(detail)
    ) {
      response = await sendOpenRouterRequest(apiKey, baseBody);
      if (!response.ok) {
        detail = await response.text().catch(() => "");
      }
    }
    if (!response.ok) {
      throw new AppError(
        `AI request failed (${response.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
        502,
      );
    }
  }

  if (!response.body) {
    throw new AppError("AI streaming response had no body", 502);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let finished = false;

  const processEvent = (eventText: string): void => {
    const dataLines = eventText
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());
    if (!dataLines.length) return;
    const payload = dataLines.join("\n");
    if (payload === "[DONE]") {
      finished = true;
      return;
    }
    let chunk: {
      choices?: {
        delta?: { content?: string };
        error?: { code?: number; message?: string };
      }[];
      error?: { code?: number; message?: string };
    };
    try {
      chunk = JSON.parse(payload);
    } catch {
      return;
    }
    if (chunk.error) {
      throw new AppError(
        `AI upstream error (${chunk.error.code ?? "unknown"}): ${String(chunk.error.message ?? "").slice(0, 200)}`,
        502,
      );
    }
    const choice = chunk.choices?.[0];
    if (choice?.error) {
      throw new AppError(
        `AI upstream error (${choice.error.code ?? "unknown"}): ${String(choice.error.message ?? "").slice(0, 200)}`,
        502,
      );
    }
    const delta = choice?.delta?.content;
    if (delta) {
      fullText += delta;
      options.onDelta(delta);
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const eventText = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        processEvent(eventText);
        boundary = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      processEvent(buffer);
    }
  } finally {
    reader.cancel().catch(() => {});
  }

  if (!finished && !fullText) {
    throw new AppError("AI streaming response ended without content", 502);
  }

  return fullText;
}
