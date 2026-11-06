-- fix51: SCANNER role (capture-only logins). Run each statement on its own.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'SCANNER';
