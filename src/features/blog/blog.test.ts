import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  estimateReadingTimeMinutes,
  extractBlogImageIds,
  hasVisibleBlogContent,
  sanitizeBlogHtml,
} from "./blog.sanitize.ts";
import {
  BlogCreateSchema,
  BlogListQuerySchema,
  BlogPresignImageSchema,
  BlogUpdateSchema,
} from "./blog.schema.ts";
import { matchesBlogImageSignature } from "./blog.storage.ts";
import { requireAdminAuthor } from "./blog.service.ts";
import { requireRole } from "../../middleware/Auth.ts";
import { AppError } from "../../utils/AppError.ts";

describe("blog HTML sanitizer", () => {
  test("preserves rich text formatting and inline uploaded images", () => {
    const input =
      '<h2>Recovery Guide</h2><p>Stay <strong>hydrated</strong> after surgery.</p><figure class="blog-figure"><img src="/api/v1/blog/images/11111111-1111-4111-8111-111111111111" alt="Ward checkup" data-image-id="11111111-1111-4111-8111-111111111111" /><figcaption>Morning rounds</figcaption></figure><p>Follow up with your care team.</p>';

    const sanitized = sanitizeBlogHtml(input);
    assert.match(sanitized, /<h2>Recovery Guide<\/h2>/);
    assert.match(sanitized, /<strong>hydrated<\/strong>/);
    assert.match(
      sanitized,
      /<img src="\/api\/v1\/blog\/images\/11111111-1111-4111-8111-111111111111"/,
    );
    assert.match(sanitized, /<figcaption>Morning rounds<\/figcaption>/);
  });

  test("strips scripts, event handlers, and dangerous URLs", () => {
    const dirty =
      '<p onclick="alert(1)">Hello</p><script>alert("xss")</script><a href="javascript:alert(2)" target="_blank">Click</a><img src="javascript:alert(3)" onerror="alert(4)" />';
    const sanitized = sanitizeBlogHtml(dirty);

    assert.equal(sanitized.includes("<script"), false);
    assert.equal(sanitized.includes("onclick"), false);
    assert.equal(sanitized.includes("onerror"), false);
    assert.equal(sanitized.includes("javascript:"), false);
    assert.equal(sanitized.includes("<img"), false);
    assert.match(sanitized, /<p>Hello<\/p>/);
  });

  test("extracts image UUIDs from both rich text content and images array", () => {
    const id1 = "11111111-1111-4111-8111-111111111111";
    const id2 = "22222222-2222-4222-8222-222222222222";
    const html = `<p>Text</p><img src="/api/v1/blog/images/${id1}" alt="inline" />`;
    const images = [`/api/v1/blog/images/${id2}`, `/api/v1/blog/images/${id1}`];

    const extracted = extractBlogImageIds(html, images);
    assert.deepEqual(extracted.sort(), [id1, id2].sort());
  });

  test("detects empty vs image-only rich text content and reading time", () => {
    assert.equal(hasVisibleBlogContent("<p>   </p><br />"), false);
    assert.equal(
      hasVisibleBlogContent('<p><img src="/api/v1/blog/images/11111111-1111-4111-8111-111111111111" /></p>'),
      true,
    );
    assert.equal(estimateReadingTimeMinutes("<p>Short post.</p>"), 1);
  });
});

describe("blog validation schemas", () => {
  test("accepts blog creation without doctorId, hospitalId, or diseaseId (optional)", () => {
    const parsed = BlogCreateSchema.parse({
      title: "Post-Discharge Cardiac Recovery",
      summary: "A practical 14-day guide for patients recovering after cardiac procedures.",
      content: "<p>Rest well and track daily vitals.</p>",
    });

    assert.equal(parsed.doctorId, undefined);
    assert.equal(parsed.hospitalId, undefined);
    assert.equal(parsed.diseaseId, undefined);
    assert.deepEqual(parsed.images, []);
    assert.equal(parsed.published, true);
  });

  test("accepts optional doctorId, hospitalId, diseaseId, and multiple images", () => {
    const parsed = BlogCreateSchema.parse({
      title: "Diabetes Care Protocol",
      summary: "Daily nutrition and glucose monitoring steps recommended by our care team.",
      content: "<p>Check blood sugar before breakfast.</p>",
      images: [
        "/api/v1/blog/images/11111111-1111-4111-8111-111111111111",
        "https://cdn.example.com/cover.jpg",
      ],
      doctorId: 4,
      hospitalId: 2,
      diseaseId: 7,
      published: false,
    });

    assert.equal(parsed.doctorId, 4);
    assert.equal(parsed.hospitalId, 2);
    assert.equal(parsed.diseaseId, 7);
    assert.equal(parsed.images.length, 2);
    assert.equal(parsed.published, false);
  });

  test("allows clearing doctorId, hospitalId, and diseaseId to null on update", () => {
    const parsed = BlogUpdateSchema.parse({
      doctorId: null,
      hospitalId: null,
      diseaseId: null,
    });

    assert.equal(parsed.doctorId, null);
    assert.equal(parsed.hospitalId, null);
    assert.equal(parsed.diseaseId, null);
  });

  test("rejects unsafe image URLs and validates presign & query schemas", () => {
    assert.throws(() =>
      BlogCreateSchema.parse({
        title: "Invalid Image Test",
        summary: "This summary is long enough to pass summary validation.",
        content: "<p>Body</p>",
        images: ["javascript:alert(1)"],
      }),
    );

    const query = BlogListQuerySchema.parse({
      page: "2",
      limit: "6",
      diseaseId: "5",
      diseaseType: "CHRONIC",
      mine: "true",
      published: "all",
    });
    assert.equal(query.page, 2);
    assert.equal(query.limit, 6);
    assert.equal(query.diseaseId, 5);
    assert.equal(query.diseaseType, "CHRONIC");
    assert.equal(query.mine, true);
    assert.equal(query.published, "all");

    const presign = BlogPresignImageSchema.parse({
      fileName: "ward.png",
      mimeType: "image/png",
      byteSize: 2048,
    });
    assert.equal(presign.mimeType, "image/png");
  });
});

describe("blog image signature check", () => {
  test("validates JPEG, PNG, WebP, and GIF magic bytes", () => {
    assert.equal(
      matchesBlogImageSignature(
        "image/jpeg",
        new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      ),
      true,
    );
    assert.equal(
      matchesBlogImageSignature(
        "image/png",
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
      true,
    );
    assert.equal(
      matchesBlogImageSignature(
        "image/webp",
        Buffer.from("RIFF1234WEBP", "ascii"),
      ),
      true,
    );
    assert.equal(
      matchesBlogImageSignature("image/gif", Buffer.from("GIF89a", "ascii")),
      true,
    );
    assert.equal(
      matchesBlogImageSignature(
        "image/avif",
        Buffer.from("\x00\x00\x00\x1cftypavif", "binary"),
      ),
      true,
    );
    assert.equal(
      matchesBlogImageSignature("image/png", Buffer.from("not-a-png", "ascii")),
      false,
    );
  });
});

describe("admin-only blog authorization", () => {
  test("rejects Hospital, Doctor, and Patient roles and allows only Admin", () => {
    assert.equal(requireAdminAuthor({ id: 1, role: "Admin" }), "ADMIN");

    for (const role of ["Hospital", "Doctor", "Patient"] as const) {
      assert.throws(
        () => requireAdminAuthor({ id: 2, role }),
        (err: unknown) => err instanceof AppError && err.statusCode === 403,
      );
    }

    const guard = requireRole("Admin");
    let nextErr: unknown;
    guard({ user: { id: 9, role: "Hospital" } } as any, {} as any, (err) => {
      nextErr = err;
    });
    assert.ok(nextErr instanceof AppError);
    assert.equal(nextErr.statusCode, 403);

    let adminErr: unknown = "unset";
    guard({ user: { id: 1, role: "Admin" } } as any, {} as any, (err) => {
      adminErr = err;
    });
    assert.equal(adminErr, undefined);
  });
});
