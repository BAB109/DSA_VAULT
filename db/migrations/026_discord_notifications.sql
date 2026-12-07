-- Migration 026: Discord Webhook Room Notifications & Opt-In Mentions
-- 1. tracker_discord: encrypted webhook URL + schedule & privacy settings per tracker
-- 2. user_discord: optional Discord user ID + mention opt-in per user
-- 3. tracker_notification_log: idempotent delivery log per (tracker_id, kind, local_date, channel)

CREATE TABLE IF NOT EXISTS tracker_discord (
    tracker_id UUID PRIMARY KEY REFERENCES trackers(id) ON DELETE CASCADE,
    webhook_url_enc TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT true,
    morning_time TIME NOT NULL DEFAULT '08:00',
    evening_time TIME NULL,
    show_progress BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_discord (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    discord_user_id TEXT NULL CHECK (discord_user_id IS NULL OR discord_user_id ~ '^[0-9]{17,20}$'),
    mention_me BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tracker_notification_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tracker_id UUID NOT NULL REFERENCES trackers(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    local_date DATE NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tracker_id, kind, local_date, channel)
);
