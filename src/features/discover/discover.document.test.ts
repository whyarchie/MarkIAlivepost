import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBlogSearchDocument,
  buildDoctorSearchDocument,
  buildHospitalSearchDocument,
  computeContentHash,
} from "./discover.document.ts";

describe("discover document builders", () => {
  test("buildBlogSearchDocument strips HTML, captures doctor/hospital/disease context, and hashes deterministically", () => {
    const doc = buildBlogSearchDocument({
      id: 42,
      title: "  Diabetes Type 2 Recovery Journey  ",
      summary: "Patient achieved normal HbA1c in 6 months.",
      content:
        '<h2>Treatment Plan</h2><p>Controlled blood sugar with <strong>diet</strong> &amp; walking.</p><script>alert("xss")</script><img src="/api/v1/blog/images/11111111-1111-4111-8111-111111111111" alt="chart" />',
      disease: {
        name: "Diabetes Mellitus Type 2",
        type: "CHRONIC",
        description: "Metabolic disorder affecting blood glucose",
      },
      doctor: {
        name: "Dr. Ananya Sharma",
        username: "dr.sharma",
        yoe: 12,
        specialization: { name: "Endocrinology" },
      },
      hospital: {
        name: "Apollo Care Delhi",
        address: "Sarita Vihar, New Delhi",
      },
    });

    assert.equal(doc.entityType, "BLOG_POST");
    assert.equal(doc.entityId, 42);
    assert.equal(doc.title, "Diabetes Type 2 Recovery Journey");
    assert.equal(doc.cityHint, "Sarita Vihar, New Delhi");

    assert.match(doc.documentText, /Diabetes Mellitus Type 2 \(CHRONIC\)/);
    assert.match(doc.documentText, /Dr\. Ananya Sharma \(Endocrinology, 12 years experience\)/);
    assert.match(doc.documentText, /Apollo Care Delhi \(Sarita Vihar, New Delhi\)/);
    assert.match(doc.documentText, /Treatment Plan Controlled blood sugar with diet/);
    assert.equal(doc.documentText.includes("<p>"), false);
    assert.equal(doc.documentText.includes("alert("), false);

    assert.equal(doc.contentHash, computeContentHash(doc.documentText));
    assert.equal(doc.contentHash.length, 64);

    const changed = buildBlogSearchDocument({
      id: 42,
      title: "Diabetes Type 2 Recovery Journey",
      summary: "Updated summary with 9-month follow-up.",
      content: "<p>Same body</p>",
    });
    assert.notEqual(changed.contentHash, doc.contentHash);
  });

  test("buildBlogSearchDocument truncates oversized blog bodies within embedding length budget", () => {
    const hugeBody = `<p>${"recovery ".repeat(1500)}</p>`;
    const doc = buildBlogSearchDocument({
      id: 99,
      title: "Long Case Study",
      summary: "Summary",
      content: hugeBody,
    });

    assert.equal(doc.documentText.length <= 8000, true);
    assert.equal(doc.documentText.endsWith("..."), true);
  });

  test("buildHospitalSearchDocument formats facilities, doctors, and anonymized recovery stats", () => {
    const doc = buildHospitalSearchDocument({
      id: 7,
      name: "Apex Heart Institute",
      address: "MG Road, Bengaluru",
      facilities: ["24/7 Emergency", "Cardiac ICU"],
      doctors: [
        {
          name: "Dr. Vikram Rao",
          yoe: 15,
          specialization: { name: "Cardiology" },
        },
      ],
      treatedConditions: [
        {
          name: "Coronary Artery Disease",
          type: "CHRONIC",
          curedCount: 24,
          totalCount: 30,
        },
      ],
      blogPosts: [
        {
          title: "Post-Angioplasty Recovery",
          summary: "How cardiac rehab helps recovery",
          disease: { name: "Coronary Artery Disease" },
        },
      ],
      videos: [
        {
          title: "Recognizing Chest Pain Early",
          topic: "Heart Care",
          disease: { name: "Coronary Artery Disease" },
        },
      ],
    });

    assert.equal(doc.entityType, "HOSPITAL");
    assert.equal(doc.entityId, 7);
    assert.equal(doc.cityHint, "MG Road, Bengaluru");
    assert.match(doc.documentText, /Facilities: 24\/7 Emergency, Cardiac ICU/);
    assert.match(doc.documentText, /Dr\. Vikram Rao \(Cardiology, 15 yrs\)/);
    assert.match(
      doc.documentText,
      /Coronary Artery Disease \[CHRONIC\] \(24 recovered out of 30 cases\)/,
    );
    assert.match(doc.documentText, /Post-Angioplasty Recovery \[Coronary Artery Disease\]/);
    assert.match(doc.documentText, /Recognizing Chest Pain Early \(Heart Care, Coronary Artery Disease\)/);
  });

  test("buildDoctorSearchDocument combines specialization, hospitals, and outcomes", () => {
    const doc = buildDoctorSearchDocument({
      id: 11,
      name: "Dr. Meera Nair",
      yoe: 9,
      about: "Focuses on minimally invasive joint care.",
      education: ["MBBS", "MS"],
      languages: ["English", "Hindi", "Malayalam"],
      specialization: {
        name: "Orthopedics",
        description: "Bone and joint treatment",
      },
      hospitals: [
        { name: "City Ortho Center", address: "Kochi, Kerala" },
        { name: "Metro Hospital", address: "Ernakulam, Kerala" },
      ],
      treatedConditions: [
        {
          name: "Osteoarthritis",
          type: "CHRONIC",
          curedCount: 0,
          totalCount: 12,
        },
      ],
    });

    assert.equal(doc.entityType, "DOCTOR");
    assert.equal(doc.entityId, 11);
    assert.equal(doc.cityHint, "Kochi, Kerala | Ernakulam, Kerala");
    assert.match(doc.documentText, /Specialization: Orthopedics - Bone and joint treatment/);
    assert.match(doc.documentText, /Experience: 9 years/);
    assert.match(doc.documentText, /Education: MBBS, MS/);
    assert.match(doc.documentText, /Languages: English, Hindi, Malayalam/);
    assert.match(doc.documentText, /Osteoarthritis \[CHRONIC\] \(12 cases treated\)/);
  });
});
