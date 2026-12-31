-- Durable media processing. Amplify runs the entire migration in one transaction.
-- Migration 002 already makes upload_id immutable from version one onward.
LOCK TABLE public.contribution_versions IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM public.contribution_versions WHERE upload_id IS NOT NULL
               GROUP BY upload_id HAVING count(DISTINCT contribution_id) > 1)
       OR EXISTS (SELECT FROM public.contribution_versions v
                  LEFT JOIN public.contribution_versions first_version
                    ON first_version.contribution_id = v.contribution_id AND first_version.version = 1
                  WHERE v.upload_id IS DISTINCT FROM first_version.upload_id) THEN
        RAISE EXCEPTION 'Incompatible upload history. Review bindings before migration.' USING ERRCODE = '23514';
    END IF;
END;
$$;
CREATE UNIQUE INDEX contribution_first_upload ON public.contribution_versions(upload_id)
    WHERE version = 1 AND upload_id IS NOT NULL;

-- The request hash includes the actor, capsule and operation. Scope and object
-- identity come from the immutable upload. Administrative teardown follows it.
CREATE TABLE public.upload_receipts (
    request_hash bytea PRIMARY KEY CHECK (octet_length(request_hash) = 32),
    body_hash bytea NOT NULL CHECK (octet_length(body_hash) = 32),
    upload_id uuid UNIQUE NOT NULL REFERENCES public.media_uploads(id) ON DELETE CASCADE
);

CREATE TABLE public.processing_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    upload_id uuid UNIQUE NOT NULL REFERENCES public.upload_receipts(upload_id) ON DELETE CASCADE,
    state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','RUNNING','RETRY','READY','FAILED')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(next_attempt_at)),
    claim_token uuid,
    lease_until timestamptz CHECK (isfinite(lease_until)),
    failure_code text CHECK (failure_code IN ('STORAGE_ERROR','TIMEOUT','INVALID_MEDIA','EXPIRED','UNAUTHORIZED','CANCELLED','LEASE_EXPIRED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    CHECK (updated_at >= created_at AND (completed_at IS NULL OR completed_at >= created_at)),
    CHECK ((state = 'RUNNING') = (claim_token IS NOT NULL)
        AND (state = 'RUNNING') = (lease_until IS NOT NULL)),
    CHECK ((state IN ('READY','FAILED')) = (completed_at IS NOT NULL)),
    CHECK ((state IN ('RETRY','FAILED')) = (failure_code IS NOT NULL)),
    CHECK ((state <> 'PENDING' OR attempts = 0) AND (state <> 'RETRY' OR attempts BETWEEN 1 AND 2)
        AND (state NOT IN ('RUNNING','READY') OR attempts > 0))
);

CREATE TABLE public.media_artifacts (
    upload_id uuid NOT NULL REFERENCES public.processing_jobs(upload_id) ON DELETE CASCADE,
    variant text NOT NULL CHECK (variant IN ('ORIGINAL','SANITIZED')),
    mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp','audio/wav')),
    actual_bytes integer NOT NULL CHECK (actual_bytes > 0),
    sha256_hex text NOT NULL CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
    duration_seconds numeric,
    PRIMARY KEY (upload_id, variant),
    CHECK (CASE WHEN mime = 'audio/wav' THEN variant = 'ORIGINAL' AND actual_bytes <= 2000000
            AND duration_seconds IS NOT NULL AND duration_seconds > 0 AND duration_seconds <= 60
        ELSE duration_seconds IS NULL END)
);

CREATE TABLE public.media_transcriptions (
    upload_id uuid PRIMARY KEY REFERENCES public.processing_jobs(upload_id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('TRANSCRIBED','UNAVAILABLE','TRANSCRIPTION_FAILED',
        'TRANSCRIPTION_TIMEOUT','NO_SPEECH','TOO_SHORT_TO_TRANSCRIBE')),
    language text CHECK (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]+)*$'),
    transcript text,
    words jsonb,
    CHECK (CASE WHEN status = 'TRANSCRIBED' THEN transcript IS NOT NULL AND transcript ~ '[^[:space:]]'
           ELSE transcript IS NULL AND words IS NULL END)
);

CREATE TABLE public.cleanup_tasks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    upload_id uuid NOT NULL REFERENCES public.media_uploads(id) ON DELETE CASCADE,
    target text NOT NULL CHECK (target IN ('INCOMING','ORIGINAL','SANITIZED')),
    UNIQUE (upload_id, target),
    state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','RUNNING','RETRY','DONE','FAILED')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(next_attempt_at)),
    claim_token uuid,
    lease_until timestamptz CHECK (isfinite(lease_until)),
    failure_code text CHECK (failure_code IN ('DELETE_FAILED','LEASE_EXPIRED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    CHECK (updated_at >= created_at AND (completed_at IS NULL OR completed_at >= created_at)),
    CHECK ((state = 'RUNNING') = (claim_token IS NOT NULL)
        AND (state = 'RUNNING') = (lease_until IS NOT NULL)),
    CHECK ((state IN ('DONE','FAILED')) = (completed_at IS NOT NULL)),
    CHECK ((state IN ('RETRY','FAILED')) = (failure_code IS NOT NULL)),
    CHECK ((state <> 'PENDING' OR attempts = 0) AND (state <> 'RETRY' OR attempts BETWEEN 1 AND 2)
        AND (state NOT IN ('RUNNING','DONE') OR attempts > 0))
);

CREATE INDEX processing_due ON public.processing_jobs(next_attempt_at, id) WHERE state IN ('PENDING','RETRY');
CREATE INDEX processing_expired ON public.processing_jobs(lease_until, id) WHERE state = 'RUNNING';
CREATE INDEX cleanup_due ON public.cleanup_tasks(next_attempt_at, id) WHERE state IN ('PENDING','RETRY');
CREATE INDEX cleanup_expired ON public.cleanup_tasks(lease_until, id) WHERE state = 'RUNNING';

ALTER TABLE public.upload_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processing_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_transcriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cleanup_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.upload_receipts, public.processing_jobs, public.media_artifacts,
    public.media_transcriptions, public.cleanup_tasks FROM PUBLIC, anon, authenticated, service_role;

-- Never accept an external key or URL. The sanitized derivative is deterministic.
CREATE FUNCTION public.media_storage_key(p_upload_id uuid, p_target text) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT CASE p_target
        WHEN 'INCOMING' THEN 'quarantine/incoming/' || u.id
        WHEN 'ORIGINAL' THEN 'validated/' || u.object_id
        WHEN 'SANITIZED' THEN 'derived/' || u.object_id || '/sanitized'
    END FROM public.media_uploads u WHERE u.id = p_upload_id;
$$;

-- The upload lock serializes the first binding with retirement. Keep the error
-- recognized by create_contribution_once, including for a withdrawn binding.
CREATE FUNCTION public.bind_first_upload() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.media_uploads WHERE id = NEW.upload_id FOR UPDATE;
    IF EXISTS (SELECT FROM public.contribution_versions WHERE upload_id = NEW.upload_id AND version = 1)
       OR EXISTS (SELECT FROM public.cleanup_tasks WHERE upload_id = NEW.upload_id AND target <> 'INCOMING') THEN
        RAISE EXCEPTION 'Upload unavailable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER prevent_upload_reuse BEFORE INSERT ON public.contribution_versions
    FOR EACH ROW WHEN (NEW.version = 1 AND NEW.upload_id IS NOT NULL)
    EXECUTE FUNCTION public.bind_first_upload();

-- Short critical sections only. Neither signing nor object I/O belongs here.
CREATE FUNCTION public.reserve_media_upload(
    p_capsule_id uuid, p_owner_id text, p_key text, p_kind text, p_mime text,
    p_bytes integer, p_expires_at timestamptz
) RETURNS TABLE (upload_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    attempt bytea := sha256(convert_to(jsonb_build_array('upload',p_capsule_id,p_owner_id,p_key)::text,'UTF8'));
    payload bytea := sha256(convert_to(jsonb_build_array(p_kind,p_mime,p_bytes)::text,'UTF8'));
    prior public.upload_receipts%ROWTYPE;
    item public.media_uploads%ROWTYPE;
BEGIN
    IF p_key IS NULL OR p_key !~ '[^[:space:]]' THEN RAISE EXCEPTION 'Missing key' USING ERRCODE = '22023'; END IF;
    IF public.lock_contribution_capsule(p_capsule_id,p_owner_id) NOT IN ('DRAFT','COLLECTING') THEN
        RAISE EXCEPTION 'Closed' USING ERRCODE = 'EW409';
    END IF;
    SELECT * INTO prior FROM public.upload_receipts WHERE request_hash = attempt;
    IF FOUND THEN
        SELECT * INTO item FROM public.media_uploads u WHERE u.id = prior.upload_id
            AND u.capsule_id = p_capsule_id AND u.owner_id = p_owner_id FOR UPDATE;
        IF NOT FOUND OR prior.body_hash IS DISTINCT FROM payload OR item.status <> 'PENDING'
            OR item.expires_at <= clock_timestamp()
            OR EXISTS (SELECT FROM public.processing_jobs j WHERE j.upload_id = prior.upload_id) THEN
            RAISE EXCEPTION 'Reservation conflict' USING ERRCODE = 'EW409';
        END IF;
    ELSE
        INSERT INTO public.media_uploads (capsule_id,owner_id,kind,declared_mime,declared_bytes,expires_at)
        VALUES (p_capsule_id,p_owner_id,p_kind,p_mime,p_bytes,p_expires_at) RETURNING * INTO item;
        INSERT INTO public.upload_receipts VALUES (attempt,payload,item.id);
    END IF;
    RETURN QUERY SELECT item.id,item.expires_at;
END;
$$;

CREATE FUNCTION public.complete_media_upload(p_capsule_id uuid, p_owner_id text, p_upload_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    item public.media_uploads%ROWTYPE;
    job_id uuid;
BEGIN
    IF public.lock_contribution_capsule(p_capsule_id,p_owner_id) NOT IN ('DRAFT','COLLECTING') THEN
        RAISE EXCEPTION 'Closed' USING ERRCODE = 'EW409';
    END IF;
    SELECT u.* INTO item FROM public.media_uploads u JOIN public.upload_receipts r ON r.upload_id = u.id
    WHERE u.id = p_upload_id AND u.capsule_id = p_capsule_id AND u.owner_id = p_owner_id FOR UPDATE OF u;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = 'EW404'; END IF;
    IF item.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Expired' USING ERRCODE = 'EW409'; END IF;
    SELECT id INTO job_id FROM public.processing_jobs WHERE upload_id = item.id;
    IF FOUND THEN RETURN job_id; END IF;
    IF item.status <> 'PENDING' THEN RAISE EXCEPTION 'Not pending' USING ERRCODE = 'EW409'; END IF;
    INSERT INTO public.processing_jobs (upload_id) VALUES (item.id) RETURNING id INTO job_id;
    RETURN job_id;
END;
$$;

-- A validated artifact is live while it can still be attached or has an
-- active binding. Withdrawal is irreversible and the first binding survives.
CREATE FUNCTION public.media_cleanup_allowed(p_upload_id uuid, p_target text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT FROM public.media_uploads u WHERE u.id = p_upload_id AND u.status <> 'PENDING'
        AND (p_target = 'INCOMING' OR (
            (p_target = 'ORIGINAL' OR (p_target = 'SANITIZED' AND u.kind = 'PHOTO'))
            AND (u.status = 'REJECTED' OR u.expires_at <= clock_timestamp() OR EXISTS (
                SELECT FROM public.contribution_versions v JOIN public.contributions c ON c.id = v.contribution_id
                WHERE v.upload_id = u.id AND v.version = 1 AND c.status = 'WITHDRAWN'))
            AND NOT EXISTS (
                SELECT FROM public.contribution_versions v JOIN public.contributions c ON c.id = v.contribution_id
                WHERE v.upload_id = u.id AND c.status = 'ACTIVE')
        ))
    );
$$;

-- Reconcile by upload, even if a worker wrote an object but never confirmed it.
-- Never claim incoming cleanup while a previously issued PUT can still arrive.
CREATE FUNCTION public.schedule_media_cleanup(p_upload_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    item public.media_uploads%ROWTYPE;
BEGIN
    SELECT * INTO item FROM public.media_uploads WHERE id = p_upload_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = 'EW404'; END IF;
    IF item.status = 'PENDING' THEN
        IF item.expires_at > clock_timestamp() OR EXISTS (
            SELECT FROM public.processing_jobs WHERE upload_id = item.id) THEN
            RAISE EXCEPTION 'Still pending' USING ERRCODE = 'EW409';
        END IF;
        UPDATE public.media_uploads SET status = 'REJECTED' WHERE id = item.id;
    END IF;
    INSERT INTO public.cleanup_tasks (upload_id,target,next_attempt_at)
    SELECT item.id,t,CASE WHEN t = 'INCOMING' THEN greatest(item.expires_at,clock_timestamp())
                          ELSE clock_timestamp() END
    FROM unnest(ARRAY['INCOMING','ORIGINAL','SANITIZED']) AS targets(t)
    WHERE public.media_cleanup_allowed(item.id,t)
    ON CONFLICT (upload_id,target) DO NOTHING;
END;
$$;

CREATE FUNCTION public.queue_withdrawn_media() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    media uuid;
BEGIN
    SELECT upload_id INTO media FROM public.contribution_versions
    WHERE contribution_id = NEW.id AND version = 1;
    IF media IS NOT NULL THEN PERFORM public.schedule_media_cleanup(media); END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER queue_withdrawn_media AFTER UPDATE OF status ON public.contributions
    FOR EACH ROW WHEN (NEW.status = 'WITHDRAWN') EXECUTE FUNCTION public.queue_withdrawn_media();

-- Shared queue guard. Only an expired lease can be replaced. The RPCs also
-- compare the supplied token under lock. Completed processing is immutable.
CREATE FUNCTION public.guard_media_queue() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    NEW.updated_at := clock_timestamp();
    IF OLD.state IN ('READY','DONE','FAILED') THEN
        IF TG_TABLE_NAME = 'cleanup_tasks' AND NEW.state = 'PENDING' THEN RETURN NEW; END IF;
    ELSIF NEW.state = 'RUNNING' THEN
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
CREATE TRIGGER guard_processing_queue BEFORE UPDATE ON public.processing_jobs
    FOR EACH ROW EXECUTE FUNCTION public.guard_media_queue();
CREATE TRIGGER guard_cleanup_queue BEFORE UPDATE ON public.cleanup_tasks
    FOR EACH ROW EXECUTE FUNCTION public.guard_media_queue();

-- A completed task can be reopened only after explicit observation of a late
-- object or a dead letter. Pass the observed completion time for compare-and-set.
CREATE FUNCTION public.reconcile_media_cleanup(p_task_id uuid, p_completed_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    UPDATE public.cleanup_tasks SET state = 'PENDING', attempts = 0, next_attempt_at = clock_timestamp(),
        updated_at = clock_timestamp(), completed_at = NULL, failure_code = NULL
    WHERE id = p_task_id AND state IN ('DONE','FAILED') AND completed_at = p_completed_at
        AND public.media_cleanup_allowed(upload_id,target);
    RETURN FOUND;
END;
$$;

CREATE FUNCTION public.claim_media_cleanup(p_lease_seconds integer, p_task_id uuid DEFAULT NULL)
RETURNS TABLE (task_id uuid, token uuid, storage_key text, deadline timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    task public.cleanup_tasks%ROWTYPE;
BEGIN
    IF p_lease_seconds IS NULL OR p_lease_seconds <= 0 THEN
        RAISE EXCEPTION 'Invalid lease' USING ERRCODE = '22023';
    END IF;
    SELECT t.* INTO task FROM public.cleanup_tasks t
    WHERE (p_task_id IS NULL OR t.id = p_task_id) AND
        ((t.state IN ('PENDING','RETRY') AND t.next_attempt_at <= clock_timestamp())
         OR (t.state = 'RUNNING' AND t.lease_until <= clock_timestamp()))
    ORDER BY coalesce(t.lease_until,t.next_attempt_at),t.id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN; END IF;
    IF NOT public.media_cleanup_allowed(task.upload_id,task.target) OR
       (task.target = 'INCOMING' AND EXISTS (SELECT FROM public.media_uploads u
        WHERE u.id = task.upload_id AND u.expires_at > clock_timestamp())) THEN
        RAISE EXCEPTION 'Object protected' USING ERRCODE = 'EW409';
    END IF;
    IF task.attempts >= 3 THEN
        UPDATE public.cleanup_tasks SET state = 'FAILED', failure_code = 'LEASE_EXPIRED',
            lease_until = NULL, claim_token = NULL, updated_at = clock_timestamp(), completed_at = clock_timestamp()
        WHERE id = task.id;
        RETURN;
    END IF;
    UPDATE public.cleanup_tasks SET state = 'RUNNING', attempts = attempts + 1,
        claim_token = gen_random_uuid(), lease_until = clock_timestamp() + make_interval(secs => p_lease_seconds),
        updated_at = clock_timestamp(), failure_code = NULL
    WHERE id = task.id RETURNING * INTO task;
    RETURN QUERY SELECT task.id,task.claim_token,public.media_storage_key(task.upload_id,task.target),task.lease_until;
END;
$$;

CREATE FUNCTION public.finish_media_cleanup(p_task_id uuid, p_token uuid, p_success boolean)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    result text;
BEGIN
    UPDATE public.cleanup_tasks SET state = CASE WHEN p_success THEN 'DONE'
            WHEN attempts < 3 THEN 'RETRY' ELSE 'FAILED' END,
        failure_code = CASE WHEN NOT p_success THEN 'DELETE_FAILED' END,
        next_attempt_at = clock_timestamp() + make_interval(secs => attempts),
        completed_at = CASE WHEN p_success OR attempts = 3 THEN clock_timestamp() END,
        updated_at = clock_timestamp(), claim_token = NULL, lease_until = NULL
    WHERE id = p_task_id AND state = 'RUNNING' AND claim_token = p_token AND p_success IS NOT NULL
        AND public.media_cleanup_allowed(upload_id,target) AND lease_until > clock_timestamp()
    RETURNING state INTO result;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lost cleanup lease' USING ERRCODE = 'EW409'; END IF;
    RETURN result;
END;
$$;

-- Validate provenance even on direct service inserts. The worker supplies
-- verified facts, never the bucket, object key, ownership or declaration.
CREATE FUNCTION public.check_media_artifact() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM public.media_uploads u JOIN public.processing_jobs j ON j.upload_id = u.id
        WHERE u.id = NEW.upload_id AND u.status = 'PENDING' AND j.state = 'RUNNING'
          AND j.lease_until > clock_timestamp() AND u.expires_at > clock_timestamp()
          AND ((NEW.variant = 'ORIGINAL' AND u.declared_mime = NEW.mime AND u.declared_bytes = NEW.actual_bytes)
            OR (NEW.variant = 'SANITIZED' AND u.kind = 'PHOTO' AND NEW.mime <> 'audio/wav'))
    ) THEN RAISE EXCEPTION 'Invalid artifact' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER check_media_artifact BEFORE INSERT ON public.media_artifacts
    FOR EACH ROW EXECUTE FUNCTION public.check_media_artifact();

CREATE FUNCTION public.check_media_transcription() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    duration numeric;
    word jsonb;
    previous_end numeric := 0;
    start_sec numeric;
    end_sec numeric;
    tokens text[] := '{}';
BEGIN
    SELECT duration_seconds INTO duration FROM public.media_artifacts
    WHERE upload_id = NEW.upload_id AND variant = 'ORIGINAL' AND mime = 'audio/wav';
    IF duration IS NULL THEN RAISE EXCEPTION 'Audio required' USING ERRCODE = '23514'; END IF;
    IF NEW.words IS NULL THEN RETURN NEW; END IF;
    IF jsonb_typeof(NEW.words) <> 'array' OR NEW.words = '[]'::jsonb THEN
        RAISE EXCEPTION 'Invalid words' USING ERRCODE = '23514';
    END IF;
    FOR word IN SELECT value FROM jsonb_array_elements(NEW.words) LOOP
        IF jsonb_typeof(word) <> 'object' OR jsonb_typeof(word->'text') IS DISTINCT FROM 'string'
           OR jsonb_typeof(word->'startSec') IS DISTINCT FROM 'number'
           OR jsonb_typeof(word->'endSec') IS DISTINCT FROM 'number'
           OR word - ARRAY['text','startSec','endSec'] <> '{}'::jsonb
           OR word->>'text' !~ '^[^[:space:]]+$' THEN
            RAISE EXCEPTION 'Invalid word' USING ERRCODE = '23514';
        END IF;
        start_sec := (word->>'startSec')::numeric;
        end_sec := (word->>'endSec')::numeric;
        IF start_sec < previous_end OR end_sec <= start_sec OR end_sec > duration THEN
            RAISE EXCEPTION 'Invalid word interval' USING ERRCODE = '23514';
        END IF;
        previous_end := end_sec;
        tokens := array_append(tokens,word->>'text');
    END LOOP;
    IF array_to_string(tokens,' ') IS DISTINCT FROM NEW.transcript THEN
        RAISE EXCEPTION 'Transcript mismatch' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER check_media_transcription BEFORE INSERT ON public.media_transcriptions
    FOR EACH ROW EXECUTE FUNCTION public.check_media_transcription();

-- Serialize final authorization with membership revocation and capsule closure.
-- Worker order is job, capsule, membership, upload. Complete never updates an
-- existing job while holding the upload lock.
CREATE FUNCTION public.media_job_blocker(p_upload_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    item public.media_uploads%ROWTYPE;
BEGIN
    SELECT * INTO STRICT item FROM public.media_uploads WHERE id = p_upload_id;
    PERFORM 1 FROM public.capsules WHERE id = item.capsule_id AND status IN ('DRAFT','COLLECTING') FOR SHARE;
    IF NOT FOUND THEN RETURN 'UNAUTHORIZED'; END IF;
    PERFORM 1 FROM public.memberships WHERE capsule_id = item.capsule_id AND user_id = item.owner_id
        AND revoked_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN 'UNAUTHORIZED'; END IF;
    IF item.expires_at <= clock_timestamp() THEN RETURN 'EXPIRED'; END IF;
    RETURN NULL;
END;
$$;

-- Managed reservations can finish only with their job. Preserve legacy
-- uploads without receipts and allow rejection of expired/abandoned drafts.
CREATE FUNCTION public.guard_managed_upload() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    job_state text;
BEGIN
    IF EXISTS (SELECT FROM public.upload_receipts WHERE upload_id = NEW.id) THEN
        SELECT state INTO job_state FROM public.processing_jobs WHERE upload_id = NEW.id;
        IF (NEW.status = 'VALIDATED' AND job_state IS DISTINCT FROM 'READY')
            OR (NEW.status = 'REJECTED' AND job_state IS NOT NULL AND job_state <> 'FAILED') THEN
            RAISE EXCEPTION 'Job result required' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER guard_managed_upload BEFORE UPDATE ON public.media_uploads
    FOR EACH ROW EXECUTE FUNCTION public.guard_managed_upload();

-- Terminal changes and their cleanup outbox are one commit. Technical retries
-- never touch migration 002's one-way upload transition.
CREATE FUNCTION public.publish_media_job() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF NEW.state = 'READY' THEN
        IF public.media_job_blocker(NEW.upload_id) IS NOT NULL THEN
            RAISE EXCEPTION 'Media unavailable' USING ERRCODE = 'EW409';
        END IF;
        UPDATE public.media_uploads u SET status = 'VALIDATED', validated_mime = a.mime,
            validated_bytes = a.actual_bytes, duration_seconds = a.duration_seconds
        FROM public.media_artifacts a WHERE u.id = NEW.upload_id AND a.upload_id = u.id
            AND a.variant = 'ORIGINAL' AND u.status = 'PENDING'
            AND ((u.kind = 'PHOTO' AND EXISTS (SELECT FROM public.media_artifacts
                    WHERE upload_id = u.id AND variant = 'SANITIZED'))
                OR (u.kind = 'AUDIO' AND EXISTS (SELECT FROM public.media_transcriptions WHERE upload_id = u.id)));
        IF NOT FOUND THEN RAISE EXCEPTION 'Incomplete receipt' USING ERRCODE = '23514'; END IF;
    ELSE
        UPDATE public.media_uploads SET status = 'REJECTED' WHERE id = NEW.upload_id AND status = 'PENDING';
        IF NOT FOUND THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE = 'EW409'; END IF;
    END IF;
    PERFORM public.schedule_media_cleanup(NEW.upload_id);
    IF NEW.state = 'READY' AND OLD.lease_until <= clock_timestamp() THEN
        RAISE EXCEPTION 'Lost lease' USING ERRCODE = 'EW409';
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER publish_media_job AFTER UPDATE OF state ON public.processing_jobs
    FOR EACH ROW WHEN (NEW.state IN ('READY','FAILED')) EXECUTE FUNCTION public.publish_media_job();

-- Expired claims participate in the same queue as new work. A final lost
-- lease is consumed as a terminal failure rather than a fourth attempt.
CREATE FUNCTION public.claim_media_job(p_lease_seconds integer, p_job_id uuid DEFAULT NULL)
RETURNS TABLE (job_id uuid, token uuid, deadline timestamptz, upload_id uuid, object_id uuid,
               kind text, mime text, declared_bytes integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    job public.processing_jobs%ROWTYPE;
    blocked text;
BEGIN
    IF p_lease_seconds IS NULL OR p_lease_seconds <= 0 THEN
        RAISE EXCEPTION 'Invalid lease' USING ERRCODE = '22023';
    END IF;
    SELECT j.* INTO job FROM public.processing_jobs j
    WHERE (p_job_id IS NULL OR j.id = p_job_id) AND
        ((j.state IN ('PENDING','RETRY') AND j.next_attempt_at <= clock_timestamp())
         OR (j.state = 'RUNNING' AND j.lease_until <= clock_timestamp()))
    ORDER BY coalesce(j.lease_until,j.next_attempt_at),j.id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN; END IF;
    blocked := public.media_job_blocker(job.upload_id);
    IF blocked IS NOT NULL OR job.attempts >= 3 THEN
        UPDATE public.processing_jobs SET state = 'FAILED', failure_code = coalesce(blocked,'LEASE_EXPIRED'),
            claim_token = NULL, lease_until = NULL, updated_at = clock_timestamp(), completed_at = clock_timestamp()
        WHERE id = job.id;
        RETURN;
    END IF;
    UPDATE public.processing_jobs SET state = 'RUNNING', attempts = attempts + 1,
        claim_token = gen_random_uuid(), lease_until = clock_timestamp() + make_interval(secs => p_lease_seconds),
        updated_at = clock_timestamp(), failure_code = NULL
    WHERE id = job.id RETURNING * INTO job;
    RETURN QUERY SELECT job.id,job.claim_token,job.lease_until,u.id,u.object_id,u.kind,u.declared_mime,u.declared_bytes
        FROM public.media_uploads u WHERE u.id = job.upload_id;
END;
$$;

CREATE FUNCTION public.fail_media_job(p_job_id uuid, p_token uuid, p_code text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    job public.processing_jobs%ROWTYPE;
    blocked text;
    terminal boolean;
BEGIN
    IF p_code IS NULL OR p_code NOT IN ('STORAGE_ERROR','TIMEOUT','INVALID_MEDIA') THEN
        RAISE EXCEPTION 'Invalid failure code' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO job FROM public.processing_jobs WHERE id = p_job_id AND state = 'RUNNING'
        AND claim_token = p_token AND lease_until > clock_timestamp() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lost lease' USING ERRCODE = 'EW409'; END IF;
    blocked := public.media_job_blocker(job.upload_id);
    terminal := blocked IS NOT NULL OR p_code = 'INVALID_MEDIA' OR job.attempts >= 3;
    UPDATE public.processing_jobs SET state = CASE WHEN terminal THEN 'FAILED' ELSE 'RETRY' END,
        failure_code = coalesce(blocked,p_code), claim_token = NULL, lease_until = NULL,
        next_attempt_at = clock_timestamp() + make_interval(secs => attempts),
        updated_at = clock_timestamp(), completed_at = CASE WHEN terminal THEN clock_timestamp() END
    WHERE id = job.id AND lease_until > clock_timestamp();
    IF NOT FOUND THEN RAISE EXCEPTION 'Lost lease' USING ERRCODE = 'EW409'; END IF;
    RETURN CASE WHEN terminal THEN 'FAILED' ELSE 'RETRY' END;
END;
$$;

-- Before first attachment there is no contribution to withdraw. The verified
-- author may still abandon their own pending upload, even after revocation.
CREATE FUNCTION public.cancel_media_upload(p_capsule_id uuid, p_owner_id text, p_upload_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    job public.processing_jobs%ROWTYPE;
BEGIN
    SELECT j.* INTO job FROM public.processing_jobs j WHERE j.upload_id = p_upload_id FOR UPDATE;
    PERFORM 1 FROM public.media_uploads WHERE id = p_upload_id AND capsule_id = p_capsule_id
        AND owner_id = p_owner_id AND status = 'PENDING' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = 'EW404'; END IF;
    IF job.id IS NULL THEN
        IF EXISTS (SELECT FROM public.processing_jobs WHERE upload_id = p_upload_id) THEN
            RAISE EXCEPTION 'Concurrent completion' USING ERRCODE = 'EW409';
        END IF;
        UPDATE public.media_uploads SET status = 'REJECTED' WHERE id = p_upload_id;
        PERFORM public.schedule_media_cleanup(p_upload_id);
    ELSE
        UPDATE public.processing_jobs SET state = 'FAILED', failure_code = 'CANCELLED',
            completed_at = clock_timestamp(), updated_at = clock_timestamp(), claim_token = NULL, lease_until = NULL
        WHERE id = job.id;
    END IF;
END;
$$;

CREATE FUNCTION public.confirm_media_job(
    p_job_id uuid, p_token uuid, p_mime text, p_bytes integer, p_sha256 text,
    p_duration numeric DEFAULT NULL, p_sanitized_mime text DEFAULT NULL,
    p_sanitized_bytes integer DEFAULT NULL, p_sanitized_sha256 text DEFAULT NULL,
    p_transcription_status text DEFAULT NULL, p_language text DEFAULT NULL,
    p_transcript text DEFAULT NULL, p_words jsonb DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    job public.processing_jobs%ROWTYPE;
    blocked text;
BEGIN
    SELECT * INTO job FROM public.processing_jobs WHERE id = p_job_id AND state = 'RUNNING'
        AND claim_token = p_token AND lease_until > clock_timestamp() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lost lease' USING ERRCODE = 'EW409'; END IF;
    blocked := public.media_job_blocker(job.upload_id);
    IF blocked IS NOT NULL THEN
        UPDATE public.processing_jobs SET state = 'FAILED', failure_code = blocked,
            completed_at = clock_timestamp(), updated_at = clock_timestamp(), claim_token = NULL, lease_until = NULL
        WHERE id = job.id AND lease_until > clock_timestamp();
        IF NOT FOUND THEN RAISE EXCEPTION 'Lost lease' USING ERRCODE = 'EW409'; END IF;
        RETURN 'FAILED';
    END IF;
    INSERT INTO public.media_artifacts (upload_id,variant,mime,actual_bytes,sha256_hex,duration_seconds)
        VALUES (job.upload_id,'ORIGINAL',p_mime,p_bytes,p_sha256,p_duration);
    IF p_mime = 'audio/wav' THEN
        IF num_nonnulls(p_sanitized_mime,p_sanitized_bytes,p_sanitized_sha256) > 0 THEN
            RAISE EXCEPTION 'Unexpected derivative' USING ERRCODE = '23514';
        END IF;
        INSERT INTO public.media_transcriptions (upload_id,status,language,transcript,words)
            VALUES (job.upload_id,p_transcription_status,p_language,p_transcript,p_words);
    ELSE
        IF num_nonnulls(p_transcription_status,p_language,p_transcript,p_words) > 0 THEN
            RAISE EXCEPTION 'Unexpected transcription' USING ERRCODE = '23514';
        END IF;
        INSERT INTO public.media_artifacts (upload_id,variant,mime,actual_bytes,sha256_hex)
            VALUES (job.upload_id,'SANITIZED',p_sanitized_mime,p_sanitized_bytes,p_sanitized_sha256);
    END IF;
    UPDATE public.processing_jobs SET state = 'READY', updated_at = clock_timestamp(),
        completed_at = clock_timestamp(), claim_token = NULL, lease_until = NULL
    WHERE id = job.id AND claim_token = p_token AND lease_until > clock_timestamp();
    IF NOT FOUND THEN RAISE EXCEPTION 'Lost lease' USING ERRCODE = 'EW409'; END IF;
    RETURN 'READY';
END;
$$;

-- Only the verified author may receive v1's optional transcript. Suppress
-- it on withdrawal, expiry, cancellation, revocation or closure.
CREATE FUNCTION public.author_media_job(p_capsule_id uuid, p_owner_id text, p_job_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT CASE
        WHEN j.state = 'FAILED' OR u.expires_at <= statement_timestamp() THEN '{"state":"FAILED"}'::jsonb
        WHEN j.state = 'READY' THEN jsonb_strip_nulls(jsonb_build_object('state','READY','transcript',t.transcript))
        ELSE '{"state":"PENDING"}'::jsonb END
    FROM public.processing_jobs j JOIN public.media_uploads u ON u.id = j.upload_id
    JOIN public.memberships m ON m.capsule_id = u.capsule_id AND m.user_id = u.owner_id
    JOIN public.capsules c ON c.id = u.capsule_id
    LEFT JOIN public.media_transcriptions t ON t.upload_id = u.id
    WHERE j.id = p_job_id AND u.capsule_id = p_capsule_id AND u.owner_id = p_owner_id
        AND m.revoked_at IS NULL AND c.status IN ('DRAFT','COLLECTING')
        AND NOT EXISTS (SELECT FROM public.contribution_versions v JOIN public.contributions x
            ON x.id = v.contribution_id WHERE v.upload_id = u.id AND x.status = 'WITHDRAWN');
$$;

-- Invoker functions need the same underlying column privileges as the server.
-- Trigger functions have no direct callers. Browser roles have no access.
GRANT SELECT, INSERT ON public.upload_receipts, public.media_artifacts, public.media_transcriptions TO service_role;
GRANT SELECT, INSERT (upload_id) ON public.processing_jobs TO service_role;
GRANT SELECT, INSERT (upload_id,target,next_attempt_at) ON public.cleanup_tasks TO service_role;
GRANT UPDATE (state,attempts,next_attempt_at,claim_token,lease_until,failure_code,updated_at,completed_at)
    ON public.processing_jobs, public.cleanup_tasks TO service_role;
REVOKE ALL ON FUNCTION
    public.guard_media_queue(),
    public.media_storage_key(uuid,text),
    public.bind_first_upload(),
    public.reserve_media_upload(uuid,text,text,text,text,integer,timestamptz),
    public.complete_media_upload(uuid,text,uuid),
    public.media_cleanup_allowed(uuid,text),
    public.schedule_media_cleanup(uuid),
    public.queue_withdrawn_media(),
    public.reconcile_media_cleanup(uuid,timestamptz),
    public.claim_media_cleanup(integer,uuid),
    public.finish_media_cleanup(uuid,uuid,boolean),
    public.check_media_artifact(),
    public.check_media_transcription(),
    public.media_job_blocker(uuid),
    public.guard_managed_upload(),
    public.publish_media_job(),
    public.claim_media_job(integer,uuid),
    public.fail_media_job(uuid,uuid,text),
    public.cancel_media_upload(uuid,text,uuid),
    public.confirm_media_job(uuid,uuid,text,integer,text,numeric,text,integer,text,text,text,text,jsonb),
    public.author_media_job(uuid,text,uuid)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
    public.media_storage_key(uuid,text),
    public.reserve_media_upload(uuid,text,text,text,text,integer,timestamptz),
    public.complete_media_upload(uuid,text,uuid),
    public.media_cleanup_allowed(uuid,text),
    public.schedule_media_cleanup(uuid),
    public.reconcile_media_cleanup(uuid,timestamptz),
    public.claim_media_cleanup(integer,uuid),
    public.finish_media_cleanup(uuid,uuid,boolean),
    public.media_job_blocker(uuid),
    public.claim_media_job(integer,uuid),
    public.fail_media_job(uuid,uuid,text),
    public.cancel_media_upload(uuid,text,uuid),
    public.confirm_media_job(uuid,uuid,text,integer,text,numeric,text,integer,text,text,text,text,jsonb),
    public.author_media_job(uuid,text,uuid)
    TO service_role;
