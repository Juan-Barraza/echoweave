-- A receipt survives edits and withdrawals. History and receipts are only
-- purged by administrative teardown of the parent, never by the HTTP API.
CREATE TABLE public.contribution_receipts (
    request_hash bytea PRIMARY KEY CHECK (octet_length(request_hash) = 32),
    body_hash bytea NOT NULL CHECK (octet_length(body_hash) = 32),
    contribution_id uuid NOT NULL UNIQUE REFERENCES public.contributions(id) ON DELETE CASCADE
);
ALTER TABLE public.contribution_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contribution_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.contribution_receipts TO service_role;

-- Resolve membership before reporting state, capacity or replay conflicts.
CREATE FUNCTION public.lock_contribution_capsule(p_capsule_id uuid, p_owner_id text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    state text;
BEGIN
    SELECT c.status INTO state FROM public.capsules c
    JOIN public.memberships m ON m.capsule_id = c.id
    WHERE c.id = p_capsule_id AND m.user_id = p_owner_id AND m.revoked_at IS NULL
    FOR UPDATE OF c, m;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not found' USING ERRCODE = 'EW404';
    END IF;
    RETURN state;
END;
$$;

CREATE FUNCTION public.create_contribution_once(
    p_capsule_id uuid, p_owner_id text, p_key text, p_kind text, p_text text,
    p_share_on_open boolean, p_upload_id uuid DEFAULT NULL
) RETURNS TABLE (id uuid, version integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    state text;
    attempt bytea := sha256(convert_to(jsonb_build_array(p_capsule_id, p_owner_id, p_key)::text, 'UTF8'));
    payload bytea := sha256(convert_to(jsonb_build_array(p_kind, p_text, p_share_on_open, p_upload_id)::text, 'UTF8'));
    prior public.contribution_receipts%ROWTYPE;
    item_id uuid;
BEGIN
    IF p_key IS NULL OR btrim(p_key) = '' THEN
        RAISE EXCEPTION 'Missing key' USING ERRCODE = '22023';
    END IF;
    state := public.lock_contribution_capsule(p_capsule_id, p_owner_id);
    SELECT r.* INTO prior FROM public.contribution_receipts r
    JOIN public.contributions c ON c.id = r.contribution_id
    WHERE r.request_hash = attempt AND c.owner_id = p_owner_id AND c.capsule_id = p_capsule_id;
    IF FOUND THEN
        IF prior.body_hash IS DISTINCT FROM payload THEN
            RAISE EXCEPTION 'Key reused' USING ERRCODE = 'EW409';
        END IF;
        RETURN QUERY SELECT prior.contribution_id, 1;
        RETURN;
    END IF;
    IF state NOT IN ('DRAFT', 'COLLECTING') THEN
        RAISE EXCEPTION 'Closed' USING ERRCODE = 'EW409';
    END IF;

    -- Only translate the two known trigger failures from 002. Any other
    -- integrity violation must fail closed, without disclosing SQL details.
    BEGIN
        SELECT result.id INTO STRICT item_id FROM public.create_contribution(
            p_capsule_id, p_owner_id, p_kind, p_text, p_share_on_open, p_upload_id
        ) AS result;
    EXCEPTION WHEN check_violation THEN
        IF SQLERRM = 'Contribution limit' THEN
            RAISE EXCEPTION 'Quota' USING ERRCODE = 'EW429';
        ELSIF SQLERRM = 'Upload unavailable' THEN
            RAISE EXCEPTION 'Invalid media' USING ERRCODE = 'EW422';
        END IF;
        RAISE;
    END;
    INSERT INTO public.contribution_receipts (request_hash, body_hash, contribution_id)
    VALUES (attempt, payload, item_id);
    RETURN QUERY SELECT item_id, 1;
END;
$$;

CREATE FUNCTION public.edit_own_contribution(
    p_capsule_id uuid, p_owner_id text, p_id uuid, p_expected_version integer,
    p_text text, p_share_on_open boolean
) RETURNS TABLE (id uuid, version integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    current_number integer;
    state text;
BEGIN
    -- Match the lock order of 002's UPDATE and withdrawal trigger.
    SELECT c.current_version INTO current_number FROM public.contributions c
    WHERE c.id = p_id AND c.capsule_id = p_capsule_id
        AND c.owner_id = p_owner_id AND c.status = 'ACTIVE' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not found' USING ERRCODE = 'EW404';
    END IF;
    state := public.lock_contribution_capsule(p_capsule_id, p_owner_id);
    IF state NOT IN ('DRAFT', 'COLLECTING') OR current_number IS DISTINCT FROM p_expected_version THEN
        RAISE EXCEPTION 'Conflict' USING ERRCODE = 'EW409';
    END IF;
    RETURN QUERY SELECT * FROM public.edit_contribution(
        p_capsule_id, p_owner_id, p_id, p_expected_version, p_text, p_share_on_open
    );
END;
$$;

-- No membership row means 404. An empty authorized collection is one row
-- containing []. All three relations are filtered by the caller's RLS.
CREATE FUNCTION public.list_my_contributions(p_capsule_id uuid)
RETURNS TABLE (items jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT coalesce((
        SELECT jsonb_agg(jsonb_build_object(
            'id', c.id, 'kind', c.kind, 'version', v.version,
            'text', v.text, 'shareOnOpen', v.share_on_open
        ) ORDER BY c.id)
        FROM public.contributions c
        JOIN public.contribution_versions v ON v.contribution_id = c.id AND v.version = c.current_version
        WHERE c.capsule_id = m.capsule_id AND c.owner_id = m.user_id
    ), '[]'::jsonb)
    FROM public.memberships m
    WHERE m.capsule_id = p_capsule_id AND m.user_id = (SELECT auth.uid()) AND m.revoked_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.lock_contribution_capsule(uuid,text),
    public.create_contribution_once(uuid,text,text,text,text,boolean,uuid),
    public.edit_own_contribution(uuid,text,uuid,integer,text,boolean),
    public.list_my_contributions(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lock_contribution_capsule(uuid,text),
    public.create_contribution_once(uuid,text,text,text,text,boolean,uuid),
    public.edit_own_contribution(uuid,text,uuid,integer,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.list_my_contributions(uuid) TO authenticated;
