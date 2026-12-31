-- Run before the committed race fixtures in media-queues.mjs. Take the
-- isolation snapshot before checking for unrelated work, even on a quiet DB.
BEGIN ISOLATION LEVEL REPEATABLE READ;
DO $queue$
DECLARE
    actor text := ':author';
    cid uuid;
    live uuid;
    protected_id uuid;
    incoming_id uuid;
    candidate uuid;
    stale uuid := gen_random_uuid();
    lost uuid;
    expired uuid;
    pending uuid;
    claimed record;
    seconds integer;
    deadline timestamptz := clock_timestamp() + interval '1 hour';
BEGIN
    IF current_setting('transaction_isolation') <> 'repeatable read'
       OR EXISTS (SELECT FROM public.cleanup_tasks WHERE state IN ('PENDING','RETRY','RUNNING'))
       OR EXISTS (SELECT FROM public.processing_jobs WHERE state IN ('PENDING','RETRY','RUNNING')) THEN
        RAISE EXCEPTION 'Generic queue tests require isolated fixtures';
    END IF;

    FOREACH seconds IN ARRAY ARRAY[NULL,-1,0,901,2147483647] LOOP
        BEGIN
            PERFORM public.claim_media_job(seconds);
            RAISE EXCEPTION 'Invalid processing lease';
        EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
        END;
        BEGIN
            PERFORM public.claim_media_cleanup(seconds);
            RAISE EXCEPTION 'Invalid cleanup lease';
        EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
        END;
    END LOOP;

    cid := public.create_capsule_with_organizer(actor,'A','Queue rollback','?');

    -- A live original and an early quarantine task sort ahead of all valid
    -- cleanup. Simulate erroneous direct inserts without altering production data.
    INSERT INTO public.media_uploads (capsule_id,owner_id,kind,declared_mime,declared_bytes,expires_at)
    VALUES (cid,actor,'PHOTO','image/png',100,deadline) RETURNING id INTO live;
    UPDATE public.media_uploads SET status = 'VALIDATED', validated_mime = 'image/png', validated_bytes = 100
    WHERE id = live;
    PERFORM public.create_contribution(cid,actor,'PHOTO','Protected',false,live);
    INSERT INTO public.cleanup_tasks (upload_id,target,next_attempt_at)
        VALUES (live,'ORIGINAL',now()-interval '6 minutes') RETURNING id INTO protected_id;
    INSERT INTO public.cleanup_tasks (upload_id,target,next_attempt_at)
        VALUES (live,'INCOMING',now()-interval '5 minutes') RETURNING id INTO incoming_id;
    FOREACH candidate IN ARRAY ARRAY[protected_id,incoming_id] LOOP
        BEGIN
            PERFORM public.claim_media_cleanup(30,candidate);
            RAISE EXCEPTION 'Targeted protected cleanup accepted';
        EXCEPTION WHEN SQLSTATE 'EW409' THEN NULL;
        END;
    END LOOP;

    -- Backdate only newly inserted rollback fixtures. No sleeps or clock mocks.
    INSERT INTO public.media_uploads (capsule_id,owner_id,kind,declared_mime,declared_bytes,
                                      status,created_at,expires_at)
    VALUES (cid,actor,'PHOTO','image/png',100,'REJECTED',now()-interval '2 hours',now()-interval '1 hour')
    RETURNING id INTO candidate;
    INSERT INTO public.cleanup_tasks (upload_id,target,state,attempts,claim_token,lease_until)
        VALUES (candidate,'INCOMING','RUNNING',3,gen_random_uuid(),now()-interval '4 minutes')
        RETURNING id INTO lost;
    INSERT INTO public.cleanup_tasks (upload_id,target,state,attempts,claim_token,lease_until)
        VALUES (candidate,'ORIGINAL','RUNNING',1,stale,now()-interval '3 minutes')
        RETURNING id INTO expired;
    INSERT INTO public.cleanup_tasks (upload_id,target) VALUES (candidate,'SANITIZED') RETURNING id INTO pending;
    SELECT * INTO STRICT claimed FROM public.claim_media_cleanup(900);
    IF claimed.task_id <> expired OR claimed.token = stale OR
       NOT EXISTS (SELECT FROM public.cleanup_tasks WHERE id = lost AND state = 'FAILED'
            AND failure_code = 'LEASE_EXPIRED' AND attempts = 3) THEN
        RAISE EXCEPTION 'Cleanup did not advance past exhausted work';
    END IF;
    BEGIN
        PERFORM public.finish_media_cleanup(expired,stale,true);
        RAISE EXCEPTION 'Stale cleanup completed';
    EXCEPTION WHEN SQLSTATE 'EW409' THEN NULL;
    END;
    SELECT * INTO STRICT claimed FROM public.claim_media_cleanup(900);
    IF claimed.task_id <> pending OR EXISTS (SELECT FROM public.claim_media_cleanup(1))
       OR (SELECT count(*) FROM public.cleanup_tasks WHERE id IN (protected_id,incoming_id)
           AND state = 'PENDING' AND attempts = 0 AND claim_token IS NULL) <> 2 THEN
        RAISE EXCEPTION 'Skipped or mutated protected cleanup';
    END IF;

    -- A direct job insert after cancellation is inconsistent. It must not
    -- be dispatched or prevent the next eligible job from being claimed.
    SELECT upload_id INTO candidate FROM public.reserve_media_upload(cid,actor,'cancel','PHOTO','image/png',100,deadline);
    PERFORM public.cancel_media_upload(cid,actor,candidate);
    INSERT INTO public.processing_jobs (upload_id,next_attempt_at)
        VALUES (candidate,now()-interval '5 minutes');

    SELECT upload_id INTO candidate FROM public.reserve_media_upload(cid,actor,'lost','PHOTO','image/png',100,deadline);
    INSERT INTO public.processing_jobs (upload_id,state,attempts,claim_token,lease_until)
        VALUES (candidate,'RUNNING',3,gen_random_uuid(),now()-interval '4 minutes') RETURNING id INTO lost;
    SELECT upload_id INTO candidate FROM public.reserve_media_upload(cid,actor,'expired','PHOTO','image/png',100,deadline);
    INSERT INTO public.processing_jobs (upload_id,state,attempts,claim_token,lease_until)
        VALUES (candidate,'RUNNING',1,stale,now()-interval '3 minutes') RETURNING id INTO expired;
    SELECT upload_id INTO candidate FROM public.reserve_media_upload(cid,actor,'new','PHOTO','image/png',100,deadline);
    pending := public.complete_media_upload(cid,actor,candidate);
    SELECT * INTO STRICT claimed FROM public.claim_media_job(900);
    IF claimed.job_id <> expired OR claimed.token = stale OR
       NOT EXISTS (SELECT FROM public.processing_jobs WHERE id = lost AND state = 'FAILED'
            AND failure_code = 'LEASE_EXPIRED' AND attempts = 3) THEN
        RAISE EXCEPTION 'Processing did not advance past exhausted work';
    END IF;
    BEGIN
        PERFORM public.fail_media_job(expired,stale,'TIMEOUT');
        RAISE EXCEPTION 'Stale processing failure accepted';
    EXCEPTION WHEN SQLSTATE 'EW409' THEN NULL;
    END;
    SELECT * INTO STRICT claimed FROM public.claim_media_job(900);
    IF claimed.job_id <> pending OR EXISTS (SELECT FROM public.claim_media_job(1)) THEN
        RAISE EXCEPTION 'Unexpected generic job';
    END IF;
END;
$queue$;
ROLLBACK;
