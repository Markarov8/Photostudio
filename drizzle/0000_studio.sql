CREATE TABLE `receipts` (
	`owner` text NOT NULL,
	`key` text NOT NULL,
	`fingerprint` text NOT NULL,
	`response` text NOT NULL,
	PRIMARY KEY(`owner`, `key`)
);
--> statement-breakpoint
CREATE TABLE `shoots` (
	`owner` text NOT NULL,
	`id` integer NOT NULL,
	`body` text NOT NULL,
	`deleted` integer NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE TABLE `workspaces` (
	`owner` text PRIMARY KEY NOT NULL,
	`revision` text NOT NULL,
	`data` text NOT NULL,
	`nextCheck` integer NOT NULL
);
