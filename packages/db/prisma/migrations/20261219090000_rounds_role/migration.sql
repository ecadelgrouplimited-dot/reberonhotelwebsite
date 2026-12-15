-- Who may confirm rounds and set Duty Rounds up when signing in with a PIN: STAFF (scan only) or MANAGER.
ALTER TABLE "StaffProfile" ADD COLUMN "roundsRole" TEXT NOT NULL DEFAULT 'STAFF';
