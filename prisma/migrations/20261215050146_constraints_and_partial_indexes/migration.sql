-- Rules Prisma's schema language can't express. Written by hand.
-- ⚠️ Prisma doesn't know about these partial indexes. Review every future generated migration
--    (`prisma migrate dev --create-only`) and delete any line that drops them.

-- Only ONE active sprint per project (DB-level guarantee against race conditions)
CREATE UNIQUE INDEX "sprint_one_active_per_project"
  ON "Sprint" ("projectId") WHERE status = 'ACTIVE';

-- Only ONE pending invitation per (organization, email)
CREATE UNIQUE INDEX "invitation_one_pending_per_email"
  ON "Invitation" ("organizationId", lower(email)) WHERE status = 'PENDING';

-- Sanity checks
ALTER TABLE "Sprint"  ADD CONSTRAINT "sprint_dates_valid"   CHECK ("endDate" > "startDate");
ALTER TABLE "Payment" ADD CONSTRAINT "payment_amount_pos"   CHECK (amount > 0);
ALTER TABLE "Payment" ADD CONSTRAINT "payment_months_valid" CHECK (months IN (1, 3, 6, 12));
ALTER TABLE "Task"    ADD CONSTRAINT "task_estimate_valid"  CHECK (estimate IS NULL OR estimate BETWEEN 0 AND 100);
ALTER TABLE "Task"    ADD CONSTRAINT "task_number_pos"      CHECK (number > 0);
ALTER TABLE "Label"   ADD CONSTRAINT "label_color_hex"      CHECK (color ~ '^#[0-9A-Fa-f]{6}$');
