-- Surviving accounts and resources only. Run on production after launch.
-- Suppress small groups. No visitor identifiers or destinations leave the database.
WITH cohorts AS (
  SELECT date_trunc('week', u.created_at AT TIME ZONE 'UTC') AS week,
    u.verified_at IS NOT NULL AS verified,
    EXISTS (SELECT FROM links l WHERE l.user_id=u.id AND l.created_at <= u.created_at+interval '24 hours') AS activated
  FROM users u WHERE u.created_at <= now()-interval '24 hours' AND u.role='USER'
)
SELECT week, count(*) AS surviving_registrations,
  count(*) FILTER (WHERE verified) AS verified,
  count(*) FILTER (WHERE verified AND activated) AS activated
FROM cohorts GROUP BY week HAVING count(*) >= 10 ORDER BY week;
SELECT count(*) AS active_resources FROM links WHERE status='ACTIVE' AND moderation='CLEAR';
