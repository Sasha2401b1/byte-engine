CREATE TABLE deliveries (
 id serial PRIMARY KEY, creator int NOT NULL REFERENCES accounts, load int NOT NULL REFERENCES teaching,
 item int NOT NULL, rev int NOT NULL, FOREIGN KEY(item,rev) REFERENCES bank_versions,
 settings jsonb NOT NULL, opens timestamptz NOT NULL, closes timestamptz NOT NULL CHECK(closes>opens),
 paused timestamptz, closed boolean NOT NULL DEFAULT false, withdrawn boolean NOT NULL DEFAULT false,
 publication boolean, created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_owner ON deliveries(creator,load);
CREATE INDEX delivery_related ON deliveries(item,closes);
CREATE TABLE candidates (
 id serial PRIMARY KEY, delivery int NOT NULL REFERENCES deliveries, student int NOT NULL REFERENCES accounts,
 variant int NOT NULL CHECK(variant>0), status text NOT NULL DEFAULT '', extra int NOT NULL DEFAULT 0,
 bonus int NOT NULL DEFAULT 0, selected int, paper jsonb, version int NOT NULL DEFAULT 0,
 UNIQUE(delivery,student)
);
CREATE INDEX candidate_list ON candidates(student,delivery);
CREATE TABLE attempts (
 id serial PRIMARY KEY, candidate int NOT NULL REFERENCES candidates, ordinal int NOT NULL CHECK(ordinal>0),
 variant int NOT NULL, layout jsonb NOT NULL, started timestamptz NOT NULL DEFAULT clock_timestamp(),
 deadline timestamptz NOT NULL, finished timestamptz, invalid boolean NOT NULL DEFAULT false,
 activity timestamptz NOT NULL DEFAULT clock_timestamp(), paused_ms bigint NOT NULL DEFAULT 0,
 version int NOT NULL DEFAULT 0, answers jsonb NOT NULL DEFAULT '{}', result jsonb,
 UNIQUE(candidate,ordinal), CHECK(finished IS NOT NULL OR result IS NULL)
);
CREATE UNIQUE INDEX one_live ON attempts(candidate) WHERE finished IS NULL;
CREATE INDEX assessment_deadlines ON attempts(deadline) WHERE finished IS NULL;
CREATE TABLE delivery_history (
 id serial PRIMARY KEY, delivery int NOT NULL REFERENCES deliveries, candidate int REFERENCES candidates,
 actor int REFERENCES accounts, stamp timestamptz NOT NULL DEFAULT clock_timestamp(),
 action text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', batch uuid
);
CREATE INDEX delivery_log ON delivery_history(delivery,id);
CREATE INDEX delivery_batch ON delivery_history(batch) WHERE batch IS NOT NULL;
CREATE TABLE submissions (
 attempt int REFERENCES attempts, position int NOT NULL, format text NOT NULL,
 content bytea NOT NULL CHECK(octet_length(content)<=2097152), PRIMARY KEY(attempt,position)
);
