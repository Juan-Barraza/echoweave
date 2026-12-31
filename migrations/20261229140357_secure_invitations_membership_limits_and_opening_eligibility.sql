-- The partial unique index is the last line of defense, even with a stale snapshot.
ALTER TABLE public.memberships ADD COLUMN member_slot smallint;
WITH ranked AS (
    SELECT capsule_id, user_id, row_number() OVER (
        PARTITION BY capsule_id ORDER BY role = 'ORGANIZER' DESC, joined_at, user_id
    ) AS slot FROM public.memberships WHERE revoked_at IS NULL
)
UPDATE public.memberships m SET member_slot = r.slot FROM ranked r
WHERE m.capsule_id = r.capsule_id AND m.user_id = r.user_id;

ALTER TABLE public.memberships ADD CONSTRAINT active_member_slot CHECK (
    revoked_at IS NOT NULL OR (member_slot IS NOT NULL AND member_slot BETWEEN 1 AND 6)
);
CREATE UNIQUE INDEX membership_active_slot ON public.memberships(capsule_id, member_slot)
    WHERE revoked_at IS NULL;
REVOKE SELECT ON public.memberships FROM authenticated;
GRANT SELECT (capsule_id, user_id, role, display_name, has_submitted, joined_at, revoked_at)
    ON public.memberships TO authenticated;

CREATE FUNCTION public.assign_member_slot() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    state text;
BEGIN
    SELECT status INTO STRICT state FROM public.capsules WHERE id = NEW.capsule_id FOR UPDATE;
    IF state NOT IN ('DRAFT', 'COLLECTING') THEN
        RAISE EXCEPTION 'Membership closed' USING ERRCODE = 'EW409';
    END IF;
    SELECT s INTO NEW.member_slot FROM generate_series(1,6) s
    WHERE NOT EXISTS (SELECT FROM public.memberships m
        WHERE m.capsule_id = NEW.capsule_id AND m.revoked_at IS NULL AND m.member_slot = s)
    ORDER BY s LIMIT 1;
    IF NEW.member_slot IS NULL THEN
        RAISE EXCEPTION 'Group full' USING ERRCODE = 'EW429';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER assign_member_slot BEFORE INSERT ON public.memberships
    FOR EACH ROW EXECUTE FUNCTION public.assign_member_slot();

-- Legacy invitations have no replay key. Never store a recoverable link.
ALTER TABLE public.invitations ADD COLUMN request_hash text
    CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT invitation_request_once UNIQUE (capsule_id, request_hash);
GRANT INSERT (request_hash) ON public.invitations TO service_role;

CREATE FUNCTION public.prepare_invitation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    state text;
BEGIN
    SELECT status INTO STRICT state FROM public.capsules WHERE id = NEW.capsule_id FOR UPDATE;
    IF state NOT IN ('DRAFT', 'COLLECTING') THEN
        RAISE EXCEPTION 'Issuance closed' USING ERRCODE = 'EW409';
    END IF;
    IF (SELECT count(*) FROM public.memberships
        WHERE capsule_id = NEW.capsule_id AND revoked_at IS NULL) >= 6 THEN
        RAISE EXCEPTION 'Group full' USING ERRCODE = 'EW429';
    END IF;
    IF state = 'DRAFT' THEN
        UPDATE public.capsules SET status = 'COLLECTING', version = version + 1
        WHERE id = NEW.capsule_id;
    END IF;
    NEW.created_at := clock_timestamp();
    NEW.expires_at := NEW.created_at + interval '24 hours';
    RETURN NEW;
END;
$$;
CREATE TRIGGER prepare_invitation BEFORE INSERT ON public.invitations
    FOR EACH ROW EXECUTE FUNCTION public.prepare_invitation();

-- Acquire the parent first for both organizer operations. Hide unrelated capsules.
CREATE FUNCTION public.lock_invitation_capsule(p_capsule_id uuid, p_user_id text) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    state text;
    caller text;
BEGIN
    SELECT c.status, m.role INTO state, caller
    FROM public.capsules c JOIN public.memberships m ON m.capsule_id = c.id
    WHERE c.id = p_capsule_id AND m.user_id = p_user_id AND m.revoked_at IS NULL
    FOR UPDATE OF c;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not found' USING ERRCODE = 'EW404';
    END IF;
    IF caller <> 'ORGANIZER' THEN
        RAISE EXCEPTION 'Organizer required' USING ERRCODE = 'EW403';
    END IF;
    RETURN state;
END;
$$;

CREATE FUNCTION public.create_capsule_invitation(
    p_capsule_id uuid, p_user_id text, p_token_hash text, p_request_hash text
) RETURNS TABLE (invite_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    previous record;
BEGIN
    IF public.lock_invitation_capsule(p_capsule_id, p_user_id) NOT IN ('DRAFT', 'COLLECTING') THEN
        RAISE EXCEPTION 'Issuance closed' USING ERRCODE = 'EW409';
    END IF;
    IF p_request_hash IS NULL THEN
        RAISE EXCEPTION 'Missing request hash' USING ERRCODE = '22023';
    END IF;
    SELECT i.id, i.expires_at, i.token_hash, i.used_at, i.revoked_at INTO previous
    FROM public.invitations i WHERE i.capsule_id = p_capsule_id AND i.request_hash = p_request_hash
    FOR UPDATE;
    IF FOUND THEN
        IF previous.used_at IS NOT NULL OR previous.revoked_at IS NOT NULL
           OR previous.expires_at <= clock_timestamp() THEN
            RAISE EXCEPTION 'Unavailable invitation' USING ERRCODE = 'EW410';
        END IF;
        IF previous.token_hash IS DISTINCT FROM p_token_hash THEN
            RAISE EXCEPTION 'Replay mismatch' USING ERRCODE = 'EW409';
        END IF;
        RETURN QUERY SELECT previous.id, previous.expires_at;
        RETURN;
    END IF;
    RETURN QUERY INSERT INTO public.invitations AS i (capsule_id, token_hash, request_hash)
        VALUES (p_capsule_id, p_token_hash, p_request_hash) RETURNING i.id, i.expires_at;
END;
$$;

CREATE FUNCTION public.accept_capsule_invitation(
    p_token_hash text, p_user_id text, p_display_name text
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    target uuid;
    state text;
    invitation record;
BEGIN
    -- First resolve the parent without locking the child. Re-read after both locks.
    SELECT capsule_id INTO target FROM public.invitations WHERE token_hash = p_token_hash;
    SELECT status INTO state FROM public.capsules WHERE id = target FOR UPDATE;
    SELECT id, used_at, revoked_at, expires_at INTO invitation FROM public.invitations
    WHERE token_hash = p_token_hash AND capsule_id = target FOR UPDATE;
    IF NOT FOUND OR invitation.revoked_at IS NOT NULL OR invitation.used_at IS NOT NULL
       OR invitation.expires_at <= clock_timestamp() OR state <> 'COLLECTING' THEN
        RAISE EXCEPTION 'Unavailable invitation' USING ERRCODE = 'EW410';
    END IF;
    -- Includes the organizer (001) and all previously revoked participants.
    IF EXISTS (SELECT FROM public.memberships WHERE capsule_id = target AND user_id = p_user_id) THEN
        RAISE EXCEPTION 'Existing membership' USING ERRCODE = 'EW409';
    END IF;
    -- The insert trigger assigns a free position or raises EW429.
    INSERT INTO public.memberships(capsule_id, user_id, role, display_name)
    VALUES (target, p_user_id, 'MEMBER', p_display_name);
    BEGIN
        UPDATE public.invitations SET used_at = clock_timestamp()
        WHERE id = invitation.id AND used_at IS NULL AND revoked_at IS NULL
            AND expires_at > clock_timestamp();
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Unavailable invitation' USING ERRCODE = 'EW410';
        END IF;
    EXCEPTION WHEN check_violation THEN
        -- The 001 trigger stamps used_at again. Expiry can cross that boundary.
        IF invitation.expires_at <= clock_timestamp() THEN
            RAISE EXCEPTION 'Unavailable invitation' USING ERRCODE = 'EW410';
        END IF;
        RAISE;
    END;
    UPDATE public.capsules SET version = version + 1 WHERE id = target;
    RETURN target;
END;
$$;

CREATE FUNCTION public.revoke_capsule_invitation(
    p_capsule_id uuid, p_invite_id uuid, p_user_id text
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    invitation record;
BEGIN
    PERFORM public.lock_invitation_capsule(p_capsule_id, p_user_id);
    SELECT used_at, revoked_at, expires_at INTO invitation FROM public.invitations
    WHERE id = p_invite_id AND capsule_id = p_capsule_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not found' USING ERRCODE = 'EW404';
    END IF;
    IF invitation.revoked_at IS NOT NULL THEN RETURN; END IF;
    IF invitation.used_at IS NOT NULL OR invitation.expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'Unavailable invitation' USING ERRCODE = 'EW410';
    END IF;
    UPDATE public.invitations SET revoked_at = clock_timestamp() WHERE id = p_invite_id;
END;
$$;

-- Reuse 003's authorized counters in this statement's snapshot.
CREATE FUNCTION public.capsule_progress_v2(p_capsule_id uuid, p_user_id text)
RETURNS TABLE (
    id uuid, title text, prompt text, status text, version integer,
    caller_role text, submitted_count integer, member_count integer, can_open boolean
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT p.*, p.caller_role = 'ORGANIZER' AND CASE
        WHEN p.status = 'DRAFT' AND p.member_count = 1 THEN EXISTS (
            SELECT FROM public.contributions c WHERE c.capsule_id = p.id
                AND c.owner_id = p_user_id AND c.status = 'ACTIVE'
        )
        WHEN p.status = 'COLLECTING' THEN (
            SELECT count(DISTINCT c.owner_id) >= 2
            FROM public.contributions c
            JOIN public.memberships m ON m.capsule_id = c.capsule_id
                AND m.user_id = c.owner_id AND m.revoked_at IS NULL
            JOIN public.contribution_versions v ON v.contribution_id = c.id
                AND v.version = c.current_version AND v.share_on_open
            WHERE c.capsule_id = p.id AND c.status = 'ACTIVE'
        )
        ELSE false END
    FROM public.capsule_progress(p_capsule_id, p_user_id) p;
$$;

REVOKE ALL ON FUNCTION public.assign_member_slot(), public.prepare_invitation(),
    public.lock_invitation_capsule(uuid,text), public.create_capsule_invitation(uuid,text,text,text),
    public.accept_capsule_invitation(text,text,text), public.revoke_capsule_invitation(uuid,uuid,text),
    public.capsule_progress_v2(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lock_invitation_capsule(uuid,text),
    public.create_capsule_invitation(uuid,text,text,text), public.accept_capsule_invitation(text,text,text),
    public.revoke_capsule_invitation(uuid,uuid,text), public.capsule_progress_v2(uuid,text) TO service_role;
