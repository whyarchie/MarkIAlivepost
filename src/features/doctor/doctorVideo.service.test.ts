import { describe, expect, test } from "bun:test";
import {
  DoctorVideoCreateSchema,
  DoctorVideoPresignSchema,
  DoctorVideoUpdateSchema,
  deriveThumbnailForLink,
  extractUploadedVideoFileId,
  extractYouTubeVideoId,
} from "./doctorVideo.schema";
import { matchesDoctorVideoSignature } from "./doctorVideo.storage";

describe("doctorVideo schemas and media validation", () => {
  test("extractYouTubeVideoId and deriveThumbnailForLink handle watch, shorts, and youtu.be links", () => {
    expect(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "dQw4w9WgXcQ",
    );
    expect(extractYouTubeVideoId("https://youtube.com/shorts/abcDEF12345?feature=share")).toBe(
      "abcDEF12345",
    );
    expect(extractYouTubeVideoId("https://youtu.be/xyz_9876543")).toBe(
      "xyz_9876543",
    );
    expect(deriveThumbnailForLink("https://youtube.com/shorts/abcDEF12345")).toBe(
      "https://img.youtube.com/vi/abcDEF12345/hqdefault.jpg",
    );
    expect(deriveThumbnailForLink("https://www.instagram.com/reel/C123456789/")).toBeNull();
  });

  test("DoctorVideoCreateSchema validates LINK and UPLOAD source types strictly", () => {
    const validLink = DoctorVideoCreateSchema.safeParse({
      doctorId: 1,
      hospitalId: 4,
      diseaseId: 2,
      title: "Morning BP Check Tip",
      topic: "Heart Care",
      sourceType: "LINK",
      videoUrl: "https://youtube.com/shorts/abcDEF12345",
      description: "Check blood pressure before morning coffee.",
    });
    expect(validLink.success).toBe(true);

    const invalidJsLink = DoctorVideoCreateSchema.safeParse({
      doctorId: 1,
      title: "Bad link",
      sourceType: "LINK",
      videoUrl: "javascript:alert(1)",
    });
    expect(invalidJsLink.success).toBe(false);

    const validUploadId = "123e4567-e89b-12d3-a456-426614174000";
    const validUpload = DoctorVideoCreateSchema.safeParse({
      doctorId: 1,
      title: "60s Inhaler Technique",
      sourceType: "UPLOAD",
      videoUrl: `/api/v1/doctor/videos/file/${validUploadId}`,
    });
    expect(validUpload.success).toBe(true);
    expect(
      extractUploadedVideoFileId(`/api/v1/doctor/videos/file/${validUploadId}`),
    ).toBe(validUploadId);

    const invalidUpload = DoctorVideoCreateSchema.safeParse({
      doctorId: 1,
      title: "Missing uploaded file",
      sourceType: "UPLOAD",
      videoUrl: "https://youtube.com/watch?v=dQw4w9WgXcQ",
    });
    expect(invalidUpload.success).toBe(false);
  });

  test("DoctorVideoUpdateSchema and DoctorVideoPresignSchema enforce constraints", () => {
    expect(DoctorVideoUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      DoctorVideoUpdateSchema.safeParse({
        title: "Updated Health Tip",
        published: false,
      }).success,
    ).toBe(true);

    expect(
      DoctorVideoPresignSchema.safeParse({
        doctorId: 2,
        fileName: "tip.mp4",
        mimeType: "video/mp4",
        byteSize: 1024 * 1024,
      }).success,
    ).toBe(true);

    expect(
      DoctorVideoPresignSchema.safeParse({
        doctorId: 2,
        fileName: "huge.mp4",
        mimeType: "video/mp4",
        byteSize: 80 * 1024 * 1024,
      }).success,
    ).toBe(false);
  });

  test("matchesDoctorVideoSignature checks MP4, MOV, and WebM magic bytes", () => {
    const mp4Sample = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
    ]);
    expect(matchesDoctorVideoSignature("video/mp4", mp4Sample)).toBe(true);
    expect(matchesDoctorVideoSignature("video/quicktime", mp4Sample)).toBe(true);
    expect(matchesDoctorVideoSignature("video/webm", mp4Sample)).toBe(false);

    const webmSample = Buffer.from([
      0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01,
    ]);
    expect(matchesDoctorVideoSignature("video/webm", webmSample)).toBe(true);
    expect(matchesDoctorVideoSignature("video/mp4", webmSample)).toBe(false);
  });
});
