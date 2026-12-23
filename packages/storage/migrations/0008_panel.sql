-- What the panel needs: who attends a conversation, what nobody could answer, and when to warn about the money.

alter table conversations add column taken_by text;

-- A question that the knowledge of the business could not answer. It dies with its conversation.
create table unanswered_questions (
  tenant_id text not null,
  id text not null,
  conversation_id text not null,
  question text not null,
  -- The words that say what it is about: two questions with the same ones are the same question.
  topic text not null,
  asked_at timestamptz not null,
  -- Somebody added the answer, or decided that there is none to add.
  resolved_at timestamptz,
  primary key (tenant_id, id),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('unanswered_questions', 'select, insert, update, delete');
create index unanswered_questions_open on unanswered_questions (tenant_id, topic) where resolved_at is null;
create index unanswered_questions_conversation on unanswered_questions (tenant_id, conversation_id);
-- The same run that is tried again asks the same thing once.
create unique index unanswered_questions_once on unanswered_questions (tenant_id, conversation_id, topic) where resolved_at is null;

-- The part of the daily budget from which the business is warned.
alter table tenants add column alert_share numeric(3, 2) not null default 0.80 check (alert_share > 0 and alert_share <= 1);
