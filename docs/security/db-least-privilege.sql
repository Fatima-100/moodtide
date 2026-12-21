-- SEC-04: Production PostgreSQL least-privilege role separation template.
-- Run as a database superuser / cloud admin during environment provisioning.
-- Replace placeholder passwords from your hosting secret manager — NEVER commit real passwords.

-- 1. Schema migration role (CI/CD deploys only; never used by the running Express API)
CREATE ROLE moodtide_migrator WITH LOGIN PASSWORD 'REPLACE_WITH_SECRET_MANAGER_VALUE' NOSUPERUSER NOCREATEDB NOCREATEROLE;

-- 2. Application runtime role (DML only: cannot CREATE/DROP/ALTER tables or roles)
CREATE ROLE moodtide_app WITH LOGIN PASSWORD 'REPLACE_WITH_SECRET_MANAGER_VALUE' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;

-- 3. Backup role (read-only pg_dump access)
CREATE ROLE moodtide_backup WITH LOGIN PASSWORD 'REPLACE_WITH_SECRET_MANAGER_VALUE' NOSUPERUSER NOCREATEDB NOCREATEROLE;

-- Restrict default public schema creation
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Grant migration role ownership / DDL rights
GRANT USAGE, CREATE ON SCHEMA public TO moodtide_migrator;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO moodtide_migrator;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO moodtide_migrator;

-- Grant runtime app role strictly DML privileges (no DDL, no TRUNCATE)
GRANT USAGE ON SCHEMA public TO moodtide_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO moodtide_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO moodtide_app;
ALTER DEFAULT PRIVILEGES FOR ROLE moodtide_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO moodtide_app;
ALTER DEFAULT PRIVILEGES FOR ROLE moodtide_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO moodtide_app;

-- Grant backup role strictly read-only privileges
GRANT USAGE ON SCHEMA public TO moodtide_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO moodtide_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE moodtide_migrator IN SCHEMA public
  GRANT SELECT ON TABLES TO moodtide_backup;

-- Verification queries (run after applying):
--   SELECT rolname, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname LIKE 'moodtide_%';
--   SET ROLE moodtide_app; CREATE TABLE should_fail (id int); -- MUST fail with permission denied
