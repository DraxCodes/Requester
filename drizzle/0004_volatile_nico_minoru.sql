CREATE TABLE `library_item` (
	`id` text PRIMARY KEY NOT NULL,
	`media_server_id` text NOT NULL,
	`source_item_id` text NOT NULL,
	`media_type` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`title` text NOT NULL,
	`year` integer,
	`episode_count` integer,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`media_server_id`) REFERENCES `media_server`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_item_source_title_unique` ON `library_item` (`media_server_id`,`media_type`,`tmdb_id`);--> statement-breakpoint
CREATE INDEX `library_item_title_idx` ON `library_item` (`media_type`,`tmdb_id`);--> statement-breakpoint
CREATE TABLE `media_server` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`base_url` text NOT NULL,
	`secret_enc` text NOT NULL,
	`last_synced_at` integer,
	`last_sync_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_server_kind_unique` ON `media_server` (`kind`);