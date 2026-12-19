-- Закрытый файл не попадает в хранилище публичного каталога или в его дедупликацию.
CREATE TABLE school_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 load integer NOT NULL REFERENCES teaching,
 label text NOT NULL,
 body bytea NOT NULL CHECK(octet_length(body) BETWEEN 1 AND 10485760),
 author integer REFERENCES accounts ON DELETE SET NULL,
 stamp timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_files_load ON school_files(load);
