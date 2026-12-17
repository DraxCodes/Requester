CREATE INDEX IF NOT EXISTS `account_user_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `session_user_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `session_expires_idx` ON `session` (`expires_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `library_item_added_idx` ON `library_item` (`added_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `library_item_type_added_idx` ON `library_item` (`media_type`,`added_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `request_status_created_idx` ON `request` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `request_created_idx` ON `request` (`created_at`);