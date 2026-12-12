CREATE TABLE "verification"."ai_spend_months" (
    "utc_month" DATE NOT NULL PRIMARY KEY CHECK (EXTRACT(DAY FROM "utc_month") = 1),
    "committed_pico_eur" BIGINT NOT NULL CHECK ("committed_pico_eur" >= 0),
    "blocked" BOOLEAN NOT NULL DEFAULT false
);
