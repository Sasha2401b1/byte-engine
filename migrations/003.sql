CREATE TABLE imports (
 material_id text PRIMARY KEY REFERENCES materials,
 entry text UNIQUE NOT NULL, digest text NOT NULL, metadata jsonb NOT NULL
);
CREATE TABLE source_links (
 path text, material_id text REFERENCES imports, file_id uuid REFERENCES files,
 PRIMARY KEY(path,material_id,file_id)
);
CREATE TABLE videos (path text PRIMARY KEY, metadata jsonb NOT NULL);
