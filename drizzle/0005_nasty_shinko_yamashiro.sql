CREATE TABLE `library_episode` (
	`id` text PRIMARY KEY NOT NULL,
	`media_server_id` text NOT NULL,
	`show_tmdb_id` integer NOT NULL,
	`source_item_id` text NOT NULL,
	`season_number` integer NOT NULL,
	`episode_number` integer NOT NULL,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`media_server_id`) REFERENCES `media_server`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_episode_unique` ON `library_episode` (`media_server_id`,`show_tmdb_id`,`season_number`,`episode_number`);--> statement-breakpoint
CREATE INDEX `library_episode_show_idx` ON `library_episode` (`show_tmdb_id`,`season_number`);