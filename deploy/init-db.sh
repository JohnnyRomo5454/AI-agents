#!/bin/sh
# Runs once, when the database is created. The program gets a user of its own: it owns its database and can create
# its roles, and is not a superuser, who would skip the isolation between businesses.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -v password="$DATABASE_PASSWORD" <<'SQL'
create role ai_agents login createrole password :'password';
create database ai_agents owner ai_agents;
\connect ai_agents
create extension vector;
SQL
