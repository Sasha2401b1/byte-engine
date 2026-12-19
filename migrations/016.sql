ALTER TABLE plan_versions ADD import_batch uuid;
CREATE INDEX plan_batch ON plan_versions(import_batch) WHERE import_batch IS NOT NULL;
