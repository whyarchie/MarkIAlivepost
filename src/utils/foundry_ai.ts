import Anthropic, { betaRefusalFallbackMiddleware } from "@anthropic-ai/sdk";
import AnthropicFoundry from "@anthropic-ai/foundry-sdk";
import { AppError } from "./AppError";
import { INJECTION_GUARD, type AiPrompt } from "./ai_prompt";

// Claude on Microsoft Foundry (selected with AI_PROVIDER=foundry).
//
// Env:
//   ANTHROPIC_FOUNDRY_API_KEY   - Foundry resource key (required)
//   ANTHROPIC_FOUNDRY_RESOURCE  - resource name, i.e. https://{resource}.services.ai.azure.com
//   ANTHROPIC_FOUNDRY_BASE_URL  - alternative to RESOURCE: full base URL ending in /anthropic/
//   FOUNDRY_MODEL               - deployment name (default claude-opus-5-5)
//   FOUNDRY_EFFORT              - low | medium | high | xhigh | max (default low)
//   FOUNDRY_MAX_TOKENS          - default 16000
//   FOUNDRY_FALLBACK_MODEL      - optional deployment to retry on if the model refuses
const DEFAULT_MODEL = "claude-opus-5-5";
// Thinking can't be disabled on Opus 5.5 and its tokens count toward max_tokens,
// so this is higher than the OpenRouter cap to leave room for the JSON answer.
const DEFAULT_MAX_TOKENS = 16000;
// Our tasks are structured-JSON summarisation, which doesn't need deep reasoning.
const DEFAULT_EFFORT = "low";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];

let client: AnthropicFoundry | undefined;

function getClient(): AnthropicFoundry {
  if (client) return client;
  if (!process.env.ANTHROPIC_FOUNDRY_API_KEY) {
    throw new AppError("AI is not configured (ANTHROPIC_FOUNDRY_API_KEY missing)", 500);
  }
  if (!process.env.ANTHROPIC_FOUNDRY_RESOURCE && !process.env.ANTHROPIC_FOUNDRY_BASE_URL) {
    throw new AppError(
      "AI is not configured (set ANTHROPIC_FOUNDRY_RESOURCE or ANTHROPIC_FOUNDRY_BASE_URL)",
      500,
    );
  }
  const fallbackModel = process.env.FOUNDRY_FALLBACK_MODEL?.trim();
  // API key, resource and base URL are read from the env vars above by the SDK.
  client = new AnthropicFoundry({
    middleware: fallbackModel ? [betaRefusalFallbackMiddleware([{ model: fallbackModel }])] : [],
  });
  return client;
}

export default async function FoundryAi({ SystemPrompt, Prompt }: AiPrompt): Promise<string> {
  const model = process.env.FOUNDRY_MODEL?.trim() || DEFAULT_MODEL;

  const parsedMaxTokens = Number(process.env.FOUNDRY_MAX_TOKENS);
  const maxTokens =
    Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0
      ? Math.floor(parsedMaxTokens)
      : DEFAULT_MAX_TOKENS;

  const envEffort = process.env.FOUNDRY_EFFORT?.trim().toLowerCase();
  const effort: Effort = EFFORTS.includes(envEffort as Effort)
    ? (envEffort as Effort)
    : DEFAULT_EFFORT;

  let response: Anthropic.Beta.BetaMessage;
  try {
    // Beta namespace so the optional refusal-fallback middleware can apply.
    // No temperature: Opus 5.5 rejects sampling params.
    response = await getClient().beta.messages.create({
      model,
      max_tokens: maxTokens,
      output_config: { effort },
      system: `${SystemPrompt}\n\n${INJECTION_GUARD}`,
      messages: [{ role: "user", content: Prompt }],
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof Anthropic.APIError) {
      throw new AppError(
        `AI request failed (${error.status ?? "network"}): ${error.message.slice(0, 300)}`,
        502,
      );
    }
    throw error;
  }

  if (response.stop_reason === "refusal") {
    throw new AppError(
      `AI declined the request (${response.stop_details?.category ?? "unknown"})`,
      502,
    );
  }
  // Same contract as OpenRouter: never hand truncated JSON to callers that cache it.
  if (response.stop_reason === "max_tokens") {
    throw new AppError("AI response was truncated (stop_reason: max_tokens)", 502);
  }

  return response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}
