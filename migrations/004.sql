ALTER TABLE imports ADD COLUMN original uuid REFERENCES files, ADD COLUMN reader uuid REFERENCES comics;
CREATE TABLE resources (
 owner_id uuid REFERENCES comics,
 path text NOT NULL,
 sha256 text NOT NULL CHECK(length(sha256)=64),
 bytes integer NOT NULL,
 UNIQUE NULLS NOT DISTINCT(owner_id,path)
);
CREATE INDEX resource_path ON resources(path);
CREATE TABLE tile_checksums (
 comic_id uuid, page integer, position smallint, sha256 text NOT NULL,
 PRIMARY KEY(comic_id,page,position),
 FOREIGN KEY(comic_id,page,position) REFERENCES fragments
);
