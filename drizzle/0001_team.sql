CREATE TABLE `team_accounts` (
	`userId` integer PRIMARY KEY NOT NULL,
	`login` text NOT NULL,
	`hash` text NOT NULL,
	`active` integer NOT NULL,
	`version` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_accounts_login_unique` ON `team_accounts` (`login`);--> statement-breakpoint
CREATE TABLE `team_activity` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`actor` integer,
	`action` text NOT NULL,
	`target` integer
);
--> statement-breakpoint
CREATE TABLE `team_limits` (
	`bucket` text PRIMARY KEY NOT NULL,
	`hits` integer NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `team_limits_expires` ON `team_limits` (`expires`);--> statement-breakpoint
CREATE TABLE `team_sessions` (
	`digest` text PRIMARY KEY NOT NULL,
	`userId` integer NOT NULL,
	`version` text NOT NULL,
	`client` text NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `team_accounts`(`userId`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `team_sessions_user` ON `team_sessions` (`userId`);--> statement-breakpoint
CREATE INDEX `team_sessions_expires` ON `team_sessions` (`expires`);--> statement-breakpoint
CREATE TABLE `team_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`studioId` text NOT NULL,
	`allowRequests` integer NOT NULL,
	`revision` text NOT NULL,
	`data` text NOT NULL,
	`nextCheck` integer NOT NULL
);
