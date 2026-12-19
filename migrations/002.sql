ALTER TABLE files DROP CONSTRAINT files_format_check,
 ADD CHECK(format IN ('pdf','comic','step'));
ALTER TABLE lessons DROP CONSTRAINT lessons_subject_grade_number_lesson_date_key,
 ADD COLUMN section text NOT NULL DEFAULT '',
 ADD UNIQUE NULLS NOT DISTINCT(subject,grade,number,lesson_date,section);
ALTER TABLE materials
 ADD COLUMN parent text REFERENCES materials CHECK(parent<>id),
 ADD COLUMN sort_index integer,
 ADD COLUMN trashed boolean NOT NULL DEFAULT false,
 ADD CHECK(NOT trashed OR status='draft');
CREATE TABLE attachments (
 material_id text REFERENCES materials ON DELETE CASCADE,
 position integer CHECK(position>0),
 file_id uuid NOT NULL REFERENCES files,
 label text NOT NULL,
 PRIMARY KEY(material_id,position)
);
CREATE INDEX attachment_files ON attachments(file_id);
INSERT INTO attachments SELECT id,1,file_id,'' FROM materials;
CREATE TABLE history (
 material_id text REFERENCES materials, revision integer, snapshot jsonb NOT NULL,
 PRIMARY KEY(material_id,revision)
);
