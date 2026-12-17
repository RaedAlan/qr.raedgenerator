-- Canonical stream for hashing only. Never put the unhashed output in logs.
COPY (
  SELECT r.slug, l.id, l.destination_url, l.status, l.moderation, q.id, q.design_config::text
  FROM slug_reservations r LEFT JOIN links l ON l.slug = r.slug
  LEFT JOIN qr_codes q ON q.link_id = l.id
  ORDER BY r.slug COLLATE "C"
) TO STDOUT;
