-- create capsule core
CREATE TABLE public.capsules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizer_id text NOT NULL REFERENCES auth."user"(id) ON DELETE RESTRICT,
    title text NOT NULL CHECK (title ~ '[^[:space:]]'),
    prompt text NOT NULL CHECK (prompt ~ '[^[:space:]]'),
    status text NOT NULL DEFAULT 'DRAFT'
        CHECK (status IN ('DRAFT', 'COLLECTING', 'PROCESSING', 'OPENED', 'ARCHIVED')),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    snapshot_version integer CHECK (snapshot_version BETWEEN 1 AND version),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    opened_at timestamptz,
    archived_at timestamptz,
    CONSTRAINT capsule_dates CHECK (
        created_at <= updated_at
        AND (opened_at IS NOT NULL) = (status IN ('OPENED', 'ARCHIVED'))
        AND (archived_at IS NOT NULL) = (status = 'ARCHIVED')
        AND (opened_at IS NULL OR opened_at BETWEEN created_at AND updated_at)
        AND (archived_at IS NULL OR archived_at BETWEEN opened_at AND updated_at)
    )
);

CREATE INDEX capsules_organizer_idx ON public.capsules (organizer_id);

CREATE TABLE public.memberships (
    capsule_id uuid NOT NULL REFERENCES public.capsules(id) ON DELETE RESTRICT,
    user_id text NOT NULL REFERENCES auth."user"(id) ON DELETE RESTRICT,
    role text NOT NULL CHECK (role IN ('ORGANIZER', 'MEMBER')),
    display_name text NOT NULL CHECK (display_name ~ '[^[:space:]]'),
    has_submitted boolean NOT NULL DEFAULT false,
    joined_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz CHECK (revoked_at >= joined_at),
    PRIMARY KEY (capsule_id, user_id)
);

CREATE INDEX memberships_user_revoked_idx
    ON public.memberships (user_id, revoked_at, capsule_id);

-- The organizer must exist by commit, even for inserts outside the helper.
ALTER TABLE public.capsules ADD CONSTRAINT capsules_organizer_membership_fk
    FOREIGN KEY (id, organizer_id) REFERENCES public.memberships (capsule_id, user_id)
    DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE public.invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    capsule_id uuid NOT NULL REFERENCES public.capsules(id) ON DELETE RESTRICT,
    token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at > created_at),
    used_at timestamptz CHECK (used_at >= created_at AND used_at < expires_at),
    revoked_at timestamptz CHECK (revoked_at >= created_at),
    CONSTRAINT invitation_single_outcome CHECK (used_at IS NULL OR revoked_at IS NULL)
);

CREATE INDEX invitations_capsule_expires_idx
    ON public.invitations (capsule_id, expires_at);

CREATE FUNCTION public.touch_capsule() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF NEW.organizer_id IS DISTINCT FROM OLD.organizer_id THEN
        RAISE EXCEPTION 'Organizer cannot change' USING ERRCODE = '23514';
    END IF;
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
END;
$$;

CREATE TRIGGER touch_capsule BEFORE UPDATE ON public.capsules
    FOR EACH ROW EXECUTE FUNCTION public.touch_capsule();

CREATE FUNCTION public.check_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    owner_id text;
BEGIN
    SELECT organizer_id INTO STRICT owner_id FROM public.capsules WHERE id = NEW.capsule_id;
    IF (NEW.user_id = owner_id) <> (NEW.role = 'ORGANIZER')
       OR (NEW.role = 'ORGANIZER' AND NEW.revoked_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Invalid organizer membership' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.revoked_at IS NOT NULL
       AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
        RAISE EXCEPTION 'Membership already revoked' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER check_membership BEFORE INSERT OR UPDATE ON public.memberships
    FOR EACH ROW EXECUTE FUNCTION public.check_membership();

CREATE FUNCTION public.finish_invitation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF OLD.used_at IS NOT NULL OR OLD.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'Invitation already closed' USING ERRCODE = '23514';
    END IF;
    -- Stamp consumption after acquiring the row lock, never accept a backdated use.
    IF NEW.used_at IS NOT NULL THEN
        NEW.used_at := clock_timestamp();
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER finish_invitation BEFORE UPDATE ON public.invitations
    FOR EACH ROW EXECUTE FUNCTION public.finish_invitation();

CREATE FUNCTION public.create_capsule_with_organizer(
    p_organizer_id text, p_display_name text, p_title text, p_prompt text
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    new_id uuid;
BEGIN
    INSERT INTO public.capsules (organizer_id, title, prompt)
    VALUES (p_organizer_id, p_title, p_prompt) RETURNING id INTO new_id;

    INSERT INTO public.memberships (capsule_id, user_id, role, display_name)
    VALUES (new_id, p_organizer_id, 'ORGANIZER', p_display_name);
    RETURN new_id;
END;
$$;

ALTER TABLE public.capsules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.capsules, public.memberships, public.invitations
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.touch_capsule(), public.check_membership(),
    public.finish_invitation(), public.create_capsule_with_organizer(text, text, text, text)
    FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON public.capsules, public.memberships TO authenticated;

CREATE POLICY memberships_read_self ON public.memberships FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()) AND revoked_at IS NULL);

CREATE POLICY capsules_read_member ON public.capsules FOR SELECT TO authenticated
    USING (id IN (
        SELECT m.capsule_id FROM public.memberships AS m
        WHERE m.user_id = (SELECT auth.uid()) AND m.revoked_at IS NULL
    ));

-- Invitations have no client grants or policies. Only the server bypasses RLS.
GRANT SELECT ON public.capsules, public.memberships, public.invitations TO service_role;
GRANT INSERT (organizer_id, title, prompt),
    UPDATE (title, prompt, status, version, snapshot_version, opened_at, archived_at)
    ON public.capsules TO service_role;
GRANT INSERT (capsule_id, user_id, role, display_name),
    UPDATE (display_name, has_submitted, revoked_at)
    ON public.memberships TO service_role;
GRANT INSERT (capsule_id, token_hash, expires_at), UPDATE (used_at, revoked_at)
    ON public.invitations TO service_role;
GRANT EXECUTE ON FUNCTION public.create_capsule_with_organizer(text, text, text, text)
    TO service_role;
