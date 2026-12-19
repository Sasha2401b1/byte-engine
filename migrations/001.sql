CREATE TABLE administrators (
 id smallint PRIMARY KEY DEFAULT 1 CHECK(id = 1),
 login text UNIQUE NOT NULL, password_hash text NOT NULL
);
CREATE TABLE sessions (
 digest text PRIMARY KEY, administrator smallint NOT NULL REFERENCES administrators ON DELETE CASCADE,
 expires_at timestamptz NOT NULL
);
CREATE TABLE subjects (id text PRIMARY KEY, name text UNIQUE NOT NULL);
INSERT INTO subjects VALUES ('it','Информатика'),('tech','Труд (технология)'),('project','Индивидуальный проект');
CREATE TABLE grades (id smallint PRIMARY KEY);
INSERT INTO grades SELECT generate_series(5,11);
CREATE TABLE lessons (
 id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 subject text NOT NULL REFERENCES subjects, grade smallint NOT NULL REFERENCES grades,
 number integer CHECK(number>0), lesson_date date,
 UNIQUE NULLS NOT DISTINCT(subject,grade,number,lesson_date)
);
CREATE TABLE material_types (id text PRIMARY KEY, name text NOT NULL);
INSERT INTO material_types VALUES ('n','Конспект'),('s','Презентация'),('p','Практикум'),('b','Краткий урок'),('c','Комикс');
CREATE TABLE files (
 id uuid PRIMARY KEY, sha256 text UNIQUE NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 format text NOT NULL CHECK(format IN ('pdf','comic')), bytes integer NOT NULL CHECK(bytes>0),
 pages integer NOT NULL CHECK(pages>0), created_at timestamptz DEFAULT now() NOT NULL
);
CREATE TABLE materials (
 id text PRIMARY KEY CHECK(id ~ '^[a-zA-Z0-9_-]{1,120}$'), title text NOT NULL,
 description text NOT NULL, language text NOT NULL, kind text NOT NULL REFERENCES material_types,
 file_id uuid NOT NULL REFERENCES files, status text NOT NULL CHECK(status IN ('draft','published')),
 published_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
 revision integer NOT NULL DEFAULT 1, CHECK(status<>'published' OR published_at IS NOT NULL)
);
CREATE TABLE lesson_materials (
 lesson_id integer REFERENCES lessons, material_id text REFERENCES materials ON DELETE CASCADE,
 position integer NOT NULL, PRIMARY KEY (lesson_id, material_id), UNIQUE(material_id, position)
);
CREATE TABLE comics (file_id uuid PRIMARY KEY REFERENCES files ON DELETE CASCADE);
CREATE TABLE comic_pages (
 comic_id uuid REFERENCES comics ON DELETE CASCADE, number integer CHECK(number>0),
 width integer NOT NULL CHECK(width>0), height integer NOT NULL CHECK(height>0), PRIMARY KEY(comic_id,number)
);
CREATE TABLE fragments (
 comic_id uuid, page integer, position smallint CHECK(position BETWEEN 1 AND 12),
 bytes integer NOT NULL CHECK(bytes>0), PRIMARY KEY(comic_id,page,position),
 FOREIGN KEY(comic_id,page) REFERENCES comic_pages ON DELETE CASCADE
);
CREATE INDEX publications ON materials(published_at DESC) WHERE status='published';
CREATE INDEX material_files ON materials(file_id);
