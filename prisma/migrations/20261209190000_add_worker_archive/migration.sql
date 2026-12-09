ALTER TABLE "Worker" ADD COLUMN "archivedAt" TIMESTAMP(3);
CREATE INDEX "Worker_organizationId_archivedAt_idx" ON "Worker"("organizationId", "archivedAt");

CREATE TABLE "WorkerPinSession" (
    "tokenHash" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkerPinSession_pkey" PRIMARY KEY ("tokenHash"),
    CONSTRAINT "WorkerPinSession_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "WorkerPinSession_workerId_idx" ON "WorkerPinSession"("workerId");
