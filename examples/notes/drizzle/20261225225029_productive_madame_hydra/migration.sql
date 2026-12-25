CREATE TABLE `notes` (
	`id` integer PRIMARY KEY,
	`owner_id` integer NOT NULL,
	`title` text NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`favorite` integer DEFAULT false NOT NULL,
	CONSTRAINT `fk_notes_owner_id_users_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`token` text PRIMARY KEY,
	`user_id` integer NOT NULL,
	CONSTRAINT `fk_sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`password_hash` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `notes_owner_id_index` ON `notes` (`owner_id`);