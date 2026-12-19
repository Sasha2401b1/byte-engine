CREATE TABLE school_changes (
 slot integer REFERENCES school_slots ON DELETE CASCADE,
 original date, replacement date, substitute integer REFERENCES accounts ON DELETE SET NULL,
 PRIMARY KEY(slot,original)
);

-- Для каждой недели определяется фактический день и преподаватель.
CREATE VIEW school_meetings AS
 SELECT s.id slot, s.load, s.period,s.begins,s.finishes,s.location,
        t.room,t.subgroup,r.year, day::date original,
        CASE WHEN x.slot IS NULL THEN day::date ELSE x.replacement END AS scheduled,
        coalesce(x.substitute,t.teacher) teacher, x.substitute
 FROM school_slots s JOIN teaching t ON t.id=s.load
 JOIN school_classes r ON r.id=t.room JOIN school_years y ON y.id=r.year
 CROSS JOIN LATERAL generate_series(y.starts::timestamp,y.ends::timestamp,interval '1 day') day
 LEFT JOIN school_changes x ON x.slot=s.id AND x.original=day::date
 WHERE extract(isodow FROM day)=s.weekday
 AND (s.parity=0 OR s.parity=1+((day::date-date_trunc('week',y.starts::timestamp)::date)/7)%2)
 AND NOT EXISTS(SELECT FROM school_periods p WHERE p.year=y.id AND p.closed
 AND (CASE WHEN x.slot IS NULL THEN day::date ELSE x.replacement END) BETWEEN p.starts AND p.ends);
