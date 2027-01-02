-- A voice message or a picture can be read: where the channel keeps it, and what it says once it was read.
-- What the customer sent stays as it was. The file itself is never stored.
alter table messages add column media_id text, add column reading text;
grant update (media_id, reading) on messages to ai_agents_app;
