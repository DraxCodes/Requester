CREATE TABLE `request` (
	`id` text PRIMARY KEY NOT NULL,
	`media_type` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`arr_id` integer,
	`status` text DEFAULT 'requested' NOT NULL,
	`status_checked_at` integer,
	`status_stale` integer DEFAULT false NOT NULL,
	`last_error` text,
	`requested_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `request_title_unique` ON `request` (`media_type`,`tmdb_id`);