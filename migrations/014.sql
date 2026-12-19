ALTER TABLE school_classes ADD archived boolean NOT NULL DEFAULT false;
ALTER TABLE teaching ADD suspended boolean NOT NULL DEFAULT false,
 ADD starts_on date, ADD ends_on date, ADD CHECK(ends_on>=starts_on);
CREATE TABLE teaching_team (
 load integer REFERENCES teaching, teacher integer REFERENCES accounts ON DELETE CASCADE,
 PRIMARY KEY(load,teacher)
);
ALTER TABLE enrolments ADD graduated boolean NOT NULL DEFAULT false;
ALTER TABLE subjects ADD abbreviation text NOT NULL DEFAULT '',
 ADD description text NOT NULL DEFAULT '', ADD first_grade integer NOT NULL DEFAULT 1,
 ADD last_grade integer NOT NULL DEFAULT 11, ADD active boolean NOT NULL DEFAULT true,
 ADD CHECK(first_grade>=1 AND last_grade<=11 AND first_grade<=last_grade);

ALTER VIEW school_meetings RENAME TO school_patterns;
CREATE VIEW school_meetings AS SELECT p.* FROM school_patterns p
 JOIN teaching t ON t.id=p.load JOIN school_classes r ON r.id=p.room
 WHERE NOT t.suspended AND NOT r.archived
 AND (t.starts_on IS NULL OR p.original>=t.starts_on)
 AND (t.ends_on IS NULL OR p.original<=t.ends_on);
