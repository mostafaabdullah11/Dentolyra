-- For a locally installed PostgreSQL (no Docker). Run once as a superuser:
--   psql -U postgres -f deploy/init-local-db.sql
-- Development-only credentials; matches src/Clinic.Api/appsettings.Development.json.
CREATE ROLE dental_clinic WITH LOGIN PASSWORD 'dental_clinic_dev_only';
CREATE DATABASE dental_clinic_dev OWNER dental_clinic;
