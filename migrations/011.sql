CREATE TABLE api_connections (
 owner_id integer REFERENCES accounts,
 service text NOT NULL,
 settings jsonb NOT NULL DEFAULT '{}',
 checked timestamptz,
 succeeded timestamptz,
 latency integer,
 failure text,
 errors jsonb NOT NULL DEFAULT '[]',
 PRIMARY KEY(owner_id,service)
);
