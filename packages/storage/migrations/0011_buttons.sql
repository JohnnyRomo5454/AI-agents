-- A button that was pressed says when its question went out: the "yes" of an old question must not accept a new one.
alter table messages add column asked_at timestamptz;
grant update (asked_at) on messages to ai_agents_app;
