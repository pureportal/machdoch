ALTER TABLE cloud_schedules DROP CONSTRAINT cloud_issue_schedules_missed_check;
UPDATE cloud_schedules SET missed='bounded_all' WHERE missed='bounded-all';
ALTER TABLE cloud_schedules ADD CONSTRAINT cloud_schedules_missed_check CHECK (missed IN ('skip','latest','bounded_all'));
UPDATE cloud_schedule_revisions SET snapshot=jsonb_set(snapshot,'{missed}','"bounded_all"') WHERE snapshot->>'missed'='bounded-all';
