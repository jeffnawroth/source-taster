-- One public contract at launch; Check execution no longer branches by API major.
ALTER TABLE "verification"."checks" DROP COLUMN "api_version";
