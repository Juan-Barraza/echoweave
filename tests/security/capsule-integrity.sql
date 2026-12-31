-- capsule-core.mjs supplies a fresh UUID. Never commit these mutations.
BEGIN;
DO $checks$
DECLARE
    cid uuid := ':capsule_id';
    organizer text;
    initial_update timestamptz;
    invalid_assignment text;
BEGIN
    SELECT organizer_id, updated_at INTO STRICT organizer, initial_update
        FROM public.capsules WHERE id = cid;
    BEGIN
        PERFORM public.create_capsule_with_organizer(organizer, ' ', 'Incomplete', '?');
        RAISE EXCEPTION 'Accepted blank name';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF EXISTS (SELECT FROM public.capsules WHERE organizer_id = organizer AND id <> cid) THEN
        RAISE EXCEPTION 'Partial creation';
    END IF;
    BEGIN
        INSERT INTO public.capsules (organizer_id, title, prompt) VALUES (organizer, 'Orphan', '?');
        SET CONSTRAINTS capsules_organizer_membership_fk IMMEDIATE;
        RAISE EXCEPTION 'Accepted missing organizer';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    FOREACH invalid_assignment IN ARRAY ARRAY[
        'title = '' ''', 'prompt = chr(9)', 'version = 0', 'snapshot_version = 0',
        'snapshot_version = version + 1', 'status = ''MANUAL''', 'status = ''OPENED''',
        'opened_at = now()', 'archived_at = now()', 'organizer_id = ''other'''
    ] LOOP
        BEGIN
            EXECUTE 'UPDATE public.capsules SET ' || invalid_assignment || ' WHERE id = $1' USING cid;
            RAISE EXCEPTION 'Accepted invalid capsule assignment %', invalid_assignment;
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;
    UPDATE public.capsules SET status = 'OPENED', opened_at = now() WHERE id = cid;
    IF NOT EXISTS (SELECT FROM public.capsules WHERE id = cid AND updated_at > initial_update) THEN
        RAISE EXCEPTION 'Missing updated_at change';
    END IF;
    BEGIN
        UPDATE public.memberships SET role = 'ORGANIZER' WHERE capsule_id = cid AND user_id <> organizer;
        RAISE EXCEPTION 'Accepted second organizer';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.memberships SET revoked_at = now() WHERE capsule_id = cid AND user_id = organizer;
        RAISE EXCEPTION 'Revoked organizer';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.invitations SET token_hash = 'invalid' WHERE capsule_id = cid;
        RAISE EXCEPTION 'Accepted bad digest';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.invitations SET created_at = now() - interval '2 days',
            expires_at = now() - interval '1 day' WHERE capsule_id = cid;
        UPDATE public.invitations SET used_at = created_at WHERE capsule_id = cid;
        RAISE EXCEPTION 'Consumed expired invitation';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.invitations SET revoked_at = now() WHERE capsule_id = cid;
        UPDATE public.invitations SET used_at = now(), revoked_at = NULL WHERE capsule_id = cid;
        RAISE EXCEPTION 'Consumed revoked invitation';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE public.invitations SET used_at = now() WHERE capsule_id = cid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing test invitation'; END IF;
    BEGIN
        UPDATE public.invitations SET used_at = now() WHERE capsule_id = cid;
        RAISE EXCEPTION 'Consumed twice';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$checks$;
ROLLBACK;
