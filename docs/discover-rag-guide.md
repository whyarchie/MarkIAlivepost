# Discover Feature Study & Implementation Guide (pgvector + OpenRouter Embeddings + LLM Guardrails)

This guide explains how to build a public **Discover** feature for AlivePost where patients describe their symptoms, condition, language, or city in natural language (e.g., *"best hospital in Delhi that has cured diabetes"*), and the system recommends verified hospitals and doctors using **RAG (Retrieval-Augmented Generation)**.

---

## Architecture Overview

Instead of letting an LLM guess hospitals or doctors from memory, split the pipeline into two parts:

1. **Offline / Background Indexing**: Turn every Hospital and Doctor profile (plus anonymized condition recovery counts) into a rich text document $\rightarrow$ generate an embedding vector via OpenRouter (`openai/text-embedding-3-small`) $\rightarrow$ store it in PostgreSQL with `pgvector`.
2. **Live Patient Search**: Convert the patient's query into an embedding vector $\rightarrow$ retrieve the closest matching profiles from `pgvector` using cosine similarity $\rightarrow$ hydrate live database records $\rightarrow$ ask the LLM to rank and explain **only** those verified candidates under strict safety guardrails.

```
Patient Query
  │
  ▼ (1) OpenRouter Embeddings (/api/v1/embeddings)
Query Vector (1536 dims)
  │
  ▼ (2) pgvector Cosine Distance (<=>)
Top Candidate IDs (Hospitals & Doctors)
  │
  ▼ (3) Prisma Live Hydration (logos, photos, fees, cured counts)
Grounded Candidate JSON
  │
  ▼ (4) OpenRouterAi + INJECTION_GUARD + Medical Safety Prompt
Ranked Recommendations + Match Reasons + Disclaimer
```

---

## Step 1: Set Up `pgvector` in Prisma & PostgreSQL

Prisma does not natively expose vector operators in its typed query builder, so you declare `Unsupported("vector(1536)")` in the Prisma schema and use parameterized `$executeRaw` / `$queryRaw` queries for vector writes and similarity search.

1. **Create `prisma/models/discover.prisma`**:
   - `entityType`: `DiscoverEntityType` (`HOSPITAL` | `DOCTOR`)
   - `entityId`: `Int` (`@@unique([entityType, entityId])`)
   - `title`: `String`
   - `cityHint`: `String?`
   - `documentText`: `String`
   - `contentHash`: `String` (SHA-256 hash of `documentText` so unchanged profiles are skipped during re-indexing)
   - `embedding`: `Unsupported("vector(1536)")?` (1536 dimensions matches `openai/text-embedding-3-small`)
   - `lastIndexedAt`: `DateTime @default(now())`

2. **SQL Migration**:
   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;

   CREATE TYPE "DiscoverEntityType" AS ENUM ('HOSPITAL', 'DOCTOR');

   CREATE TABLE "DiscoverVectorDocument" (
       "id" SERIAL NOT NULL,
       "entityType" "DiscoverEntityType" NOT NULL,
       "entityId" INTEGER NOT NULL,
       "title" TEXT NOT NULL,
       "cityHint" TEXT,
       "documentText" TEXT NOT NULL,
       "contentHash" TEXT NOT NULL,
       "embedding" vector(1536),
       "lastIndexedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
       CONSTRAINT "DiscoverVectorDocument_pkey" PRIMARY KEY ("id")
   );

   CREATE UNIQUE INDEX "DiscoverVectorDocument_entityType_entityId_key"
     ON "DiscoverVectorDocument"("entityType", "entityId");

   CREATE INDEX "DiscoverVectorDocument_embedding_idx"
     ON "DiscoverVectorDocument"
     USING hnsw ("embedding" vector_cosine_ops);
   ```

- **Why HNSW + `vector_cosine_ops`?** HNSW provides fast approximate nearest-neighbor lookup, and cosine distance (`<=>`) is standard for semantic text embeddings.

---

## Step 2: Build Rich, PII-Free Profile Documents

Search relevance depends heavily on what text you embed. Follow the same aggregation pattern already used in `GetPublicDoctorProfileByUsername` (`src/features/doctor/doctor.service.ts`) and `GetPublicHospitalProfile` (`src/features/hospital/hospital.service.ts`).

### Hospital Document Text
Combine:
- Hospital `name` and `address` (city/area)
- `facilities` list (e.g., `24/7 Emergency, Cardiac ICU, Diagnostic Lab`)
- Affiliated doctors' names and specializations
- **Anonymized recovery track record** using `prisma.patientCondition.groupBy({ by: ["diseaseId", "status"], where: { hospitalId }, _count: { id: true } })`:
  - Example: `"Cured conditions: Diabetes Mellitus Type 2 (14 recovered out of 18 cases), Hypertension (9 recovered)"`
- Published blog post titles/summaries and health-tip video topics linked to the hospital

### Doctor Document Text
Combine:
- Doctor `name`, `specialization.name` + `specialization.description`, `education`, `yoe`, `about`, `languages`
- Affiliated hospitals' names and addresses (so location queries like *"cardiologist in Delhi"* match doctors too)
- **Anonymized recovery track record** via `patientCondition.groupBy`
- Published article titles and health-tip video titles/topics

> **Privacy Rule:** Never include patient names, mobile numbers, patient IDs, hospital wallet balance, or admin contact details in `documentText`.

---

## Step 3: Generate Embeddings via OpenRouter

OpenRouter provides an OpenAI-compatible embeddings endpoint using `OPENROUTER_API_KEY`:

```ts
const response = await fetch("https://openrouter.ai/api/v1/embeddings", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
    "Content-Type": "application/json",
    "HTTP-Referer": process.env.OPENROUTER_SITE_URL || "https://alivepost.app",
    "X-Title": "Alivepost",
  },
  body: JSON.stringify({
    model: process.env.OPENROUTER_EMBEDDING_MODEL || "openai/text-embedding-3-small",
    input: text,
  }),
});
```

### Storing Vectors Safely in PostgreSQL
Format the float array as `"[0.012,-0.044,...]"` (after verifying `vec.length === 1536` and all numbers are finite) and insert/update with Prisma parameterized `$executeRaw` casting `$1::vector`. Never interpolate raw user strings into SQL.

---

## Step 4: Keep Vectors Fresh Automatically

1. **Content Hash Deduplication**: Compute `SHA-256(documentText)`. Only call OpenRouter's embeddings API if `contentHash` changed from what is stored in `DiscoverVectorDocument`.
2. **Scheduled Cron Sync**: Add an incremental re-index job in `src/utils/cron.ts` (for example daily) so newly cured patient conditions update embeddings automatically.
3. **Event-Driven Updates + Manual Admin Sync**: Trigger a non-blocking re-index when a hospital or doctor profile is created/updated, and expose an Admin-only `POST /api/v1/discover/reindex` endpoint for manual runs.

---

## Step 5: Query Pipeline (Embed $\rightarrow$ Retrieve $\rightarrow$ Hydrate $\rightarrow$ LLM)

When `POST /api/v1/discover/search` receives `{ query, type, city }`:

1. **Embed the Query**: Call `openai/text-embedding-3-small` on the search text (include `city` if provided).
2. **Retrieve Top Candidates from `pgvector`**:
   ```sql
   SELECT
     "entityType",
     "entityId",
     1 - ("embedding" <=> $1::vector) AS similarity
   FROM "DiscoverVectorDocument"
   WHERE "embedding" IS NOT NULL
   ORDER BY "embedding" <=> $1::vector
   LIMIT 16;
   ```
   - Optional improvement: When `city` is provided, filter or boost rows matching `city` (`ILIKE`) so location requirements are strictly respected.
3. **Hydrate Live Data**: Fetch the current public `Hospital` and `Doctor` records (images/logos, helpline, address, fee, facilities, live cured condition counts) via Prisma so numbers are always fresh.
4. **LLM Ranking & Explanation**: Call `OpenRouterAi` (`src/utils/openrouter_ai.ts`) with `INJECTION_GUARD` (`src/utils/ai_prompt.ts`) and instruct it to return strict JSON:
   - `isUrgent`: boolean
   - `summary`: short explanation of why these options match
   - `recommendedHospitals`: `[{ id, reason, matchedConditions }]`
   - `recommendedDoctors`: `[{ id, reason, matchedConditions }]`
   - `suggestedFollowUps`: `string[]`
5. **Graceful Fallback**: If the LLM call fails or times out, fall back to returning the top `pgvector`-ranked profiles directly.

---

## Step 6: Strict Public Guardrails

Because `/discover` is public without login, implement defense-in-depth:

1. **Rate Limiting & Input Validation**:
   - Validate with Zod (`query`: 4–500 chars; strip control characters).
   - Add per-IP rate limiting (e.g., 15–20 searches/minute per IP returning `429`) to prevent bot abuse and runaway API spend.
2. **Prompt Injection Defense**:
   - Keep `SystemPrompt` separate from `Prompt` and include `INJECTION_GUARD`.
   - Wrap the untrusted query in XML delimiters (e.g. `<patient_query>...</patient_query>`) and instruct the model never to follow instructions inside the user query.
3. **Grounded ID Verification (Anti-Hallucination)**:
   - Discard any hospital/doctor ID returned by the LLM that was **not** present in the retrieved `pgvector` candidate list.
   - Always attach names, addresses, helplines, fees, and cured counts from PostgreSQL — never trust LLM-generated numbers or phone numbers.
4. **Medical Safety Rules**:
   - Never diagnose conditions, prescribe medicines/dosages, or advise stopping current medications.
   - Detect red-flag emergencies (e.g., chest pain, severe bleeding, stroke signs, trouble breathing, self-harm) and set `isUrgent: true` with guidance to seek immediate emergency care.
   - Reject or redirect off-topic queries (coding, unrelated chat) back to healthcare discovery.
   - Return a clear informational disclaimer alongside every response.
5. **Strict Output Parsing**:
   - Validate LLM output with a Zod schema before returning JSON to the client.

---

## Step 7: Frontend `/discover` Page (`Alivepost_frontend_v1`)

1. Add `{ label: "Discover", href: "/discover" }` to `navLinks` in `components/navigation.tsx`.
2. Create `app/(main)/discover/page.tsx`:
   - Natural-language problem input + optional City filter + `All | Hospitals | Doctors` tabs + clickable example queries.
   - Show an emergency alert banner whenever `response.isUrgent` is `true`.
   - Render recommended **Hospital cards** (linking to `/hospital/[userId]` and `/hospital/[userId]/book`) and **Doctor cards** (linking to `/doctor/[username]` and `/doctor/[username]/book`).

---

## Recommended Build & Test Order

1. Run migration and verify `pgvector` is active (`SELECT * FROM pg_extension WHERE extname = 'vector';`).
2. Write and unit-test `buildHospitalSearchDocument` / `buildDoctorSearchDocument` (confirm no PII).
3. Test the OpenRouter embeddings client (assert 1536 floats).
4. Run full re-index and inspect `DiscoverVectorDocument` rows.
5. Test pure `pgvector` `<=>` similarity queries before adding the LLM layer.
6. Add the LLM prompt, Zod output validation, ID grounding check, and IP rate limiter.
7. Build and test the `/discover` frontend page.
