import { createHash } from "node:crypto";
import { extractPlainText, sanitizeBlogHtml } from "../blog/blog.sanitize.ts";

export type DiscoverEntityTypeValue = "HOSPITAL" | "DOCTOR" | "BLOG_POST";

export type DiscoverDocumentPayload = {
  entityType: DiscoverEntityTypeValue;
  entityId: number;
  title: string;
  cityHint: string | null;
  documentText: string;
  contentHash: string;
};

export type TreatedConditionSummary = {
  name: string;
  type: "CHRONIC" | "ACUTE";
  curedCount: number;
  totalCount: number;
};

export type BlogHighlightInput = {
  title: string;
  summary: string;
  disease?: { name: string } | null;
};

export type VideoHighlightInput = {
  title: string;
  topic?: string | null;
  disease?: { name: string } | null;
};

export type BlogSearchDocumentInput = {
  id: number;
  title: string;
  summary: string;
  content: string;
  disease?: {
    name: string;
    type: "CHRONIC" | "ACUTE";
    description?: string | null;
  } | null;
  doctor?: {
    name: string;
    username: string;
    yoe?: number;
    specialization?: { name: string } | null;
  } | null;
  hospital?: {
    name: string;
    address: string;
  } | null;
};

export type HospitalSearchDocumentInput = {
  id: number;
  name: string;
  address: string;
  facilities?: string[];
  doctors?: Array<{
    name: string;
    yoe?: number;
    specialization?: { name: string } | null;
  }>;
  treatedConditions?: TreatedConditionSummary[];
  blogPosts?: BlogHighlightInput[];
  videos?: VideoHighlightInput[];
};

export type DoctorSearchDocumentInput = {
  id: number;
  name: string;
  yoe: number;
  about?: string | null;
  education?: string[];
  languages?: string[];
  specialization: {
    name: string;
    description?: string | null;
  };
  hospitals?: Array<{
    name: string;
    address: string;
  }>;
  treatedConditions?: TreatedConditionSummary[];
  blogPosts?: BlogHighlightInput[];
  videos?: VideoHighlightInput[];
};

const MAX_DOCUMENT_CHARS = 8000;
const MAX_BLOG_BODY_CHARS = 5500;

function normalizeText(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").trim();
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
}

/**
 * Computes a deterministic SHA-256 hash so the indexer can skip calling
 * the embeddings API when an entity's searchable text has not changed.
 */
export function computeContentHash(documentText: string): string {
  return createHash("sha256").update(documentText, "utf8").digest("hex");
}

function htmlToSearchText(html: string): string {
  const sanitized = sanitizeBlogHtml(html);
  return extractPlainText(sanitized);
}

function formatTreatedConditions(
  conditions: TreatedConditionSummary[] | undefined,
): string | null {
  if (!conditions?.length) return null;
  const parts = conditions
    .map((item) => {
      const name = normalizeText(item.name);
      if (!name) return "";
      const recoveredPart =
        item.curedCount > 0
          ? `${item.curedCount} recovered out of ${item.totalCount} cases`
          : `${item.totalCount} cases treated`;
      return `${name} [${item.type}] (${recoveredPart})`;
    })
    .filter(Boolean);

  return parts.length ? `Conditions Treated & Outcomes: ${parts.join("; ")}` : null;
}

function formatBlogHighlights(
  posts: BlogHighlightInput[] | undefined,
  label: string,
): string | null {
  if (!posts?.length) return null;
  const parts = posts
    .map((post) => {
      const title = normalizeText(post.title);
      const summary = normalizeText(post.summary);
      const disease = normalizeText(post.disease?.name);
      if (!title && !summary) return "";
      const tag = disease ? ` [${disease}]` : "";
      return summary ? `${title}${tag} - ${summary}` : `${title}${tag}`;
    })
    .filter(Boolean);

  return parts.length ? `${label}: ${parts.join(" | ")}` : null;
}

function formatVideoHighlights(
  videos: VideoHighlightInput[] | undefined,
): string | null {
  if (!videos?.length) return null;
  const parts = videos
    .map((video) => {
      const title = normalizeText(video.title);
      const topic = normalizeText(video.topic);
      const disease = normalizeText(video.disease?.name);
      if (!title) return "";
      const extras = [topic, disease].filter(Boolean).join(", ");
      return extras ? `${title} (${extras})` : title;
    })
    .filter(Boolean);

  return parts.length ? `Health-Tip Videos: ${parts.join(" | ")}` : null;
}

function finalizeDocument(
  entityType: DiscoverEntityTypeValue,
  entityId: number,
  title: string,
  cityHint: string | null,
  lines: Array<string | null | undefined>,
): DiscoverDocumentPayload {
  const cleanedLines = lines
    .map((line) => normalizeText(line))
    .filter(Boolean);

  const documentText = truncateText(cleanedLines.join("\n"), MAX_DOCUMENT_CHARS);

  return {
    entityType,
    entityId,
    title: normalizeText(title) || `${entityType} #${entityId}`,
    cityHint: normalizeText(cityHint) || null,
    documentText,
    contentHash: computeContentHash(documentText),
  };
}

/**
 * Builds the PII-free searchable text document for a published recovery blog post,
 * including its linked disease, doctor, and hospital location so symptom queries
 * match relevant stories and resolve back to the care team.
 */
export function buildBlogSearchDocument(
  input: BlogSearchDocumentInput,
): DiscoverDocumentPayload {
  const plainBody = truncateText(htmlToSearchText(input.content), MAX_BLOG_BODY_CHARS);

  const diseaseLine = input.disease
    ? `Condition / Disease: ${normalizeText(input.disease.name)} (${input.disease.type})${
        normalizeText(input.disease.description)
          ? ` - ${normalizeText(input.disease.description)}`
          : ""
      }`
    : null;

  const doctorDetails = input.doctor
    ? [
        normalizeText(input.doctor.specialization?.name),
        typeof input.doctor.yoe === "number" ? `${input.doctor.yoe} years experience` : "",
      ]
        .filter(Boolean)
        .join(", ")
    : "";

  const doctorLine = input.doctor
    ? `Treating Doctor: ${normalizeText(input.doctor.name)}${
        doctorDetails ? ` (${doctorDetails})` : ""
      }`
    : null;

  const hospitalLine = input.hospital
    ? `Associated Hospital: ${normalizeText(input.hospital.name)}${
        normalizeText(input.hospital.address)
          ? ` (${normalizeText(input.hospital.address)})`
          : ""
      }`
    : null;

  return finalizeDocument(
    "BLOG_POST",
    input.id,
    input.title,
    input.hospital?.address ?? null,
    [
      "Entity Type: Patient Recovery Story & Medical Blog",
      `Title: ${normalizeText(input.title)}`,
      diseaseLine,
      normalizeText(input.summary) ? `Summary: ${normalizeText(input.summary)}` : null,
      doctorLine,
      hospitalLine,
      plainBody ? `Recovery Details: ${plainBody}` : null,
    ],
  );
}

/**
 * Builds the PII-free searchable text document for a Hospital profile.
 */
export function buildHospitalSearchDocument(
  input: HospitalSearchDocumentInput,
): DiscoverDocumentPayload {
  const facilities = input.facilities?.map(normalizeText).filter(Boolean) ?? [];
  const doctors =
    input.doctors
      ?.map((doc) => {
        const name = normalizeText(doc.name);
        if (!name) return "";
        const spec = normalizeText(doc.specialization?.name);
        const exp = typeof doc.yoe === "number" ? `${doc.yoe} yrs` : "";
        const meta = [spec, exp].filter(Boolean).join(", ");
        return meta ? `${name} (${meta})` : name;
      })
      .filter(Boolean) ?? [];

  return finalizeDocument(
    "HOSPITAL",
    input.id,
    input.name,
    input.address,
    [
      "Entity Type: Hospital",
      `Hospital Name: ${normalizeText(input.name)}`,
      normalizeText(input.address) ? `Location: ${normalizeText(input.address)}` : null,
      facilities.length ? `Facilities: ${facilities.join(", ")}` : null,
      doctors.length ? `Doctors & Specializations: ${doctors.join("; ")}` : null,
      formatTreatedConditions(input.treatedConditions),
      formatBlogHighlights(input.blogPosts, "Published Recovery Blogs"),
      formatVideoHighlights(input.videos),
    ],
  );
}

/**
 * Builds the PII-free searchable text document for a Doctor profile.
 */
export function buildDoctorSearchDocument(
  input: DoctorSearchDocumentInput,
): DiscoverDocumentPayload {
  const education = input.education?.map(normalizeText).filter(Boolean) ?? [];
  const languages = input.languages?.map(normalizeText).filter(Boolean) ?? [];
  const hospitals =
    input.hospitals
      ?.map((hospital) => {
        const name = normalizeText(hospital.name);
        const address = normalizeText(hospital.address);
        if (!name) return "";
        return address ? `${name} (${address})` : name;
      })
      .filter(Boolean) ?? [];

  const cityHint =
    input.hospitals?.map((h) => normalizeText(h.address)).filter(Boolean).join(" | ") ||
    null;

  const specDesc = normalizeText(input.specialization.description);

  return finalizeDocument(
    "DOCTOR",
    input.id,
    input.name,
    cityHint,
    [
      "Entity Type: Doctor",
      `Doctor Name: ${normalizeText(input.name)}`,
      `Specialization: ${normalizeText(input.specialization.name)}${
        specDesc ? ` - ${specDesc}` : ""
      }`,
      `Experience: ${input.yoe} years`,
      education.length ? `Education: ${education.join(", ")}` : null,
      languages.length ? `Languages: ${languages.join(", ")}` : null,
      normalizeText(input.about) ? `About: ${normalizeText(input.about)}` : null,
      hospitals.length ? `Affiliated Hospitals: ${hospitals.join("; ")}` : null,
      formatTreatedConditions(input.treatedConditions),
      formatBlogHighlights(input.blogPosts, "Published Articles"),
      formatVideoHighlights(input.videos),
    ],
  );
}
