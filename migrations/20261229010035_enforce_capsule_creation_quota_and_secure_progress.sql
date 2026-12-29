-- Existing creators over quota must be reviewed, never silently pruned.
ALTER TABLE public.capsules
    ADD COLUMN creation_slot smallint,
    ADD COLUMN creation_key_hash bytea,
    ADD COLUMN creation_body_hash bytea;

WITH numbered AS (
    SELECT id, row_number() OVER (PARTITION BY organizer_id ORDER BY created_at, id) AS slot
    FROM public.capsules
)
UPDATE public.capsules c SET creation_slot = n.slot FROM numbered n WHERE c.id = n.id;

ALTER TABLE public.capsules
    ALTER COLUMN creation_slot SET NOT NULL,
    ADD CONSTRAINT capsule_slot_range CHECK (creation_slot BETWEEN 1 AND 3),
    ADD CONSTRAINT capsule_creator_slot UNIQUE (organizer_id, creation_slot),
    ADD CONSTRAINT capsule_creation_key UNIQUE (organizer_id, creation_key_hash),
    ADD CONSTRAINT capsule_creation_pair CHECK (
        (creation_key_hash IS NULL) = (creation_body_hash IS NULL)
    );

-- Keep the original readable columns. Only the server can read request digests.
REVOKE SELECT ON public.capsules FROM authenticated;
GRANT SELECT (id, organizer_id, title, prompt, status, version, snapshot_version,
    created_at, updated_at, opened_at, archived_at) ON public.capsules TO authenticated;
GRANT UPDATE (creation_key_hash, creation_body_hash) ON public.capsules TO service_role;

CREATE FUNCTION public.assign_capsule_slot() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.organizer_id, 0));
    SELECT s INTO NEW.creation_slot FROM generate_series(1, 3) s
    WHERE NOT EXISTS (
        SELECT FROM public.capsules c
        WHERE c.organizer_id = NEW.organizer_id AND c.creation_slot = s
    ) ORDER BY s LIMIT 1;
    IF NEW.creation_slot IS NULL THEN
        RAISE EXCEPTION 'Capsule creation limit reached' USING ERRCODE = 'EW001';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER assign_capsule_slot BEFORE INSERT ON public.capsules
    FOR EACH ROW EXECUTE FUNCTION public.assign_capsule_slot();

CREATE FUNCTION public.create_capsule_once(
    p_organizer_id text, p_display_name text, p_title text, p_prompt text, p_key text
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    key_hash bytea := sha256(convert_to(p_key, 'UTF8'));
    body_hash bytea := sha256(convert_to(jsonb_build_array(p_title, p_prompt)::text, 'UTF8'));
    previous record;
    new_id uuid;
BEGIN
    IF p_key IS NULL OR btrim(p_key) = '' THEN
        RAISE EXCEPTION 'Missing creation key' USING ERRCODE = '22023';
    END IF;
    -- Serialize before the replay check, even when all three slots are taken.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organizer_id, 0));
    SELECT id, creation_body_hash INTO previous FROM public.capsules
    WHERE organizer_id = p_organizer_id AND creation_key_hash = key_hash;
    IF FOUND THEN
        IF previous.creation_body_hash IS DISTINCT FROM body_hash THEN
            RAISE EXCEPTION 'Creation key reused' USING ERRCODE = 'EW002';
        END IF;
        RETURN previous.id;
    END IF;
    new_id := public.create_capsule_with_organizer(p_organizer_id, p_display_name, p_title, p_prompt);
    UPDATE public.capsules SET creation_key_hash = key_hash, creation_body_hash = body_hash
    WHERE id = new_id;
    RETURN new_id;
END;
$$;

-- One RLS-filtered aggregate avoids the Data API row cap without changing v1.
CREATE FUNCTION public.list_my_capsules() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'title', c.title, 'status', c.status, 'version', c.version
    ) ORDER BY c.created_at DESC, c.id DESC), '[]'::jsonb)
    FROM public.capsules c;
$$;

CREATE FUNCTION public.capsule_progress(p_capsule_id uuid, p_user_id text)
RETURNS TABLE (
    id uuid, title text, prompt text, status text, version integer,
    caller_role text, submitted_count integer, member_count integer
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT c.id, c.title, c.prompt, c.status, c.version, caller.role,
        (count(*) FILTER (WHERE m.has_submitted))::integer, count(*)::integer
    FROM public.capsules c
    JOIN public.memberships caller ON caller.capsule_id = c.id
        AND caller.user_id = p_user_id AND caller.revoked_at IS NULL
    JOIN public.memberships m ON m.capsule_id = c.id AND m.revoked_at IS NULL
    WHERE c.id = p_capsule_id
    GROUP BY c.id, caller.role;
$$;

REVOKE ALL ON FUNCTION public.assign_capsule_slot(),
    public.create_capsule_once(text, text, text, text, text),
    public.list_my_capsules(), public.capsule_progress(uuid, text)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_my_capsules() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_capsule_once(text, text, text, text, text),
    public.capsule_progress(uuid, text) TO service_role;
