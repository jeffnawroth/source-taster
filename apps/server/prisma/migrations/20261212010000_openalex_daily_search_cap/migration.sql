CREATE TABLE "verification"."openalex_search_days" (
    "utc_day" DATE NOT NULL PRIMARY KEY,
    "searches" INTEGER NOT NULL CHECK ("searches" > 0)
);
