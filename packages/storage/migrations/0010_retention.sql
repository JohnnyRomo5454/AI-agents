-- The marks of what was done outside are only asked for while their job can run again, and jobs that ended are
-- deleted after 30 days.
-- Deleting in batches locks the rows first, which needs `update` too.
grant update, delete on done_keys to ai_agents_app;
create index done_keys_age on done_keys (tenant_id, at);
