\getenv password API_PASSWORD
BEGIN;
SELECT 'CREATE ROLE smartqr_api LOGIN' WHERE NOT EXISTS
  (SELECT FROM pg_roles WHERE rolname = 'smartqr_api') \gexec
ALTER ROLE smartqr_api PASSWORD :'password' CONNECTION LIMIT 8;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE smartqr TO smartqr_api;
GRANT USAGE ON SCHEMA public TO smartqr_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, links, qr_codes, sessions,
  verification_tokens, daily_stats, abuse_reports, audit_logs TO smartqr_api;
GRANT SELECT, INSERT ON slug_reservations TO smartqr_api;
COMMIT;
