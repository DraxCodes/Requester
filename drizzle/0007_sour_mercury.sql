CREATE TABLE `arr_presence` (
	`id` text PRIMARY KEY NOT NULL,
	`integration_id` text NOT NULL,
	`media_type` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`arr_id` integer NOT NULL,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`integration_id`) REFERENCES `integration`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `arr_presence_title_unique` ON `arr_presence` (`integration_id`,`media_type`,`tmdb_id`);--> statement-breakpoint
CREATE INDEX `arr_presence_lookup_idx` ON `arr_presence` (`media_type`,`tmdb_id`);--> statement-breakpoint
ALTER TABLE `integration` ADD `presence_checked_at` integer;--> statement-breakpoint
ALTER TABLE `integration` ADD `presence_error` text;--> statement-breakpoint
ALTER TABLE `request` ADD `origin` text DEFAULT 'asked' NOT NULL;