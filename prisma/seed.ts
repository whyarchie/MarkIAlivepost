import prisma from '../src/config/prisma';
import bcrypt from 'bcrypt';

async function main() {
    console.log('🌱 Starting database seed...\n');

    // ── 1. Diseases ──────────────────────────────────────────────────
    const diseases = await Promise.all([
        prisma.disease.upsert({
            where: { name: 'Diabetes Mellitus Type 2' },
            update: {},
            create: { name: 'Diabetes Mellitus Type 2', type: 'CHRONIC', description: 'A chronic condition affecting blood sugar regulation' },
        }),
        prisma.disease.upsert({
            where: { name: 'Hypertension' },
            update: {},
            create: { name: 'Hypertension', type: 'CHRONIC', description: 'Persistently elevated arterial blood pressure' },
        }),
        prisma.disease.upsert({
            where: { name: 'Asthma' },
            update: {},
            create: { name: 'Asthma', type: 'CHRONIC', description: 'Chronic inflammatory disease of the airways' },
        }),
        prisma.disease.upsert({
            where: { name: 'Pneumonia' },
            update: {},
            create: { name: 'Pneumonia', type: 'ACUTE', description: 'Infection of the lungs causing inflammation in the air sacs' },
        }),
        prisma.disease.upsert({
            where: { name: 'Dengue Fever' },
            update: {},
            create: { name: 'Dengue Fever', type: 'ACUTE', description: 'Mosquito-borne viral infection causing high fever' },
        }),
        prisma.disease.upsert({
            where: { name: 'Migraine' },
            update: {},
            create: { name: 'Migraine', type: 'CHRONIC', description: 'Recurring headaches of moderate to severe intensity' },
        }),
    ]);

    console.log(`✅ Seeded ${diseases.length} diseases`);

    // ── 2. Medicines ─────────────────────────────────────────────────
    const medicines = await Promise.all([
        prisma.medicine.upsert({
            where: { brandName_genericName_manufacturer_dosageStrength_dosageForm: { brandName: 'Glucophage', genericName: 'Metformin', manufacturer: 'Merck', dosageStrength: '500mg', dosageForm: 'TABLET' } },
            update: {},
            create: { brandName: 'Glucophage', genericName: 'Metformin', dosageForm: 'TABLET', dosageStrength: '500mg', manufacturer: 'Merck' },
        }),
        prisma.medicine.upsert({
            where: { brandName_genericName_manufacturer_dosageStrength_dosageForm: { brandName: 'Amlodac', genericName: 'Amlodipine', manufacturer: 'Zydus', dosageStrength: '5mg', dosageForm: 'TABLET' } },
            update: {},
            create: { brandName: 'Amlodac', genericName: 'Amlodipine', dosageForm: 'TABLET', dosageStrength: '5mg', manufacturer: 'Zydus' },
        }),
        prisma.medicine.upsert({
            where: { brandName_genericName_manufacturer_dosageStrength_dosageForm: { brandName: 'Asthalin', genericName: 'Salbutamol', manufacturer: 'Cipla', dosageStrength: '100mcg', dosageForm: 'INHALER' } },
            update: {},
            create: { brandName: 'Asthalin', genericName: 'Salbutamol', dosageForm: 'INHALER', dosageStrength: '100mcg', manufacturer: 'Cipla' },
        }),
        prisma.medicine.upsert({
            where: { brandName_genericName_manufacturer_dosageStrength_dosageForm: { brandName: 'Augmentin', genericName: 'Amoxicillin/Clavulanate', manufacturer: 'GSK', dosageStrength: '625mg', dosageForm: 'TABLET' } },
            update: {},
            create: { brandName: 'Augmentin', genericName: 'Amoxicillin/Clavulanate', dosageForm: 'TABLET', dosageStrength: '625mg', manufacturer: 'GSK' },
        }),
        prisma.medicine.upsert({
            where: { brandName_genericName_manufacturer_dosageStrength_dosageForm: { brandName: 'Crocin', genericName: 'Paracetamol', manufacturer: 'GSK', dosageStrength: '500mg', dosageForm: 'TABLET' } },
            update: {},
            create: { brandName: 'Crocin', genericName: 'Paracetamol', dosageForm: 'TABLET', dosageStrength: '500mg', manufacturer: 'GSK' },
        }),
        prisma.medicine.upsert({
            where: { brandName_genericName_manufacturer_dosageStrength_dosageForm: { brandName: 'Pan-D', genericName: 'Pantoprazole/Domperidone', manufacturer: 'Alkem', dosageStrength: '40mg', dosageForm: 'CAPSULE' } },
            update: {},
            create: { brandName: 'Pan-D', genericName: 'Pantoprazole/Domperidone', dosageForm: 'CAPSULE', dosageStrength: '40mg', manufacturer: 'Alkem' },
        }),
        prisma.medicine.upsert({
            where: { brandName_genericName_manufacturer_dosageStrength_dosageForm: { brandName: 'Benadryl', genericName: 'Diphenhydramine', manufacturer: 'Johnson & Johnson', dosageStrength: '100ml', dosageForm: 'SYRUP' } },
            update: {},
            create: { brandName: 'Benadryl', genericName: 'Diphenhydramine', dosageForm: 'SYRUP', dosageStrength: '100ml', manufacturer: 'Johnson & Johnson' },
        }),
    ]);

    console.log(`✅ Seeded ${medicines.length} medicines`);

    // ── 3. Hospitals ─────────────────────────────────────────────────
    const hashedPassword = await bcrypt.hash('Hospital@123', 10);

    const hospitals = await Promise.all([
        prisma.hospital.upsert({
            where: { userId: 'apollo_delhi' },
            update: {},
            create: {
                name: 'Apollo Hospital Delhi',
                helplineNumber: '011-26825000',
                contactNumber: '9810012345',
                email: 'billing@apollodelhi.com',
                address: 'Sarita Vihar, Delhi Mathura Road, New Delhi - 110076',
                userId: 'apollo_delhi',
                password: hashedPassword,
            },
        }),
        prisma.hospital.upsert({
            where: { userId: 'aiims_delhi' },
            update: {},
            create: {
                name: 'AIIMS New Delhi',
                helplineNumber: '011-26588500',
                contactNumber: '9810026588',
                email: 'billing@aiims.edu',
                address: 'Sri Aurobindo Marg, Ansari Nagar, New Delhi - 110029',
                userId: 'aiims_delhi',
                password: hashedPassword,
            },
        }),
        prisma.hospital.upsert({
            where: { userId: 'fortis_gurgaon' },
            update: {},
            create: {
                name: 'Fortis Memorial Research Institute',
                helplineNumber: '0124-4962200',
                contactNumber: '9810049622',
                email: 'billing@fortishealthcare.com',
                address: 'Sector 44, Gurugram, Haryana - 122002',
                userId: 'fortis_gurgaon',
                password: hashedPassword,
            },
        }),
    ]);

    console.log(`✅ Seeded ${hospitals.length} hospitals`);

    // ── 4. Specializations ───────────────────────────────────────────
    const specializations = await Promise.all([
        prisma.specialization.upsert({
            where: { name: 'Internal Medicine' },
            update: { description: 'Diagnosis and non-surgical treatment of adult diseases and chronic conditions' },
            create: { name: 'Internal Medicine', description: 'Diagnosis and non-surgical treatment of adult diseases and chronic conditions' },
        }),
        prisma.specialization.upsert({
            where: { name: 'Pulmonology' },
            update: { description: 'Respiratory tract and lung conditions including asthma and sleep medicine' },
            create: { name: 'Pulmonology', description: 'Respiratory tract and lung conditions including asthma and sleep medicine' },
        }),
        prisma.specialization.upsert({
            where: { name: 'Critical Care' },
            update: { description: 'Intensive monitoring and life-support care for acute and severe illnesses' },
            create: { name: 'Critical Care', description: 'Intensive monitoring and life-support care for acute and severe illnesses' },
        }),
        prisma.specialization.upsert({
            where: { name: 'General Medicine' },
            update: { description: 'Primary medical care, acute infections, and post-discharge follow-up' },
            create: { name: 'General Medicine', description: 'Primary medical care, acute infections, and post-discharge follow-up' },
        }),
    ]);

    console.log(`✅ Seeded ${specializations.length} specializations`);

    // ── 5. Doctors ───────────────────────────────────────────────────
    const doctorPassword = await bcrypt.hash('Doctor@123', 10);

    const doctors = await Promise.all([
        prisma.doctor.upsert({
            where: { username: 'dr.sharma' },
            update: {
                yoe: 14,
                about: 'Senior consultant specializing in diabetes, metabolic disorders, and long-term chronic care.',
                education: ['MBBS', 'MD'],
                specializationId: specializations[0].id,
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
                specializationId: specializations[0].id,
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
                specializationId: specializations[1].id,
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
                specializationId: specializations[1].id,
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
                specializationId: specializations[2].id,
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
                specializationId: specializations[2].id,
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
                specializationId: specializations[3].id,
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
                specializationId: specializations[3].id,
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
            { diseaseId: diseases[0].id, patientId: patients[0].id, description: 'Diagnosed during routine check-up', startDate: new Date('2020-03-10') },
            { diseaseId: diseases[1].id, patientId: patients[0].id, description: 'Family history of hypertension', startDate: new Date('2021-07-01') },
            { diseaseId: diseases[2].id, patientId: patients[1].id, description: 'Childhood onset asthma', startDate: new Date('2005-01-15'), endDate: new Date('2018-06-01') },
            { diseaseId: diseases[3].id, patientId: patients[2].id, description: 'Severe pneumonia post monsoon', startDate: new Date('2023-09-05'), endDate: new Date('2023-10-20') },
            { diseaseId: diseases[5].id, patientId: patients[3].id, description: 'Chronic migraines with aura', startDate: new Date('2022-04-12') },
        ],
        skipDuplicates: true,
    });

    console.log('✅ Seeded medical histories');

    // ── 7. Patient Conditions ────────────────────────────────────────
    const conditions = await Promise.all([
        prisma.patientCondition.create({
            data: {
                patientId: patients[0].id,
                diseaseId: diseases[0].id,
                status: 'STABLE',
                startDate: new Date('2024-01-15'),
                hospitalId: hospitals[0].id,
                doctorId: doctors[0].id,
            },
        }),
        prisma.patientCondition.create({
            data: {
                patientId: patients[1].id,
                diseaseId: diseases[2].id,
                status: 'STABLE',
                startDate: new Date('2024-02-10'),
                hospitalId: hospitals[0].id,
                doctorId: doctors[1].id,
            },
        }),
        prisma.patientCondition.create({
            data: {
                patientId: patients[2].id,
                diseaseId: diseases[3].id,
                status: 'CRITICAL',
                startDate: new Date('2024-03-01'),
                hospitalId: hospitals[1].id,
                doctorId: doctors[2].id,
            },
        }),
        prisma.patientCondition.create({
            data: {
                patientId: patients[3].id,
                diseaseId: diseases[4].id,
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
                medicineId: medicines[0].id, // Metformin for diabetes
                quantity: 2,
                tillDate: new Date('2025-01-15'),
            },
        }),
        prisma.medicineAllotted.create({
            data: {
                patientConditionId: conditions[1].id,
                medicineId: medicines[2].id, // Salbutamol inhaler for asthma
                quantity: 1,
                tillDate: new Date('2025-02-10'),
            },
        }),
        prisma.medicineAllotted.create({
            data: {
                patientConditionId: conditions[2].id,
                medicineId: medicines[3].id, // Augmentin for pneumonia
                quantity: 3,
                tillDate: new Date('2024-04-01'),
            },
        }),
        prisma.medicineAllotted.create({
            data: {
                patientConditionId: conditions[2].id,
                medicineId: medicines[4].id, // Paracetamol for pneumonia fever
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
