-- Forward correction to 006. Keep function identities, invoker rights,
-- existing ACLs and both trigger attachments. No queue history is rewritten.
-- The technical lease budget is 1..900 seconds for both worker types.
CREATE OR REPLACE FUNCTION public.guard_media_queue() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    NEW.updated_at := clock_timestamp();
    IF OLD.state IN ('READY','DONE','FAILED') THEN
        IF TG_TABLE_NAME = 'cleanup_tasks' AND NEW.state = 'PENDING' THEN RETURN NEW; END IF;
    ELSIF NEW.state = 'RUNNING' THEN
        -- Both queues grant column-level UPDATE to the invoker role. Compare
        -- against server time, never an updated_at value supplied by the caller.
        IF NEW.lease_until > NEW.updated_at + interval '900 seconds' THEN
            RAISE EXCEPTION 'Invalid lease' USING ERRCODE = '22023';
        END IF;
        IF NEW.attempts = OLD.attempts + 1 AND NEW.claim_token IS DISTINCT FROM OLD.claim_token
           AND NEW.lease_until > NEW.updated_at AND
           ((OLD.state IN ('PENDING','RETRY') AND OLD.next_attempt_at <= NEW.updated_at)
            OR (OLD.state = 'RUNNING' AND OLD.lease_until <= NEW.updated_at)) THEN RETURN NEW; END IF;
    ELSIF NEW.attempts = OLD.attempts THEN
        IF NEW.state = 'FAILED' AND NEW.failure_code IN ('CANCELLED','EXPIRED','UNAUTHORIZED') THEN RETURN NEW; END IF;
        IF OLD.state = 'RUNNING' THEN
            IF OLD.lease_until > NEW.updated_at AND NEW.state IN ('RETRY','READY','DONE','FAILED') THEN
                RETURN NEW;
            END IF;
            IF NEW.state = 'FAILED' AND NEW.failure_code = 'LEASE_EXPIRED'
                AND OLD.lease_until <= NEW.updated_at AND OLD.attempts = 3 THEN RETURN NEW; END IF;
        END IF;
    END IF;
    RAISE EXCEPTION 'Invalid queue transition' USING ERRCODE = 'EW409';
END;
$$;

-- A fixed due cutoff keeps each poll finite. Lock only one queue row at a
-- time and continue past retired work in generic mode.
CREATE OR REPLACE FUNCTION public.claim_media_cleanup(p_lease_seconds integer, p_task_id uuid DEFAULT NULL)
RETURNS TABLE (task_id uuid, token uuid, storage_key text, deadline timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    cutoff timestamptz := clock_timestamp();
    task public.cleanup_tasks%ROWTYPE;
BEGIN
    IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 1 AND 900 THEN
        RAISE EXCEPTION 'Invalid lease' USING ERRCODE = '22023';
    END IF;
    LOOP
        -- Filter generic work before LIMIT. A targeted due row must reach
        -- the locked check below so callers still get EW409 on protection.
        SELECT t.* INTO task FROM public.cleanup_tasks t
        JOIN public.media_uploads u ON u.id = t.upload_id
        WHERE (p_task_id IS NULL OR t.id = p_task_id)
          AND ((t.state IN ('PENDING','RETRY') AND t.next_attempt_at <= cutoff)
            OR (t.state = 'RUNNING' AND t.lease_until <= cutoff))
          AND (p_task_id IS NOT NULL OR (
              (t.target <> 'INCOMING' OR u.expires_at <= cutoff)
              AND public.media_cleanup_allowed(t.upload_id,t.target)))
        ORDER BY coalesce(t.lease_until,t.next_attempt_at),t.id
        LIMIT 1 FOR UPDATE OF t SKIP LOCKED;
        IF NOT FOUND THEN RETURN; END IF;
        IF NOT public.media_cleanup_allowed(task.upload_id,task.target) OR
           (task.target = 'INCOMING' AND EXISTS (SELECT FROM public.media_uploads u
            WHERE u.id = task.upload_id AND u.expires_at > clock_timestamp())) THEN
            IF p_task_id IS NULL THEN CONTINUE; END IF;
            RAISE EXCEPTION 'Object protected' USING ERRCODE = 'EW409';
        END IF;
        IF task.attempts >= 3 THEN
            UPDATE public.cleanup_tasks SET state = 'FAILED', failure_code = 'LEASE_EXPIRED',
                lease_until = NULL, claim_token = NULL, updated_at = clock_timestamp(), completed_at = clock_timestamp()
            WHERE id = task.id;
            IF p_task_id IS NOT NULL THEN RETURN; END IF;
            CONTINUE;
        END IF;
        EXIT;
    END LOOP;

    UPDATE public.cleanup_tasks SET state = 'RUNNING', attempts = attempts + 1,
        claim_token = gen_random_uuid(), lease_until = clock_timestamp() + make_interval(secs => p_lease_seconds),
        updated_at = clock_timestamp(), failure_code = NULL
    WHERE id = task.id RETURNING * INTO task;
    RETURN QUERY SELECT task.id,task.claim_token,public.media_storage_key(task.upload_id,task.target),task.lease_until;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_media_job(p_lease_seconds integer, p_job_id uuid DEFAULT NULL)
RETURNS TABLE (job_id uuid, token uuid, deadline timestamptz, upload_id uuid, object_id uuid,
               kind text, mime text, declared_bytes integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    cutoff timestamptz := clock_timestamp();
    job public.processing_jobs%ROWTYPE;
    blocked text;
BEGIN
    IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 1 AND 900 THEN
        RAISE EXCEPTION 'Invalid lease' USING ERRCODE = '22023';
    END IF;
    LOOP
        -- A raw job insert for a previously cancelled upload cannot be
        -- published. Leave it for investigation instead of blocking the queue.
        SELECT j.* INTO job FROM public.processing_jobs j
        JOIN public.media_uploads u ON u.id = j.upload_id
        WHERE (p_job_id IS NULL OR j.id = p_job_id) AND u.status = 'PENDING'
          AND ((j.state IN ('PENDING','RETRY') AND j.next_attempt_at <= cutoff)
            OR (j.state = 'RUNNING' AND j.lease_until <= cutoff))
        ORDER BY coalesce(j.lease_until,j.next_attempt_at),j.id
        LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
        IF NOT FOUND THEN RETURN; END IF;
        blocked := public.media_job_blocker(job.upload_id);
        IF blocked IS NOT NULL OR job.attempts >= 3 THEN
            UPDATE public.processing_jobs SET state = 'FAILED', failure_code = coalesce(blocked,'LEASE_EXPIRED'),
                claim_token = NULL, lease_until = NULL, updated_at = clock_timestamp(), completed_at = clock_timestamp()
            WHERE id = job.id;
            IF p_job_id IS NOT NULL THEN RETURN; END IF;
            CONTINUE;
        END IF;
        EXIT;
    END LOOP;

    UPDATE public.processing_jobs SET state = 'RUNNING', attempts = attempts + 1,
        claim_token = gen_random_uuid(), lease_until = clock_timestamp() + make_interval(secs => p_lease_seconds),
        updated_at = clock_timestamp(), failure_code = NULL
    WHERE id = job.id RETURNING * INTO job;
    RETURN QUERY SELECT job.id,job.claim_token,job.lease_until,u.id,u.object_id,u.kind,u.declared_mime,u.declared_bytes
        FROM public.media_uploads u WHERE u.id = job.upload_id;
END;
$$;
