-- CreateTable
CREATE TABLE "BusinessAccess" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    CONSTRAINT "BusinessAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BusinessAccess_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UserEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorName" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- AlterTable (a plain ADD COLUMN: rebuilding User could cascade to sessions and recovery codes)
ALTER TABLE "User" ADD COLUMN "owner" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "BusinessAccess_businessId_idx" ON "BusinessAccess"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessAccess_userId_businessId_key" ON "BusinessAccess"("userId", "businessId");

-- CreateIndex
CREATE INDEX "UserEvent_createdAt_idx" ON "UserEvent"("createdAt");


-- Everyone who could sign in before roles existed had full access.
UPDATE "User" SET "owner" = true;
