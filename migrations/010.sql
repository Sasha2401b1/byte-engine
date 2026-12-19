ALTER TABLE studio_projects ADD COLUMN sync_folder text;
UPDATE studio_projects SET sync=false WHERE sync;
