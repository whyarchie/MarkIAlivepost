import prisma from '../src/config/prisma';
import bcrypt from 'bcrypt';
import {
    DISEASE_SEEDS,
    MEDICINE_SEEDS,
    SPECIALIZATION_SEEDS,
} from './seedCatalogData';

function requireByKey<T extends { id: number }>(
    map: Map<string, T>,
    key: string,
    label: string,
): number {
    const item = map.get(key);
    if (!item) throw new Error(`Missing seeded ${label}: ${key}`);
    return item.id;
}

async function main() {
    console.log('🌱 Starting database seed...\n');

    // ── 1. Diseases ──────────────────────────────────────────────────
    await prisma.disease.createMany({
        data: DISEASE_SEEDS,
        skipDuplicates: true,
    });
    const diseases = await prisma.disease.findMany({
        where: { name: { in: DISEASE_SEEDS.map((d) => d.name) } },
    });
    const diseaseByName = new Map(diseases.map((d) => [d.name, d]));
    const diseaseId = (name: string) => requireByKey(diseaseByName, name, 'disease');

    console.log(`✅ Seeded ${diseases.length} diseases`);

    // ── 2. Medicines ─────────────────────────────────────────────────
    await prisma.medicine.createMany({
        data: MEDICINE_SEEDS,
        skipDuplicates: true,
    });
    const medicines = await prisma.medicine.findMany({
        where: { brandName: { in: MEDICINE_SEEDS.map((m) => m.brandName) } },
    });
    const medicineByBrand = new Map(medicines.map((m) => [m.brandName, m]));
    const medicineId = (brandName: string) => requireByKey(medicineByBrand, brandName, 'medicine');

    console.log(`✅ Seeded ${medicines.length} medicines`);

    // ── 3. Hospitals ─────────────────────────────────────────────────
    const hashedPassword = await bcrypt.hash('Hospital@123', 10);

    const hospitals = await Promise.all([
        prisma.hospital.upsert({
            where: { userId: 'apollo_delhi' },
            // Balance is stored in paise as a 32-bit INTEGER (max 2,147,483,647 paise ≈ ₹2.14 Cr);
            // seed ₹2 Cr (2,000,000,000 paise) safely within Int range.
            update: {
                balance: 2_000_000_000,
                facilities: ['24/7 Emergency', 'Endocrinology & Diabetes Clinic', 'Pulmonology Lab', 'Diagnostic Imaging'],
            },
            create: {
                name: 'Apollo Hospital Delhi',
                helplineNumber: '011-26825000',
                contactNumber: '9810012345',
                email: 'billing@apollodelhi.com',
                address: 'Sarita Vihar, Delhi Mathura Road, New Delhi - 110076',
                facilities: ['24/7 Emergency', 'Endocrinology & Diabetes Clinic', 'Pulmonology Lab', 'Diagnostic Imaging'],
                userId: 'apollo_delhi',
                password: hashedPassword,
                balance: 2_000_000_000,
            },
        }),
        prisma.hospital.upsert({
            where: { userId: 'aiims_delhi' },
            update: {
                facilities: ['24/7 Trauma & ICU', 'Internal Medicine', 'Pulmonary Critical Care', 'Hypertension Clinic'],
            },
            create: {
                name: 'AIIMS New Delhi',
                helplineNumber: '011-26588500',
                contactNumber: '9810026588',
                email: 'billing@aiims.edu',
                address: 'Sri Aurobindo Marg, Ansari Nagar, New Delhi - 110029',
                facilities: ['24/7 Trauma & ICU', 'Internal Medicine', 'Pulmonary Critical Care', 'Hypertension Clinic'],
                userId: 'aiims_delhi',
                password: hashedPassword,
            },
        }),
        prisma.hospital.upsert({
            where: { userId: 'fortis_gurgaon' },
            update: {
                facilities: ['24/7 Emergency', 'Infectious Disease Unit', 'Platelet & Blood Bank', 'Critical Care ICU'],
            },
            create: {
                name: 'Fortis Memorial Research Institute',
                helplineNumber: '0124-4962200',
                contactNumber: '9810049622',
                email: 'billing@fortishealthcare.com',
                address: 'Sector 44, Gurugram, Haryana - 122002',
                facilities: ['24/7 Emergency', 'Infectious Disease Unit', 'Platelet & Blood Bank', 'Critical Care ICU'],
                userId: 'fortis_gurgaon',
                password: hashedPassword,
            },
        }),
    ]);

    console.log(`✅ Seeded ${hospitals.length} hospitals`);

    // ── 4. Specializations ───────────────────────────────────────────
    await prisma.specialization.createMany({
        data: SPECIALIZATION_SEEDS,
        skipDuplicates: true,
    });
    const specializations = await prisma.specialization.findMany({
        where: { name: { in: SPECIALIZATION_SEEDS.map((s) => s.name) } },
    });

    console.log(`✅ Seeded ${specializations.length} specializations`);

    const specializationByName = new Map(specializations.map((s) => [s.name, s]));
    const specId = (name: string) => requireByKey(specializationByName, name, 'specialization');

    // ── 5. Doctors ───────────────────────────────────────────────────
    const doctorPassword = await bcrypt.hash('Doctor@123', 10);

    const doctors = await Promise.all([
        prisma.doctor.upsert({
            where: { username: 'dr.sharma' },
            update: {
                yoe: 14,
                about: 'Senior consultant specializing in diabetes, metabolic disorders, and long-term chronic care.',
                education: ['MBBS', 'MD'],
                specializationId: specId('Internal Medicine'),
                gender: 'MALE',
                registrationNumber: 'DMC-2012-44108',
                languages: ['English', 'Hindi'],
                consultationFee: 1200,
                contactEmail: 'rajesh.sharma@alivepost.health',
                contactNumber: '9811011001',
                hospitals: { connect: [{ id: hospitals[0].id }, { id: hospitals[1].id }] },
            },
            create: {
                name: 'Dr. Rajesh Sharma',
                username: 'dr.sharma',
                password: doctorPassword,
                yoe: 14,
                about: 'Senior consultant specializing in diabetes, metabolic disorders, and long-term chronic care.',
                education: ['MBBS', 'MD'],
                specializationId: specId('Internal Medicine'),
                gender: 'MALE',
                registrationNumber: 'DMC-2012-44108',
                languages: ['English', 'Hindi'],
                consultationFee: 1200,
                contactEmail: 'rajesh.sharma@alivepost.health',
                contactNumber: '9811011001',
                hospitals: { connect: [{ id: hospitals[0].id }, { id: hospitals[1].id }] },
            },
        }),
        prisma.doctor.upsert({
            where: { username: 'dr.patel' },
            update: {
                yoe: 9,
                about: 'Pulmonologist focused on asthma management, sleep medicine, and preventive respiratory care.',
                education: ['MBBS', 'MD', 'FELLOWSHIP'],
                specializationId: specId('Pulmonology'),
                gender: 'FEMALE',
                registrationNumber: 'DMC-2017-58214',
                languages: ['English', 'Hindi', 'Gujarati'],
                consultationFee: 1000,
                contactEmail: 'priya.patel@alivepost.health',
                contactNumber: '9811011002',
                hospitals: { connect: [{ id: hospitals[0].id }] },
            },
            create: {
                name: 'Dr. Priya Patel',
                username: 'dr.patel',
                password: doctorPassword,
                yoe: 9,
                about: 'Pulmonologist focused on asthma management, sleep medicine, and preventive respiratory care.',
                education: ['MBBS', 'MD', 'FELLOWSHIP'],
                specializationId: specId('Pulmonology'),
                gender: 'FEMALE',
                registrationNumber: 'DMC-2017-58214',
                languages: ['English', 'Hindi', 'Gujarati'],
                consultationFee: 1000,
                contactEmail: 'priya.patel@alivepost.health',
                contactNumber: '9811011002',
                hospitals: { connect: [{ id: hospitals[0].id }] },
            },
        }),
        prisma.doctor.upsert({
            where: { username: 'dr.gupta' },
            update: {
                yoe: 11,
                about: 'Critical care and infectious disease specialist managing acute hospital admissions and recovery.',
                education: ['MBBS', 'MD', 'DNB'],
                specializationId: specId('Critical Care'),
                gender: 'MALE',
                registrationNumber: 'DMC-2015-51903',
                languages: ['English', 'Hindi'],
                consultationFee: 1500,
                contactEmail: 'ankit.gupta@alivepost.health',
                contactNumber: '9811011003',
                hospitals: { connect: [{ id: hospitals[1].id }, { id: hospitals[2].id }] },
            },
            create: {
                name: 'Dr. Ankit Gupta',
                username: 'dr.gupta',
                password: doctorPassword,
                yoe: 11,
                about: 'Critical care and infectious disease specialist managing acute hospital admissions and recovery.',
                education: ['MBBS', 'MD', 'DNB'],
                specializationId: specId('Critical Care'),
                gender: 'MALE',
                registrationNumber: 'DMC-2015-51903',
                languages: ['English', 'Hindi'],
                consultationFee: 1500,
                contactEmail: 'ankit.gupta@alivepost.health',
                contactNumber: '9811011003',
                hospitals: { connect: [{ id: hospitals[1].id }, { id: hospitals[2].id }] },
            },
        }),
        prisma.doctor.upsert({
            where: { username: 'dr.singh' },
            update: {
                yoe: 7,
                about: 'General physician experienced in acute viral fevers, post-discharge monitoring, and family care.',
                education: ['MBBS', 'MS'],
                specializationId: specId('General Medicine'),
                gender: 'MALE',
                registrationNumber: 'HMC-2019-63042',
                languages: ['English', 'Hindi', 'Punjabi'],
                consultationFee: 800,
                contactEmail: 'manpreet.singh@alivepost.health',
                contactNumber: '9811011004',
                hospitals: { connect: [{ id: hospitals[2].id }] },
            },
            create: {
                name: 'Dr. Manpreet Singh',
                username: 'dr.singh',
                password: doctorPassword,
                yoe: 7,
                about: 'General physician experienced in acute viral fevers, post-discharge monitoring, and family care.',
                education: ['MBBS', 'MS'],
                specializationId: specId('General Medicine'),
                gender: 'MALE',
                registrationNumber: 'HMC-2019-63042',
                languages: ['English', 'Hindi', 'Punjabi'],
                consultationFee: 800,
                contactEmail: 'manpreet.singh@alivepost.health',
                contactNumber: '9811011004',
                hospitals: { connect: [{ id: hospitals[2].id }] },
            },
        }),
    ]);

    console.log(`✅ Seeded ${doctors.length} doctors`);

    // ── 5. Patients ──────────────────────────────────────────────────
    const patients = await Promise.all([
        prisma.patient.upsert({
            where: { mobileNumber: '9876543210' },
            update: {},
            create: {
                name: 'Amit Kumar',
                dateOfBirth: new Date('1985-06-15'),
                bloodGroup: 'B+',
                gender: 'MALE',
                mobileNumber: '9876543210',
                idType: 'AADHAR',
                idNumber: '111122223333',
            },
        }),
        prisma.patient.upsert({
            where: { mobileNumber: '9876543211' },
            update: {},
            create: {
                name: 'Sunita Devi',
                dateOfBirth: new Date('1992-03-22'),
                bloodGroup: 'O+',
                gender: 'FEMALE',
                mobileNumber: '9876543211',
                idType: 'PASSPORT',
                idNumber: 'A1234567',
            },
        }),
        prisma.patient.upsert({
            where: { mobileNumber: '9876543212' },
            update: {},
            create: {
                name: 'Rahul Verma',
                dateOfBirth: new Date('1978-11-08'),
                bloodGroup: 'A-',
                gender: 'MALE',
                mobileNumber: '9876543212',
                idType: 'DRIVING_LICENSE',
                idNumber: 'DL1234567890123',
            },
        }),
        prisma.patient.upsert({
            where: { mobileNumber: '9876543213' },
            update: {},
            create: {
                name: 'Meera Joshi',
                dateOfBirth: new Date('2000-01-30'),
                bloodGroup: 'AB+',
                gender: 'FEMALE',
                mobileNumber: '9876543213',
                idType: 'AADHAR',
                idNumber: '444455556666',
            },
        }),
    ]);

    console.log(`✅ Seeded ${patients.length} patients`);

    // ── 6. Medical History ───────────────────────────────────────────
    await prisma.medicalHistory.createMany({
        data: [
            { diseaseId: diseaseId('Diabetes Mellitus Type 2'), patientId: patients[0].id, description: 'Diagnosed during routine check-up', startDate: new Date('2020-03-10') },
            { diseaseId: diseaseId('Hypertension'), patientId: patients[0].id, description: 'Family history of hypertension', startDate: new Date('2021-07-01') },
            { diseaseId: diseaseId('Asthma'), patientId: patients[1].id, description: 'Childhood onset asthma', startDate: new Date('2005-01-15'), endDate: new Date('2018-06-01') },
            { diseaseId: diseaseId('Pneumonia'), patientId: patients[2].id, description: 'Severe pneumonia post monsoon', startDate: new Date('2023-09-05'), endDate: new Date('2023-10-20') },
            { diseaseId: diseaseId('Migraine'), patientId: patients[3].id, description: 'Chronic migraines with aura', startDate: new Date('2022-04-12') },
        ],
        skipDuplicates: true,
    });

    console.log('✅ Seeded medical histories');

    // ── 7. Patient Conditions ────────────────────────────────────────
    const conditions = await Promise.all([
        prisma.patientCondition.create({
            data: {
                patientId: patients[0].id,
                diseaseId: diseaseId('Diabetes Mellitus Type 2'),
                status: 'STABLE',
                startDate: new Date('2024-01-15'),
                hospitalId: hospitals[0].id,
                doctorId: doctors[0].id,
            },
        }),
        prisma.patientCondition.create({
            data: {
                patientId: patients[1].id,
                diseaseId: diseaseId('Asthma'),
                status: 'STABLE',
                startDate: new Date('2024-02-10'),
                hospitalId: hospitals[0].id,
                doctorId: doctors[1].id,
            },
        }),
        prisma.patientCondition.create({
            data: {
                patientId: patients[2].id,
                diseaseId: diseaseId('Pneumonia'),
                status: 'CRITICAL',
                startDate: new Date('2024-03-01'),
                hospitalId: hospitals[1].id,
                doctorId: doctors[2].id,
            },
        }),
        prisma.patientCondition.create({
            data: {
                patientId: patients[3].id,
                diseaseId: diseaseId('Dengue Fever'),
                status: 'RECOVERED',
                startDate: new Date('2024-01-20'),
                endDate: new Date('2024-02-15'),
                hospitalId: hospitals[2].id,
                doctorId: doctors[3].id,
            },
        }),
    ]);

    console.log(`✅ Seeded ${conditions.length} patient conditions`);

    // ── 8. Medicine Allotments ───────────────────────────────────────
    const allotments = await Promise.all([
        prisma.medicineAllotted.create({
            data: {
                patientConditionId: conditions[0].id,
                medicineId: medicineId('Glucophage'), // Metformin for diabetes
                quantity: 2,
                tillDate: new Date('2025-01-15'),
            },
        }),
        prisma.medicineAllotted.create({
            data: {
                patientConditionId: conditions[1].id,
                medicineId: medicineId('Asthalin'), // Salbutamol inhaler for asthma
                quantity: 1,
                tillDate: new Date('2025-02-10'),
            },
        }),
        prisma.medicineAllotted.create({
            data: {
                patientConditionId: conditions[2].id,
                medicineId: medicineId('Augmentin'), // Augmentin for pneumonia
                quantity: 3,
                tillDate: new Date('2024-04-01'),
            },
        }),
        prisma.medicineAllotted.create({
            data: {
                patientConditionId: conditions[2].id,
                medicineId: medicineId('Crocin'), // Paracetamol for pneumonia fever
                quantity: 2,
                tillDate: new Date('2024-04-01'),
            },
        }),
    ]);

    console.log(`✅ Seeded ${allotments.length} medicine allotments`);

    // ── 9. Medicine Timings ──────────────────────────────────────────
    // Helper: creates a time-only Date (Prisma @db.Time)
    const time = (h: number, m: number) => new Date(`1970-01-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);

    await prisma.medicineTimings.createMany({
        data: [
            { medicineAllottedId: allotments[0].id, timing: time(8, 0) },   // Metformin – morning
            { medicineAllottedId: allotments[0].id, timing: time(20, 0) },  // Metformin – night
            { medicineAllottedId: allotments[1].id, timing: time(7, 0) },   // Inhaler – morning
            { medicineAllottedId: allotments[2].id, timing: time(8, 0) },   // Augmentin – morning
            { medicineAllottedId: allotments[2].id, timing: time(14, 0) },  // Augmentin – afternoon
            { medicineAllottedId: allotments[2].id, timing: time(21, 0) },  // Augmentin – night
            { medicineAllottedId: allotments[3].id, timing: time(10, 0) },  // Paracetamol – morning
            { medicineAllottedId: allotments[3].id, timing: time(22, 0) },  // Paracetamol – night
        ],
    });

    console.log('✅ Seeded medicine timings');

    // ── 10. Patient Progress ─────────────────────────────────────────
 await prisma.patientProgress.createMany({
    data: [
        {
            patientConditionId: conditions[0].id,
            description: 'Blood sugar levels stabilising with medication',
            followUpStatus: 'SUCCESSFUL',
            scheduledDate: new Date('2024-02-15'),
            percentageRecovery: 40,
            questions: [
                {
                    question: 'Are you following the prescribed diet?',
                    isText: true,
                    // isText=true → no options field at all
                },
                {
                    question: 'How often do you check your blood sugar?',
                    isText: false,  // MCQ → options required
                    options: [
                        { text: 'Once a day' },
                        { text: 'Twice a day' },
                        { text: 'Only when I feel unwell' },
                        { text: 'I don\'t check' },
                    ],
                },
            ],
        },
        {
            patientConditionId: conditions[0].id,
            description: 'HbA1c improved from 9.2 to 7.5',
            followUpStatus: 'SUCCESSFUL',
            scheduledDate: new Date('2024-04-15'),
            percentageRecovery: 60,
            questions: [
                {
                    question: 'Any episodes of hypoglycemia?',
                    isText: true,
                    // isText=true → no options
                },
                {
                    question: 'Rate your energy levels this week',
                    isText: false,
                    options: [
                        { text: 'Very low' },
                        { text: 'Low' },
                        { text: 'Normal' },
                        { text: 'High' },
                    ],
                },
            ],
        },
        {
            patientConditionId: conditions[1].id,
            description: 'Inhaler usage reduced, fewer wheezing episodes',
            followUpStatus: 'SUCCESSFUL',
            scheduledDate: new Date('2024-03-10'),
            percentageRecovery: 55,
            questions: [
                {
                    question: 'How many times did you use your rescue inhaler this week?',
                    isText: false,
                    options: [
                        { text: '0 times' },
                        { text: '1–2 times' },
                        { text: '3–5 times' },
                        { text: 'More than 5 times' },
                    ],
                },
                {
                    question: 'Describe any triggers you noticed',
                    isText: true,
                    // isText=true → no options
                },
            ],
        },
        {
            patientConditionId: conditions[2].id,
            description: 'Patient admitted, oxygen saturation low',
            followUpStatus: 'SCHEDULED',
            scheduledDate: new Date('2024-03-15'),
            percentageRecovery: 10,
            // no questions → questions field is optional in schema, this is valid
        },
        {
            patientConditionId: conditions[2].id,
            description: 'Responding to antibiotics, vitals improving',
            followUpStatus: 'SUCCESSFUL',
            scheduledDate: new Date('2024-03-22'),
            percentageRecovery: 35,
            questions: [
                {
                    question: 'How is your breathing now?',
                    isText: true,
                },
                {
                    question: 'Current oxygen saturation level',
                    isText: false,
                    options: [
                        { text: 'Below 90%' },
                        { text: '90–94%' },
                        { text: '95–99%' },
                        { text: '100%' },
                    ],
                },
            ],
        },
        {
            patientConditionId: conditions[3].id,
            description: 'Dengue fever fully resolved, platelet count normal',
            followUpStatus: 'SUCCESSFUL',
            scheduledDate: new Date('2024-02-15'),
            percentageRecovery: 100,
            questions: [
                {
                    question: 'Are you experiencing any fatigue post-recovery?',
                    isText: false,
                    options: [
                        { text: 'No fatigue at all' },
                        { text: 'Mild fatigue' },
                        { text: 'Moderate fatigue' },
                        { text: 'Severe fatigue' },
                    ],
                },
                {
                    question: 'Any other symptoms you want to report?',
                    isText: true,
                },
            ],
        },
    ],
});
    console.log('✅ Seeded patient progress records');

    // ── 11. Admin (bootstrap) ────────────────────────────────────────
    // POST /api/v1/admin/create is admin-only, so the very first admin must be
    // seeded here to break the chicken-and-egg bootstrap problem.
    const adminPassword = await bcrypt.hash('Admin@123', 10);
    const admin = await prisma.admin.upsert({
        where: { userId: 'super_admin' },
        update: {},
        create: {
            name: 'Super Admin',
            userId: 'super_admin',
            password: adminPassword,
        },
    });

    console.log(`✅ Seeded admin: ${admin.userId}`);

    // ── 12. Recovery Blog Posts (for Discover RAG & Blog testing) ───
    const blogSeeds = [
        {
            slug: 'type-2-diabetes-remission-delhi-apollo',
            title: 'How Structured Glycemic Monitoring Reversed Uncontrolled Type 2 Diabetes in 6 Months',
            summary: 'A 52-year-old patient with HbA1c 9.4%, fatigue, and early foot tingling achieved stable blood sugar (HbA1c 5.8%) through continuous glucose tracking, nutrition coaching, and supervised medication tapering.',
            content:
                '<h2>Initial Symptoms &amp; Assessment</h2><p>The patient presented with persistent high fasting blood sugar, daytime fatigue, frequent thirst, and mild tingling in the feet (early diabetic neuropathy). Baseline HbA1c was 9.4%.</p><h2>Care Plan at Apollo Hospital Delhi</h2><p>Under the supervision of Dr. Rajesh Sharma, the team combined basal insulin titration, metformin optimization, daily 30-minute post-meal walks, and low-glycemic Indian meal planning.</p><h2>Recovery Outcome</h2><p>Within 16 weeks, fasting glucose stabilized below 105 mg/dL, neuropathic tingling subsided, and by 6 months HbA1c improved to 5.8% with reduced medication dependency.</p>',
            doctorId: doctors[0].id,
            hospitalId: hospitals[0].id,
            diseaseId: diseaseId('Diabetes Mellitus Type 2'),
            publishedAt: new Date('2026-10-12T10:00:00Z'),
        },
        {
            slug: 'chronic-asthma-night-wheezing-control-apollo',
            title: 'Overcoming Nocturnal Asthma Wheezing & Dust Triggers Without Frequent Rescue Inhalers',
            summary: 'Targeted spirometry, allergen control, and controller inhaler therapy helped a chronic asthma patient sleep uninterrupted and cut rescue inhaler usage by 90%.',
            content:
                '<h2>Presenting Symptoms</h2><p>The patient struggled with midnight coughing, chest tightness, wheezing after seasonal pollution spikes, and shortness of breath while climbing stairs.</p><h2>Pulmonology Protocol</h2><p>Dr. Priya Patel conducted pulmonary function testing (spirometry), stepped up maintenance inhaled corticosteroid-LABA therapy, and built a personalized asthma action plan.</p><h2>Recovery Outcome</h2><p>Within 8 weeks, peak flow readings normalized, night awakenings stopped completely, and emergency nebulizations were eliminated.</p>',
            doctorId: doctors[1].id,
            hospitalId: hospitals[0].id,
            diseaseId: diseaseId('Asthma'),
            publishedAt: new Date('2026-10-25T10:00:00Z'),
        },
        {
            slug: 'acute-pneumonia-icu-oxygen-recovery-aiims',
            title: 'Rapid Stabilization & Lung Recovery from Severe Community-Acquired Pneumonia',
            summary: 'Early critical-care triage, non-invasive oxygen support, and targeted IV antibiotics restored normal lung saturation from 88% to 98% within 10 days.',
            content:
                '<h2>Clinical Presentation</h2><p>The patient arrived with high-grade fever, productive cough, severe weakness, and low oxygen saturation (SpO2 88% on room air).</p><h2>ICU &amp; Pulmonary Rehabilitation</h2><p>Managed by Dr. Ankit Gupta at AIIMS New Delhi, rapid chest imaging and sputum cultures guided targeted antibiotic therapy alongside humidified oxygen support and chest physiotherapy.</p><h2>Outcome</h2><p>Fever resolved within 72 hours, oxygen support was weaned by day 5, and full exercise tolerance returned within 3 weeks.</p>',
            doctorId: doctors[2].id,
            hospitalId: hospitals[1].id,
            diseaseId: diseaseId('Pneumonia'),
            publishedAt: new Date('2026-11-04T10:00:00Z'),
        },
        {
            slug: 'dengue-fever-low-platelets-recovery-fortis',
            title: 'Managing Dengue Fever & Dropping Platelet Counts Safely Through Structured Hydration',
            summary: 'Close daily CBC monitoring, fluid-balance management, and post-viral recovery care resolved high fever and restored normal platelet counts without complications.',
            content:
                '<h2>Symptoms &amp; Warning Signs</h2><p>The patient experienced sudden high fever, severe joint and retro-orbital pain, nausea, and a platelet count drop to 42,000/mcL.</p><h2>Monitoring Protocol</h2><p>Dr. Manpreet Singh at Fortis Memorial Research Institute tracked hematocrit and platelet trends every 12 hours while maintaining precise IV and oral electrolyte hydration.</p><h2>Full Recovery</h2><p>Platelets rebounded above 150,000/mcL by day 6, fever subsided cleanly, and post-dengue fatigue resolved within two weeks.</p>',
            doctorId: doctors[3].id,
            hospitalId: hospitals[2].id,
            diseaseId: diseaseId('Dengue Fever'),
            publishedAt: new Date('2026-11-18T10:00:00Z'),
        },
        {
            slug: 'uncontrolled-hypertension-bp-control-aiims',
            title: 'Bringing Resistant Hypertension (170/105 mmHg) Down to Safe Levels Through Combined Care',
            summary: 'Ambulatory blood pressure mapping, sodium reduction, and dual-agent therapy normalized stubbornly high blood pressure and resolved morning headaches.',
            content:
                '<h2>Background</h2><p>A patient with years of erratic blood pressure readings (170/105 mmHg), morning occipital headaches, and dizziness sought specialized evaluation.</p><h2>Treatment Strategy</h2><p>Dr. Rajesh Sharma ruled out secondary causes, introduced 24-hour ambulatory BP monitoring, and paired low-sodium dietary coaching with combination antihypertensive therapy.</p><h2>Outcome</h2><p>Home readings stabilized around 122/78 mmHg within 6 weeks with zero headaches or dizziness.</p>',
            doctorId: doctors[0].id,
            hospitalId: hospitals[1].id,
            diseaseId: diseaseId('Hypertension'),
            publishedAt: new Date('2026-12-01T10:00:00Z'),
        },
    ];

    for (const post of blogSeeds) {
        await prisma.blogPost.upsert({
            where: { slug: post.slug },
            update: {
                title: post.title,
                summary: post.summary,
                content: post.content,
                published: true,
                publishedAt: post.publishedAt,
                doctorId: post.doctorId,
                hospitalId: post.hospitalId,
                diseaseId: post.diseaseId,
                authorRole: 'ADMIN',
                authorId: admin.id,
            },
            create: {
                slug: post.slug,
                title: post.title,
                summary: post.summary,
                content: post.content,
                images: [],
                published: true,
                publishedAt: post.publishedAt,
                doctorId: post.doctorId,
                hospitalId: post.hospitalId,
                diseaseId: post.diseaseId,
                authorRole: 'ADMIN',
                authorId: admin.id,
            },
        });
    }

    console.log(`✅ Seeded ${blogSeeds.length} recovery blog posts`);

    console.log('\n🎉 Database seeding complete!');
}

main()
    .catch((e) => {
        console.error('❌ Seed failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
