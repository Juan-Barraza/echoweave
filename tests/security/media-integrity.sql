-- media-jobs.mjs supplies fresh identities. Every fixture rolls back.
BEGIN;
DO $test$
DECLARE
    author text := ':author';
    other_user text := ':other';
    cid uuid;
    media uuid;
    job uuid;
    lease uuid;
    contribution uuid;
    task uuid;
    digest text := repeat('a',64);
    bad jsonb;
    item text;
    expiration timestamptz := clock_timestamp() + interval '1 hour';
BEGIN
    FOREACH item IN ARRAY ARRAY['upload_receipts','processing_jobs','media_artifacts',
                                 'media_transcriptions','cleanup_tasks'] LOOP
        IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || item)::regclass)
            OR has_any_column_privilege('anon','public.' || item,'SELECT,INSERT,UPDATE,REFERENCES')
            OR has_any_column_privilege('authenticated','public.' || item,'SELECT,INSERT,UPDATE,REFERENCES')
            OR has_table_privilege('service_role','public.' || item,'DELETE,TRUNCATE') THEN
            RAISE EXCEPTION 'Unexpected media privileges';
        END IF;
    END LOOP;
    IF EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
        AND (p.proname LIKE '%media%' OR p.proname IN ('guard_managed_upload','bind_first_upload'))
        AND (p.prosecdef OR has_function_privilege('anon',p.oid,'EXECUTE')
            OR has_function_privilege('authenticated',p.oid,'EXECUTE'))) THEN
        RAISE EXCEPTION 'Unexpected function privileges';
    END IF;
    cid := public.create_capsule_with_organizer(author,'A','Rollback media','?');
    INSERT INTO public.memberships (capsule_id,user_id,role,display_name) VALUES (cid,other_user,'MEMBER','B');

    BEGIN
        PERFORM public.reserve_media_upload(cid,author,'invalid','PHOTO','image/png',5000001,expiration);
        RAISE EXCEPTION 'Oversized photo';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        PERFORM public.reserve_media_upload(cid,author,'invalid','AUDIO','image/png',1,expiration);
        RAISE EXCEPTION 'Mismatched kind';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF EXISTS (SELECT FROM public.media_uploads WHERE capsule_id = cid) THEN RAISE EXCEPTION 'Partial reservation'; END IF;

    SELECT upload_id INTO media FROM public.reserve_media_upload(cid,author,'a','AUDIO','audio/wav',400,expiration);
    BEGIN
        UPDATE public.media_uploads SET status = 'VALIDATED',validated_bytes = 400,
            validated_mime = 'audio/wav',duration_seconds = 2 WHERE id = media;
        RAISE EXCEPTION 'Validated without a job';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    job := public.complete_media_upload(cid,author,media);
    SELECT token INTO STRICT lease FROM public.claim_media_job(60,job);
    FOREACH bad IN ARRAY ARRAY[
        'null','[]','[{}]','[{"text":"a","startSec":0,"endSec":"1"}]',
        '[{"text":"a","startSec":-1,"endSec":1}]',
        '[{"text":"a","startSec":0,"endSec":0}]',
        '[{"text":"a","startSec":0,"endSec":3}]',
        '[{"text":"a","startSec":0,"endSec":1,"extra":1}]',
        '[{"text":"a","startSec":0,"endSec":1},{"text":"b","startSec":0.9,"endSec":2}]',
        '[{"text":"b","startSec":0,"endSec":1},{"text":"a","startSec":1,"endSec":2}]'
    ]::jsonb[] LOOP
        BEGIN
            PERFORM public.confirm_media_job(job,lease,'audio/wav',400,digest,2,
                p_transcription_status => 'TRANSCRIBED',p_transcript => 'a b',p_words => bad);
            RAISE EXCEPTION 'Invalid alignment';
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;
    BEGIN
        PERFORM public.confirm_media_job(job,lease,'audio/wav',400,digest,61,p_transcription_status => 'UNAVAILABLE');
        RAISE EXCEPTION 'Invalid duration';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF EXISTS (SELECT FROM public.media_artifacts WHERE upload_id = media)
       OR EXISTS (SELECT FROM public.media_transcriptions WHERE upload_id = media)
       OR EXISTS (SELECT FROM public.cleanup_tasks WHERE upload_id = media)
       OR (SELECT state FROM public.processing_jobs WHERE id = job) <> 'RUNNING' THEN
        RAISE EXCEPTION 'Partial confirmation';
    END IF;
    PERFORM public.confirm_media_job(job,lease,'audio/wav',400,digest,2,p_transcription_status => 'TRANSCRIBED',
        p_language => 'es',p_transcript => 'a b',
        p_words => '[{"text":"a","startSec":0,"endSec":1},{"text":"b","startSec":1,"endSec":2}]');
    IF public.author_media_job(cid,author,job) IS DISTINCT FROM '{"state":"READY","transcript":"a b"}'::jsonb
        OR public.author_media_job(cid,other_user,job) IS NOT NULL THEN RAISE EXCEPTION 'Unsafe projection'; END IF;

    SELECT id INTO contribution FROM public.create_contribution(cid,author,'AUDIO','Manual',false,media);
    PERFORM public.edit_contribution(cid,author,contribution,1,'Edited',true);
    BEGIN
        PERFORM public.create_contribution_once(cid,author,'reuse','AUDIO','Copy',false,media);
        RAISE EXCEPTION 'Reused media';
    EXCEPTION WHEN SQLSTATE 'EW422' THEN NULL;
    END;
    PERFORM public.schedule_media_cleanup(media);
    IF EXISTS (SELECT FROM public.cleanup_tasks WHERE upload_id = media AND target = 'ORIGINAL') THEN
        RAISE EXCEPTION 'Active reference queued';
    END IF;
    SELECT id INTO STRICT task FROM public.cleanup_tasks WHERE upload_id = media AND target = 'INCOMING';
    IF EXISTS (SELECT FROM public.claim_media_cleanup(30,task)) THEN RAISE EXCEPTION 'Early quarantine cleanup'; END IF;

    -- Simulate an erroneous task from a privileged reconciler. Claim must
    -- independently protect live media. Roll back the injected task too.
    BEGIN
        INSERT INTO public.cleanup_tasks (upload_id,target) VALUES (media,'ORIGINAL') RETURNING id INTO task;
        PERFORM public.claim_media_cleanup(30,task);
        RAISE EXCEPTION 'Live object claimed';
    EXCEPTION WHEN SQLSTATE 'EW409' THEN NULL;
    END;
    PERFORM public.withdraw_contribution(cid,author,contribution);
    IF public.author_media_job(cid,author,job) IS NOT NULL OR
        (SELECT count(*) FROM public.cleanup_tasks WHERE upload_id = media) <> 2 THEN
        RAISE EXCEPTION 'Incomplete withdrawal';
    END IF;
    BEGIN
        PERFORM public.create_contribution(cid,author,'AUDIO','Copy',true,media);
        RAISE EXCEPTION 'Reused withdrawn media';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- Expiry ends first-use eligibility. It must never retire a live binding.
    SELECT upload_id INTO media FROM public.reserve_media_upload(cid,author,'live','PHOTO','image/png',100,
        clock_timestamp() + interval '1 second');
    job := public.complete_media_upload(cid,author,media);
    SELECT token INTO STRICT lease FROM public.claim_media_job(60,job);
    PERFORM public.confirm_media_job(job,lease,'image/png',100,digest,NULL,'image/jpeg',90,repeat('b',64));
    SELECT id INTO contribution FROM public.create_contribution(cid,author,'PHOTO','Caption',false,media);
    PERFORM pg_sleep(1.05);
    PERFORM public.edit_contribution(cid,author,contribution,1,'Retained',false);
    PERFORM public.schedule_media_cleanup(media);
    IF EXISTS (SELECT FROM public.cleanup_tasks WHERE upload_id = media AND target <> 'INCOMING') THEN
        RAISE EXCEPTION 'Expired live binding was queued';
    END IF;

    -- A finalization after expiry must leave no artifact or active lease.
    SELECT upload_id INTO media FROM public.reserve_media_upload(cid,author,'late','PHOTO','image/png',100,
        clock_timestamp() + interval '1 second');
    job := public.complete_media_upload(cid,author,media);
    SELECT token INTO STRICT lease FROM public.claim_media_job(60,job);
    PERFORM pg_sleep(1.05);
    IF public.confirm_media_job(job,lease,'image/png',100,digest,NULL,'image/jpeg',90,repeat('b',64)) <> 'FAILED'
        THEN RAISE EXCEPTION 'Expired result accepted'; END IF;
    IF EXISTS (SELECT FROM public.media_artifacts WHERE upload_id = media)
        OR NOT EXISTS (SELECT FROM public.processing_jobs WHERE id = job AND state = 'FAILED'
                       AND failure_code = 'EXPIRED' AND claim_token IS NULL) THEN
        RAISE EXCEPTION 'Partial expired result';
    END IF;

    -- An unbound upload is eligible for reconciliation without an artifact row.
    INSERT INTO public.media_uploads (capsule_id,owner_id,kind,declared_mime,declared_bytes,created_at,expires_at)
    VALUES (cid,author,'PHOTO','image/png',50,now()-interval '2 hours',now()-interval '1 hour') RETURNING id INTO media;
    INSERT INTO public.upload_receipts VALUES (sha256(convert_to(media::text,'UTF8')),sha256('x'::bytea),media);
    BEGIN
        PERFORM public.complete_media_upload(cid,author,media);
        RAISE EXCEPTION 'Expired completion';
    EXCEPTION WHEN SQLSTATE 'EW409' THEN NULL;
    END;
    PERFORM public.schedule_media_cleanup(media);
    PERFORM public.schedule_media_cleanup(media);
    IF (SELECT count(*) FROM public.cleanup_tasks WHERE upload_id = media) <> 3 THEN
        RAISE EXCEPTION 'Orphan targets';
    END IF;
    SELECT id INTO STRICT task FROM public.cleanup_tasks WHERE upload_id = media AND target = 'INCOMING';
    SELECT token INTO STRICT lease FROM public.claim_media_cleanup(30,task);
    PERFORM public.finish_media_cleanup(task,lease,true);
    IF NOT public.reconcile_media_cleanup(task,(SELECT completed_at FROM public.cleanup_tasks WHERE id = task)) THEN
        RAISE EXCEPTION 'Late object was not requeued';
    END IF;
    SET CONSTRAINTS ALL IMMEDIATE;
END;
$test$;
ROLLBACK;
