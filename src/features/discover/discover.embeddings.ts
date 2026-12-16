import { AppError } from "../../utils/AppError.ts";

export const OPENROUTER_EMBEDDINGS_URL = "https://openrouter.ai/api/v1/embeddings";
export const DEFAULT_EMBEDDING_MODEL = "openai/text-embedding-3-small";
export const EMBEDDING_DIMENSIONS = 1536;

const DEFAULT_TIMEOUT_MS = 15_000;

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type GenerateEmbeddingOptions = {
  model?: string;
  apiKey?: string;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
};

/**
 * Ensures an embedding vector matches the `vector(1536)` column definition
 * and contains only finite numbers before formatting or storing in PostgreSQL.
 */
export function validateEmbeddingVector(vector: unknown): number[] {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS) {
    const actualLength = Array.isArray(vector) ? vector.length : typeof vector;
    throw new AppError(
      `Invalid embedding dimensions: expected ${EMBEDDING_DIMENSIONS}, got ${actualLength}`,
      502,
    );
  }

  for (let i = 0; i < vector.length; i++) {
    const value = vector[i];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new AppError(`Invalid non-finite embedding value at index ${i}`, 502);
    }
  }

  return vector as number[];
}

/**
 * Formats a validated float array as PostgreSQL pgvector text literal `[x1,x2,...]`
 * so it can be passed as a parameterized `$1::vector` SQL argument.
 */
export function formatVectorLiteral(vector: number[]): string {
  const validated = validateEmbeddingVector(vector);
  return `[${validated.join(",")}]`;
}

/**
 * Generates a 1536-dimensional semantic embedding via OpenRouter's
 * OpenAI-compatible `/api/v1/embeddings` endpoint.
 */
export async function generateEmbedding(
  text: string,
  options: GenerateEmbeddingOptions = {},
): Promise<number[]> {
  const normalizedInput = text.trim();
  if (!normalizedInput) {
    throw new AppError("Cannot generate embedding for empty text", 400);
  }

  const apiKey = options.apiKey ?? process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new AppError("AI is not configured (OPENROUTER_API_KEY missing)", 500);
  }

  const model =
    options.model ??
    process.env.OPENROUTER_EMBEDDING_MODEL?.trim() ??
    DEFAULT_EMBEDDING_MODEL;

  const fetchFn = options.fetchImpl ?? fetch;
  const signal = options.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS);

  const response = await fetchFn(OPENROUTER_EMBEDDINGS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.OPENROUTER_SITE_URL || "https://alivepost.com",
      "X-Title": "Alivepost",
    },
    body: JSON.stringify({
      model,
      input: normalizedInput,
    }),
    signal,
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new AppError(
      `Embeddings request failed (${response.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      502,
    );
  }

  const payload = (await response.json()) as {
    data?: Array<{ embedding?: unknown }>;
  };

  return validateEmbeddingVector(payload.data?.[0]?.embedding);
}
