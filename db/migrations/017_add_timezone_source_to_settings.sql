-- Migration: 017_add_timezone_source_to_settings.sql
-- Description: Adds timezone_source column to user_settings to distinguish default, detected, and user-explicit timezones.

ALTER TABLE user_settings
ADD COLUMN IF NOT EXISTS timezone_source TEXT NOT NULL DEFAULT 'default'
CHECK (timezone_source IN ('default', 'detected', 'user'));
