CREATE TABLE studio_projects(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id integer NOT NULL REFERENCES accounts,
 rev integer NOT NULL DEFAULT 1, body jsonb NOT NULL,
 material text UNIQUE REFERENCES materials, published_rev integer,
 updated timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE studio_versions(
 project uuid REFERENCES studio_projects, rev integer, body jsonb NOT NULL,
 saved timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(project,rev)
);
CREATE FUNCTION studio_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO studio_versions(project,rev,body) VALUES(NEW.id,NEW.rev,NEW.body);
 RETURN NEW;
END $$;
CREATE TRIGGER studio_history AFTER INSERT OR UPDATE OF body ON studio_projects
 FOR EACH ROW EXECUTE FUNCTION studio_snapshot();
CREATE TABLE studio_files(
 owner_id integer REFERENCES accounts, sha text CHECK(sha ~ '^[0-9a-f]{64}$'),
 mime text NOT NULL, bytes integer NOT NULL, PRIMARY KEY(owner_id,sha)
);
CREATE TABLE studio_preferences(
 owner_id integer PRIMARY KEY REFERENCES accounts, prefs jsonb NOT NULL DEFAULT '{}',
 drive_token text, oauth_state text, expires timestamptz, folder text
);
CREATE TABLE studio_jobs(
 id uuid PRIMARY KEY, owner_id integer NOT NULL REFERENCES accounts,
 project uuid NOT NULL, rev integer NOT NULL, FOREIGN KEY(project,rev) REFERENCES studio_versions,
 kind text NOT NULL CHECK(kind IN ('build','image','chat','sync','restore')),
 payload jsonb NOT NULL, status text NOT NULL DEFAULT 'queued',
 result jsonb, error text, reserved numeric(14,6) NOT NULL DEFAULT 0,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX studio_work ON studio_jobs(created) WHERE status='queued';
CREATE INDEX studio_history_jobs ON studio_jobs(project,created DESC);
