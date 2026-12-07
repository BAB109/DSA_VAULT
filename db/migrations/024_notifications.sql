-- Migration 024: Daily Digest & In-App Notifications System
-- 1. notifications table with user index (user_id, created_at DESC)
-- 2. user_notification_prefs table (lazy creation, defaults apply in user's timezone)
-- 3. notification_log table for transactional idempotency
-- 4. trackers.notifications_enabled BOOLEAN NOT NULL DEFAULT true

CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tracker_id UUID NULL REFERENCES trackers(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('daily_digest', 'evening_reminder', 'announcement', 'test')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    link TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
    ON notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_notification_prefs (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    in_app BOOLEAN NOT NULL DEFAULT true,
    morning_enabled BOOLEAN NOT NULL DEFAULT true,
    morning_time TIME NOT NULL DEFAULT '08:00',
    evening_enabled BOOLEAN NOT NULL DEFAULT true,
    evening_time TIME NOT NULL DEFAULT '20:00',
    include_revisions BOOLEAN NOT NULL DEFAULT true,
    mute_until DATE NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notification_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    local_date DATE NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, kind, local_date, channel)
);

ALTER TABLE trackers
    ADD COLUMN IF NOT EXISTS notifications_enabled BOOLEAN NOT NULL DEFAULT true;
