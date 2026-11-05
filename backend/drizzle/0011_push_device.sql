-- Each notification sign-up names the device it is on (the X-OpenTB-Device
-- header), so an admin can send one device a message (services/
-- deviceMessages). Older sign-ups get it the next time they are saved.
ALTER TABLE "push_subscriptions" ADD COLUMN IF NOT EXISTS "device_id" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "push_subscriptions_device_idx" ON "push_subscriptions" ("device_id");