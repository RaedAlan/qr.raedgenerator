-- For fixtures.sql only. Supply private, approved canaries for a real snapshot.
DO $$ BEGIN
  IF (SELECT count(*) FROM links) <> 10000 OR NOT EXISTS (
    SELECT FROM links JOIN qr_codes ON links.id=qr_codes.link_id
    WHERE slug='bench_1' AND destination_url='https://example.test/1'
      AND design_config='{"foreground":"#101D36","background":"#FFFFFF"}'::jsonb
  ) OR NOT EXISTS (SELECT FROM slug_reservations WHERE slug='retired_sample')
    OR EXISTS (SELECT FROM links WHERE slug='retired_sample')
    OR NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='links'::regclass AND NOT tgisinternal AND tgenabled='O')
  THEN RAISE EXCEPTION 'Snapshot mismatches'; END IF;
END $$;
