CREATE TABLE `season_cache` (
	`tmdb_id` integer NOT NULL,
	`media_type` text NOT NULL,
	`season_number` integer NOT NULL,
	`payload` text NOT NULL,
	`fetched_at` integer NOT NULL,
	PRIMARY KEY(`tmdb_id`, `media_type`, `season_number`)
);
