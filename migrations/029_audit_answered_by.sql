-- Who answered an audit item. Null is a person (every answer so far). The owner has no analyst to
-- sit with the audit, so an AI reader may answer it; its answers carry its name, so they can be
-- reported apart from a person's and never read as human ground truth.
alter table verification_audit add column if not exists answered_by text;
