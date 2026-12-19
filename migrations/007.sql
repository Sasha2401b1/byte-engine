CREATE TABLE daily_statistics (
 site integer REFERENCES sites, day date, kind text, material text,
 hits bigint NOT NULL DEFAULT 1,
 PRIMARY KEY(site, day, kind, material)
);
