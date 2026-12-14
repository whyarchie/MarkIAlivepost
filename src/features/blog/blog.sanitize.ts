const DROP_WITH_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "noscript",
  "template",
  "form",
  "input",
  "textarea",
  "button",
  "select",
]);

const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "hr",
  "div",
  "span",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "mark",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "a",
  "img",
  "figure",
  "figcaption",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);

const SAFE_URL_PROTOCOLS = ["http:", "https:", "mailto:", "tel:"];
const SAFE_IMG_PROTOCOLS = ["http:", "https:"];

const SAFE_CLASS_RE = /^[a-zA-Z0-9_-\s]{1,120}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

export function isSafeLinkUrl(raw: string): boolean {
  const trimmed = decodeBasicEntities(raw).trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return SAFE_URL_PROTOCOLS.includes(parsed.protocol);
  } catch {
    return false;
  }
}

export function isSafeImageUrl(raw: string): boolean {
  const trimmed = decodeBasicEntities(raw).trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/api/v1/blog/images/")) return true;
  try {
    const parsed = new URL(trimmed);
    return SAFE_IMG_PROTOCOLS.includes(parsed.protocol);
  } catch {
    return false;
  }
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const name = match[1]!.toLowerCase();
    if (name.startsWith("on")) continue;
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[name] = decodeBasicEntities(value);
  }
  return attrs;
}

function sanitizeTagAttributes(
  tag: string,
  attrs: Record<string, string>,
): string {
  const out: string[] = [];

  if (tag === "a") {
    if (attrs.href && isSafeLinkUrl(attrs.href)) {
      out.push(`href="${escapeAttr(attrs.href.trim())}"`);
      if (attrs.target === "_blank") {
        out.push('target="_blank"');
        out.push('rel="noopener noreferrer"');
      }
    }
    if (attrs.title) {
      out.push(`title="${escapeAttr(attrs.title.trim().slice(0, 200))}"`);
    }
  } else if (tag === "img") {
    if (!attrs.src || !isSafeImageUrl(attrs.src)) {
      return "__DROP_TAG__";
    }
    out.push(`src="${escapeAttr(attrs.src.trim())}"`);
    out.push(`alt="${escapeAttr((attrs.alt ?? "").trim().slice(0, 300))}"`);
    if (attrs.title) {
      out.push(`title="${escapeAttr(attrs.title.trim().slice(0, 200))}"`);
    }
    if (attrs["data-image-id"] && UUID_RE.test(attrs["data-image-id"].trim())) {
      out.push(`data-image-id="${attrs["data-image-id"].trim()}"`);
    }
    if (attrs.width && /^\d{1,4}$/.test(attrs.width.trim())) {
      out.push(`width="${attrs.width.trim()}"`);
    }
    if (attrs.height && /^\d{1,4}$/.test(attrs.height.trim())) {
      out.push(`height="${attrs.height.trim()}"`);
    }
    if (attrs.class && SAFE_CLASS_RE.test(attrs.class.trim())) {
      out.push(`class="${escapeAttr(attrs.class.trim())}"`);
    }
  } else if (
    attrs.class &&
    SAFE_CLASS_RE.test(attrs.class.trim()) &&
    ["figure", "figcaption", "p", "div", "span", "blockquote", "h1", "h2", "h3", "h4"].includes(tag)
  ) {
    out.push(`class="${escapeAttr(attrs.class.trim())}"`);
  }

  return out.length ? " " + out.join(" ") : "";
}

/**
 * Sanitizes rich-text HTML authored in the blog editor before persisting.
 * Removes scriptable tags/event handlers/unsafe URLs while preserving
 * formatting and inline blog images.
 */
export function sanitizeBlogHtml(html: string): string {
  if (!html) return "";

  let cleaned = html;
  for (const tag of DROP_WITH_CONTENT_TAGS) {
    const blockRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    cleaned = cleaned.replace(blockRe, "").replace(selfRe, "");
  }

  cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, "");

  return cleaned.replace(
    /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g,
    (_full, slash: string, rawTag: string, rawAttrs: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        return "";
      }
      if (slash) {
        return VOID_TAGS.has(tag) ? "" : `</${tag}>`;
      }
      const parsed = parseAttributes(rawAttrs || "");
      const safeAttrs = sanitizeTagAttributes(tag, parsed);
      if (safeAttrs === "__DROP_TAG__") {
        return "";
      }
      return VOID_TAGS.has(tag)
        ? `<${tag}${safeAttrs} />`
        : `<${tag}${safeAttrs}>`;
    },
  );
}

export function extractPlainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function hasVisibleBlogContent(sanitizedHtml: string): boolean {
  if (extractPlainText(sanitizedHtml).length > 0) return true;
  return /<img\b[^>]*src=/i.test(sanitizedHtml);
}

export function estimateReadingTimeMinutes(sanitizedHtml: string): number {
  const text = extractPlainText(sanitizedHtml);
  if (!text) return 1;
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export function extractBlogImageIds(
  sanitizedHtml: string,
  images: string[] = [],
): string[] {
  const ids = new Set<string>();
  const urlRe =
    /\/api\/v1\/blog\/images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

  for (const source of [sanitizedHtml, ...images]) {
    let match: RegExpExecArray | null;
    while ((match = urlRe.exec(source)) !== null) {
      ids.add(match[1]!.toLowerCase());
    }
  }
  return Array.from(ids);
}
