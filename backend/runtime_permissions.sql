-- Run once as a PostgreSQL administrator in a dedicated production database.
-- For chat_app_dev, substitute chat_dev_runtime for chat_runtime throughout.
-- Apply the schema first. Set the login password separately with psql.
BEGIN;
CREATE ROLE chat_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO chat_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.users, public.login_sessions, public.login_challenges, public.push_devices,
    public.rooms, public.room_members, public.messages, public.message_receipts,
    public.message_reactions, public.message_stars, public.attachments, public.feedback
TO chat_runtime;
GRANT SELECT, INSERT, DELETE ON public.invitations TO chat_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO chat_runtime;
COMMIT;
