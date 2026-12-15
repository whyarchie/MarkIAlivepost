-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "HospitalBooking" (
    "id" SERIAL NOT NULL,
    "bookingCode" TEXT NOT NULL,
    "hospitalId" INTEGER NOT NULL,
    "doctorId" INTEGER,
    "patientId" INTEGER,
    "patientName" TEXT NOT NULL,
    "mobileNumber" TEXT NOT NULL,
    "preferredDate" DATE NOT NULL,
    "timeSlot" TEXT NOT NULL,
    "reason" TEXT,
    "status" "BookingStatus" NOT NULL DEFAULT 'PENDING',
    "hospitalNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HospitalBooking_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HospitalBooking_bookingCode_key" ON "HospitalBooking"("bookingCode");

-- CreateIndex
CREATE INDEX "HospitalBooking_hospitalId_status_preferredDate_idx" ON "HospitalBooking"("hospitalId", "status", "preferredDate");

-- CreateIndex
CREATE INDEX "HospitalBooking_doctorId_idx" ON "HospitalBooking"("doctorId");

-- CreateIndex
CREATE INDEX "HospitalBooking_mobileNumber_idx" ON "HospitalBooking"("mobileNumber");

-- AddForeignKey
ALTER TABLE "HospitalBooking" ADD CONSTRAINT "HospitalBooking_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HospitalBooking" ADD CONSTRAINT "HospitalBooking_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HospitalBooking" ADD CONSTRAINT "HospitalBooking_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;
