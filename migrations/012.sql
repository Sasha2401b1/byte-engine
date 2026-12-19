INSERT INTO grades SELECT generate_series(1,4) ON CONFLICT DO NOTHING;
INSERT INTO subjects(id,name) VALUES
 ('math','Математика'),('algebra','Алгебра'),('geometry','Геометрия'),
 ('probability','Вероятность и статистика'),('physics','Физика'),('chemistry','Химия'),
 ('biology','Биология'),('history','История'),('russian','Русский язык'),
 ('literature','Литература'),('english','Английский язык') ON CONFLICT DO NOTHING;

CREATE TABLE school_years (
 id serial PRIMARY KEY, name text NOT NULL UNIQUE, starts date NOT NULL, ends date NOT NULL,
 days integer NOT NULL CHECK(days IN (5,6)), zone text NOT NULL,
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','active','archive')),
 CHECK(ends>starts AND ends-starts<=366)
);
CREATE UNIQUE INDEX one_active_year ON school_years(state) WHERE state='active';
CREATE TABLE school_periods (
 id serial PRIMARY KEY, year integer NOT NULL REFERENCES school_years,
 name text NOT NULL, starts date NOT NULL, ends date NOT NULL CHECK(ends>=starts),
 closed boolean NOT NULL, UNIQUE(year,name,starts)
);
CREATE TABLE school_classes (
 id serial PRIMARY KEY, year integer NOT NULL REFERENCES school_years,
 grade smallint NOT NULL REFERENCES grades, letter text NOT NULL,
 mentor integer REFERENCES accounts ON DELETE SET NULL,
 UNIQUE(year,grade,letter), UNIQUE(year,id)
);
CREATE TABLE enrolments (
 id serial PRIMARY KEY, year integer NOT NULL, room integer NOT NULL,
 student integer REFERENCES accounts ON DELETE SET NULL,
 joined timestamptz NOT NULL DEFAULT now(), departed timestamptz,
 FOREIGN KEY(year,room) REFERENCES school_classes(year,id)
);
CREATE UNIQUE INDEX one_class ON enrolments(year,student) WHERE departed IS NULL;
CREATE TABLE teaching (
 id serial PRIMARY KEY, room integer NOT NULL REFERENCES school_classes,
 subject text NOT NULL REFERENCES subjects, teacher integer REFERENCES accounts ON DELETE SET NULL,
 subgroup text NOT NULL, weekly integer NOT NULL CHECK(weekly>0), hours integer NOT NULL CHECK(hours>0),
 UNIQUE(room,subject,teacher,subgroup)
);
CREATE TABLE group_members (
 load integer REFERENCES teaching, enrolment integer REFERENCES enrolments,
 PRIMARY KEY(load,enrolment)
);
CREATE TABLE school_slots (
 id serial PRIMARY KEY, load integer NOT NULL REFERENCES teaching,
 weekday integer NOT NULL CHECK(weekday BETWEEN 1 AND 6), period integer NOT NULL,
 begins time NOT NULL, finishes time NOT NULL CHECK(finishes>begins),
 parity integer NOT NULL CHECK(parity BETWEEN 0 AND 2), location text NOT NULL,
 UNIQUE(load,weekday,period,parity)
);
-- Общая исходная программа и независимые снимки классов.
CREATE TABLE programmes (
 id serial PRIMARY KEY, content jsonb NOT NULL
);
CREATE TABLE plan_versions (
 load integer REFERENCES teaching, revision integer CHECK(revision>0),
 programme integer NOT NULL REFERENCES programmes, content jsonb NOT NULL,
 archived boolean NOT NULL, operation text NOT NULL, author integer REFERENCES accounts ON DELETE SET NULL,
 stamp timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(load,revision)
);
CREATE TABLE school_favorites (
 account integer REFERENCES accounts ON DELETE CASCADE,
 material text REFERENCES materials ON DELETE CASCADE, PRIMARY KEY(account,material)
);
