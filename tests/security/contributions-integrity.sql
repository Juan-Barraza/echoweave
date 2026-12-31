-- Run via contributions.mjs with two fresh Auth identities. Leave no test rows.
BEGIN;
DO $test$
DECLARE
    author text := ':author';
    other_user text := ':other';
    cid uuid;
    item uuid;
    media uuid;
    bad text;
    initial_version integer;
BEGIN
    cid := public.create_capsule_with_organizer(author, 'A', 'Rollback test', '?');
    INSERT INTO public.memberships (capsule_id, user_id, role, display_name)
        VALUES (cid, other_user, 'MEMBER', 'B');
    BEGIN
        INSERT INTO public.contributions (capsule_id, owner_id, kind) VALUES (cid, author, 'TEXT');
        SET CONSTRAINTS contributions_current_fk IMMEDIATE;
        RAISE EXCEPTION 'Missing current version accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.contributions (capsule_id, owner_id, kind, current_version)
            VALUES (cid, author, 'TEXT', 2);
        RAISE EXCEPTION 'Skipped first version';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    SELECT id INTO STRICT item FROM public.create_contribution(cid, author, 'TEXT', repeat('a', 4000), false);
    PERFORM public.edit_contribution(cid, author, item, 1, 'second', true);
    SELECT version INTO initial_version FROM public.capsules WHERE id = cid;
    IF initial_version <> 3 THEN RAISE EXCEPTION 'Unexpected capsule version'; END IF;
    FOREACH bad IN ARRAY ARRAY['kind = ''PHOTO''', 'owner_id = ' || quote_literal(other_user),
        'capsule_id = gen_random_uuid()', 'current_version = 4', 'current_version = 1'] LOOP
        BEGIN
            EXECUTE 'UPDATE public.contributions SET ' || bad || ' WHERE id = $1' USING item;
            RAISE EXCEPTION 'Invalid identity or version change';
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;
    BEGIN
        UPDATE public.contribution_versions SET text = 'overwrite' WHERE contribution_id = item;
        RAISE EXCEPTION 'Updated history';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        DELETE FROM public.contribution_versions WHERE contribution_id = item AND version = 1;
        RAISE EXCEPTION 'Removed history';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.contribution_versions (contribution_id, version, text, share_on_open)
            VALUES (item, 2, 'duplicate', false);
        RAISE EXCEPTION 'Duplicate version';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    FOREACH bad IN ARRAY ARRAY['', chr(160), repeat('a', 4001), repeat(chr(128512), 2001)] LOOP
        BEGIN
            PERFORM public.edit_contribution(cid, author, item, 2, bad, false);
            RAISE EXCEPTION 'Invalid text';
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;
    BEGIN
        PERFORM public.edit_contribution(cid, author, item, 2, 'third', NULL);
        RAISE EXCEPTION 'Implicit sharing decision';
    EXCEPTION WHEN not_null_violation THEN NULL;
    END;
    IF (SELECT current_version FROM public.contributions WHERE id = item) <> 2
        OR (SELECT version FROM public.capsules WHERE id = cid) <> initial_version
        OR (SELECT count(*) FROM public.contribution_versions WHERE contribution_id = item) <> 2 THEN
        RAISE EXCEPTION 'Partial write';
    END IF;

    INSERT INTO public.media_uploads (capsule_id, owner_id, kind, declared_mime, declared_bytes, expires_at)
        VALUES (cid, author, 'AUDIO', 'audio/wav', 2000000, now() + interval '1 hour') RETURNING id INTO media;
    FOREACH bad IN ARRAY ARRAY['duration_seconds = 61', 'duration_seconds = 0', 'validated_bytes = 1',
        'validated_mime = ''audio/mp3''', 'validated_mime = NULL', 'duration_seconds = NULL'] LOOP
        BEGIN
            EXECUTE 'UPDATE public.media_uploads SET status = ''VALIDATED'', ' ||
                CASE WHEN bad LIKE 'duration%' THEN 'validated_bytes = 2000000, validated_mime = ''audio/wav'', '
                     WHEN bad LIKE 'validated_bytes%' THEN 'duration_seconds = 60, validated_mime = ''audio/wav'', '
                     ELSE 'duration_seconds = 60, validated_bytes = 2000000, ' END ||
                bad || ' WHERE id = $1' USING media;
            RAISE EXCEPTION 'Invalid media validation';
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;
    UPDATE public.media_uploads SET status = 'VALIDATED', validated_bytes = 2000000,
        validated_mime = 'audio/wav', duration_seconds = 60 WHERE id = media;
    BEGIN
        UPDATE public.media_uploads SET owner_id = other_user WHERE id = media;
        RAISE EXCEPTION 'Reassigned media';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    PERFORM public.create_contribution(cid, author, 'AUDIO', 'Transcript', false, media);
    INSERT INTO public.media_uploads (capsule_id, owner_id, kind, declared_mime, declared_bytes,
        created_at, expires_at, status, validated_at, validated_mime, validated_bytes)
    VALUES (cid, author, 'PHOTO', 'image/jpeg', 5000000, now() - interval '2 days',
        now() - interval '1 day', 'VALIDATED', now() - interval '36 hours', 'image/jpeg', 5000000)
    RETURNING id INTO media;
    BEGIN
        PERFORM public.create_contribution(cid, author, 'PHOTO', 'Expired', false, media);
        RAISE EXCEPTION 'Expired upload accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    SET CONSTRAINTS ALL IMMEDIATE;
END;
$test$;
ROLLBACK;
