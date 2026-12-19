ALTER TABLE attempts ADD COLUMN furthest integer NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN request_hash text;
CREATE INDEX assessment_activity ON attempts(candidate,ordinal DESC);
