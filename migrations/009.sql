CREATE TABLE studio_originals(
 owner_id integer, image text, original text,
 PRIMARY KEY(owner_id,image,original),
 FOREIGN KEY(owner_id,image) REFERENCES studio_files,
 FOREIGN KEY(owner_id,original) REFERENCES studio_files
);
ALTER TABLE studio_projects ADD COLUMN sync boolean NOT NULL DEFAULT false;
