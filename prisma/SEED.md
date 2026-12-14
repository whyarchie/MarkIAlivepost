# Database Seeding

Populates the database with realistic sample data for development and testing.

## Quick Start

```bash
bun run db:seed
```

## Seeded Data

| Model | Count | Notes |
|---|---|---|
| Disease | 100 | Chronic and Acute clinical conditions (`prisma/seedCatalogData.ts`) |
| Medicine | 100 | Tablets, Capsules, Syrups, Injections, Inhalers, Creams, Ointments, Gels, Drops, Powder |
| Hospital | 3 | Apollo Delhi, AIIMS, Fortis Gurgaon |
| Specialization | 100 | Primary, surgical, and subspecialty medical fields (`prisma/seedCatalogData.ts`) |
| Doctor | 4 | Dr. Sharma (Internal Medicine, 14 YOE), Dr. Patel (Pulmonology, 9 YOE), Dr. Gupta (Critical Care, 11 YOE), Dr. Singh (General Medicine, 7 YOE) |
| Patient | 4 | Mixed genders, blood groups |
| Admin | 1 | Bootstrap super admin (`super_admin`) |
| MedicalHistory | 5 | Linked to patients & diseases |
| PatientCondition | 4 | STABLE, CRITICAL, RECOVERED statuses |
| MedicineAllotted | 4 | Medicines assigned to conditions |
| MedicineTimings | 8 | Morning / afternoon / night schedules |
| PatientProgress | 6 | Follow-up records with recovery % |

## Login Credentials

All hospitals share the same password for dev convenience:

| Hospital | User ID | Password | Seeded Balance |
|---|---|---|---|
| Apollo Hospital Delhi | `apollo_delhi` | `Hospital@123` | ₹2 Cr (`2,000,000,000` paise) |
| AIIMS New Delhi | `aiims_delhi` | `Hospital@123` | ₹0 |
| Fortis Gurgaon | `fortis_gurgaon` | `Hospital@123` | ₹0 |

**Admin console:**

| Name | User ID | Password |
|---|---|---|
| Super Admin | `super_admin` | `Admin@123` |

**Doctors:**

All seeded doctors (`dr.sharma`, `dr.patel`, `dr.gupta`, `dr.singh`) share password `Doctor@123`.

## Idempotency

- **Safe to re-run** for base entities (Disease, Medicine, Hospital, Doctor, Patient) — they use `upsert` on unique fields.
- **Will duplicate** relational records (Conditions, Allotments, Timings, Progress) on repeated runs — these use `create` / `createMany`.

> [!TIP]
> If you need a clean slate, run `prisma migrate reset` — it drops and recreates the DB, then auto-runs the seed.

## Entity Relationships

```mermaid
erDiagram
    Hospital }o--o{ Doctor : has
    Specialization ||--o{ Doctor : categorizes
    Hospital ||--o{ PatientCondition : manages
    Doctor ||--o{ PatientCondition : treats
    Patient ||--o{ MedicalHistory : has
    Patient ||--o{ PatientCondition : has
    Disease ||--o{ MedicalHistory : referenced_in
    Disease ||--o{ PatientCondition : diagnosed_as
    PatientCondition ||--o{ MedicineAllotted : prescribed
    PatientCondition ||--o{ PatientProgress : tracked_by
    MedicineAllotted ||--o{ MedicineTimings : scheduled_at
    Medicine ||--o{ MedicineAllotted : used_in
```

## Sample Patients

| Name | Mobile | Blood Group | Gender |
|---|---|---|---|
| Amit Kumar | 9876543210 | B+ | Male |
| Sunita Devi | 9876543211 | O+ | Female |
| Rahul Verma | 9876543212 | A- | Male |
| Meera Joshi | 9876543213 | AB+ | Female |

## Diseases

| Name | Type |
|---|---|
| Diabetes Mellitus Type 2 | Chronic |
| Hypertension | Chronic |
| Asthma | Chronic |
| Pneumonia | Acute |
| Dengue Fever | Acute |
| Migraine | Chronic |

## Medicines

| Brand | Generic Name | Form | Strength | Manufacturer |
|---|---|---|---|---|
| Glucophage | Metformin | Tablet | 500mg | Merck |
| Amlodac | Amlodipine | Tablet | 5mg | Zydus |
| Asthalin | Salbutamol | Inhaler | 100mcg | Cipla |
| Augmentin | Amoxicillin/Clavulanate | Tablet | 625mg | GSK |
| Crocin | Paracetamol | Tablet | 500mg | GSK |
| Pan-D | Pantoprazole/Domperidone | Capsule | 40mg | Alkem |
| Benadryl | Diphenhydramine | Syrup | 100ml | J&J |
