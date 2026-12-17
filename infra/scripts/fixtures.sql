-- Disposable fixtures only. Require a separate empty local project.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT FROM users) THEN RAISE EXCEPTION 'Expected an empty local database'; END IF;
END $$;
INSERT INTO users(id,email,password_hash,verified_at)
VALUES ('00000000-0000-4000-8000-000000000001','load@example.test','disabled',now());
INSERT INTO links(id,user_id,name,slug,destination_url,updated_at)
SELECT gen_random_uuid(),'00000000-0000-4000-8000-000000000001','sample','bench_'||i,
       'https://example.test/'||i,now() FROM generate_series(1,10000) i;
INSERT INTO qr_codes(id,link_id,name,design_config,updated_at)
SELECT gen_random_uuid(),id,'sample','{"foreground":"#101D36","background":"#FFFFFF"}',now()
FROM links WHERE slug='bench_1';
INSERT INTO slug_reservations(slug) VALUES ('retired_sample');
COMMIT;
