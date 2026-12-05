-- Who has used the app (users appear when they accept the terms or first transcribe).
SELECT count(*) AS users_who_started FROM users;
SELECT count(DISTINCT user_id) AS users_with_a_transcription,
       count(*) AS transcriptions,
       count(*) FILTER (WHERE created_at > now() - interval '7 days') AS transcriptions_last_7_days,
       count(*) FILTER (WHERE status = 'failed') AS failed
  FROM jobs;
SELECT count(*) AS devices_with_notifications FROM push_tokens;
-- Billing (counts only; no user ids). Production purchases, then every webhook event by type.
SELECT count(*) FILTER (WHERE expires_at > now() AND refunded_at IS NULL) AS pro_active,
       count(*) FILTER (WHERE expires_at > now() AND unsubscribed_at IS NOT NULL
                          AND refunded_at IS NULL) AS pro_active_but_cancelled,
       count(*) FILTER (WHERE refunded_at IS NOT NULL) AS refunded,
       count(*) AS subscriptions_ever
  FROM subscriptions WHERE environment = 'production';
SELECT environment, store, type, outcome, count(*) AS events, max(event_at) AS latest
  FROM billing_events GROUP BY 1, 2, 3, 4 ORDER BY latest DESC;
