CREATE TABLE `arr_episode` (
	`id` text PRIMARY KEY NOT NULL,
	`integration_id` text NOT NULL,
	`series_tvdb_id` integer NOT NULL,
	`series_tmdb_id` integer,
	`series_title` text NOT NULL,
	`season_number` integer NOT NULL,
	`episode_number` integer NOT NULL,
	`title` text,
	`air_date` integer NOT NULL,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`integration_id`) REFERENCES `integration`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `arr_episode_unique` ON `arr_episode` (`integration_id`,`series_tvdb_id`,`season_number`,`episode_number`);--> statement-breakpoint
CREATE INDEX `arr_episode_air_idx` ON `arr_episode` (`air_date`);--> statement-breakpoint
CREATE TABLE `arr_series` (
	`id` text PRIMARY KEY NOT NULL,
	`integration_id` text NOT NULL,
	`tvdb_id` integer NOT NULL,
	`tmdb_id` integer,
	`title` text NOT NULL,
	`status` text,
	`year` integer,
	`network` text,
	`next_airing` integer,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`integration_id`) REFERENCES `integration`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `arr_series_tvdb_unique` ON `arr_series` (`integration_id`,`tvdb_id`);--> statement-breakpoint
CREATE INDEX `arr_series_tmdb_idx` ON `arr_series` (`tmdb_id`);--> statement-breakpoint
CREATE TABLE `library_genre` (
	`id` text PRIMARY KEY NOT NULL,
	`media_server_id` text NOT NULL,
	`media_type` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`genre` text NOT NULL,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`media_server_id`) REFERENCES `media_server`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_genre_unique` ON `library_genre` (`media_server_id`,`media_type`,`tmdb_id`,`genre`);--> statement-breakpoint
CREATE INDEX `library_genre_count_idx` ON `library_genre` (`genre`,`media_type`);--> statement-breakpoint
CREATE TABLE `library_play` (
	`id` text PRIMARY KEY NOT NULL,
	`media_server_id` text NOT NULL,
	`source_key` text NOT NULL,
	`media_type` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`viewed_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`media_server_id`) REFERENCES `media_server`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_play_source_unique` ON `library_play` (`media_server_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `library_play_viewed_idx` ON `library_play` (`viewed_at`);--> statement-breakpoint
CREATE INDEX `library_play_title_idx` ON `library_play` (`media_server_id`,`media_type`,`tmdb_id`);--> statement-breakpoint
ALTER TABLE `integration` ADD `library_synced_at` integer;--> statement-breakpoint
ALTER TABLE `integration` ADD `library_error` text;--> statement-breakpoint
ALTER TABLE `library_item` ADD `added_at` integer;--> statement-breakpoint
ALTER TABLE `media_server` ADD `history_synced_at` integer;--> statement-breakpoint
ALTER TABLE `media_server` ADD `history_error` text;