-- create contributions versions and media uploads
CREATE TABLE public.media_uploads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    capsule_id uuid NOT NULL,
    owner_id text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('PHOTO', 'AUDIO')),
    object_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    declared_mime text NOT NULL,
    declared_bytes integer NOT NULL,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'VALIDATED', 'REJECTED')),
    validated_mime text,
    validated_bytes integer,
    duration_seconds numeric,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    validated_at timestamptz,
    FOREIGN KEY (capsule_id, owner_id) REFERENCES public.memberships (capsule_id, user_id),
    CHECK (isfinite(expires_at) AND expires_at > created_at),
    CHECK ((kind = 'PHOTO' AND declared_mime IN ('image/jpeg','image/png','image/webp')
            AND declared_bytes BETWEEN 1 AND 5000000)
        OR (kind = 'AUDIO' AND declared_mime = 'audio/wav' AND declared_bytes BETWEEN 1 AND 2000000)),
    CHECK (CASE WHEN status = 'VALIDATED' THEN
        validated_at IS NOT NULL AND validated_at >= created_at AND validated_at < expires_at
        AND validated_mime IS NOT NULL AND validated_mime = declared_mime
        AND validated_bytes IS NOT NULL AND validated_bytes = declared_bytes
        AND CASE WHEN kind = 'AUDIO' THEN
            duration_seconds IS NOT NULL AND duration_seconds > 0 AND duration_seconds <= 60
            ELSE duration_seconds IS NULL END
        ELSE validated_at IS NULL AND validated_mime IS NULL AND validated_bytes IS NULL
            AND duration_seconds IS NULL END)
);

CREATE INDEX media_uploads_member_idx ON public.media_uploads (capsule_id, owner_id);
CREATE INDEX media_uploads_pending_idx ON public.media_uploads (expires_at) WHERE status = 'PENDING';

CREATE TABLE public.contributions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    capsule_id uuid NOT NULL,
    owner_id text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('TEXT','AUDIO','PHOTO')),
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','WITHDRAWN')),
    current_version integer NOT NULL DEFAULT 1 CHECK (current_version > 0),
    slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 3),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    withdrawn_at timestamptz,
    FOREIGN KEY (capsule_id, owner_id) REFERENCES public.memberships (capsule_id, user_id),
    CHECK (updated_at >= created_at AND (withdrawn_at IS NOT NULL) = (status = 'WITHDRAWN')
           AND (withdrawn_at IS NULL OR withdrawn_at BETWEEN created_at AND updated_at))
);

CREATE UNIQUE INDEX contributions_active_slot ON public.contributions (capsule_id, owner_id, slot)
    WHERE status = 'ACTIVE';
CREATE INDEX contributions_member_idx ON public.contributions (capsule_id, owner_id, created_at);

CREATE TABLE public.contribution_versions (
    contribution_id uuid NOT NULL REFERENCES public.contributions(id) DEFERRABLE INITIALLY DEFERRED,
    version integer NOT NULL CHECK (version > 0),
    -- Zod measures UTF-16 code units. Each supplementary character costs two.
    text text NOT NULL CHECK (
        btrim(text, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
        AND char_length(regexp_replace(text, U&'[\+010000-\+10FFFF]', 'xx', 'g')) <= 4000
    ),
    share_on_open boolean NOT NULL,
    upload_id uuid REFERENCES public.media_uploads(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (contribution_id, version)
);

CREATE INDEX contribution_versions_upload_idx ON public.contribution_versions (upload_id)
    WHERE upload_id IS NOT NULL;
ALTER TABLE public.contributions ADD CONSTRAINT contributions_current_fk
    FOREIGN KEY (id, current_version) REFERENCES public.contribution_versions (contribution_id, version)
    DEFERRABLE INITIALLY DEFERRED;

-- Serialize writes with closing the capsule and revoking the membership.
CREATE FUNCTION public.guard_contribution_write() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    state text;
    withdrawing boolean := false;
BEGIN
    IF TG_TABLE_NAME = 'contributions' THEN
        IF TG_OP = 'INSERT' THEN
            IF NEW.status <> 'ACTIVE' OR NEW.current_version <> 1 THEN
                RAISE EXCEPTION 'Invalid first version' USING ERRCODE = '23514';
            END IF;
        ELSE
            withdrawing := NEW.status = 'WITHDRAWN';
            IF OLD.status <> 'ACTIVE' OR
                (NEW.id, NEW.capsule_id, NEW.owner_id, NEW.kind, NEW.slot, NEW.created_at)
                IS DISTINCT FROM (OLD.id, OLD.capsule_id, OLD.owner_id, OLD.kind, OLD.slot, OLD.created_at)
                OR NEW.current_version <> OLD.current_version + (CASE WHEN withdrawing THEN 0 ELSE 1 END)
                OR NOT EXISTS (SELECT FROM public.contribution_versions v
                    WHERE v.contribution_id = OLD.id AND v.version = OLD.current_version) THEN
                RAISE EXCEPTION 'Invalid contribution change' USING ERRCODE = '23514';
            END IF;
            NEW.updated_at := clock_timestamp();
            IF withdrawing THEN NEW.withdrawn_at := NEW.updated_at; END IF;
        END IF;
    END IF;

    SELECT c.status INTO state FROM public.capsules c WHERE c.id = NEW.capsule_id FOR UPDATE;
    IF NOT FOUND OR (NOT withdrawing AND state NOT IN ('DRAFT','COLLECTING')) THEN
        RAISE EXCEPTION 'Capsule not editable' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public.memberships m WHERE m.capsule_id = NEW.capsule_id
        AND m.user_id = NEW.owner_id AND (withdrawing OR m.revoked_at IS NULL) FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Membership unavailable' USING ERRCODE = '23514';
    END IF;

    IF TG_TABLE_NAME = 'contributions' AND TG_OP = 'INSERT' THEN
        SELECT s INTO NEW.slot FROM generate_series(1,3) s
        WHERE NOT EXISTS (SELECT FROM public.contributions c WHERE c.capsule_id = NEW.capsule_id
            AND c.owner_id = NEW.owner_id AND c.status = 'ACTIVE' AND c.slot = s)
        ORDER BY s LIMIT 1;
        IF NEW.slot IS NULL THEN
            RAISE EXCEPTION 'Contribution limit' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER guard_contribution BEFORE INSERT OR UPDATE ON public.contributions
    FOR EACH ROW EXECUTE FUNCTION public.guard_contribution_write();
CREATE TRIGGER guard_upload BEFORE INSERT ON public.media_uploads
    FOR EACH ROW EXECUTE FUNCTION public.guard_contribution_write();

CREATE FUNCTION public.finish_upload() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' OR
        (NEW.id, NEW.object_id, NEW.capsule_id, NEW.owner_id, NEW.kind, NEW.declared_mime,
         NEW.declared_bytes, NEW.created_at, NEW.expires_at) IS DISTINCT FROM
        (OLD.id, OLD.object_id, OLD.capsule_id, OLD.owner_id, OLD.kind, OLD.declared_mime,
         OLD.declared_bytes, OLD.created_at, OLD.expires_at) THEN
        RAISE EXCEPTION 'Invalid upload transition' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'VALIDATED' THEN NEW.validated_at := clock_timestamp(); END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER finish_upload BEFORE UPDATE ON public.media_uploads
    FOR EACH ROW EXECUTE FUNCTION public.finish_upload();

CREATE FUNCTION public.guard_contribution_version() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    item public.contributions%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        -- Only administrative teardown after removing the parent can purge history.
        IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT FROM public.contributions WHERE id = OLD.contribution_id) THEN
            RETURN OLD;
        END IF;
        RAISE EXCEPTION 'Immutable contribution history' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO item FROM public.contributions WHERE id = NEW.contribution_id FOR UPDATE;
    IF NOT FOUND OR item.status <> 'ACTIVE' OR NEW.version <> item.current_version
       OR (item.kind = 'TEXT') <> (NEW.upload_id IS NULL) THEN
        RAISE EXCEPTION 'Invalid contribution version' USING ERRCODE = '23514';
    END IF;
    IF NEW.version > 1 THEN
        IF NOT EXISTS (SELECT FROM public.contribution_versions v
            WHERE v.contribution_id = item.id AND v.version = NEW.version - 1
              AND v.upload_id IS NOT DISTINCT FROM NEW.upload_id) THEN
            RAISE EXCEPTION 'Missing predecessor or changed upload' USING ERRCODE = '23514';
        END IF;
    ELSIF NEW.upload_id IS NOT NULL THEN
        PERFORM 1 FROM public.media_uploads u WHERE u.id = NEW.upload_id
            AND u.capsule_id = item.capsule_id AND u.owner_id = item.owner_id AND u.kind = item.kind
            AND u.status = 'VALIDATED' AND u.expires_at > clock_timestamp() FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Upload unavailable' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER guard_version BEFORE INSERT OR UPDATE OR DELETE ON public.contribution_versions
    FOR EACH ROW EXECUTE FUNCTION public.guard_contribution_version();

CREATE FUNCTION public.record_contribution_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    UPDATE public.capsules SET version = version + 1 WHERE id = NEW.capsule_id;
    IF TG_OP = 'INSERT' OR NEW.status = 'WITHDRAWN' THEN
        UPDATE public.memberships SET has_submitted = EXISTS (
            SELECT FROM public.contributions c WHERE c.capsule_id = NEW.capsule_id
                AND c.owner_id = NEW.owner_id AND c.status = 'ACTIVE'
        ) WHERE capsule_id = NEW.capsule_id AND user_id = NEW.owner_id;
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER record_contribution_change AFTER INSERT OR UPDATE ON public.contributions
    FOR EACH ROW EXECUTE FUNCTION public.record_contribution_change();

CREATE FUNCTION public.create_contribution(
    p_capsule_id uuid, p_owner_id text, p_kind text, p_text text,
    p_share_on_open boolean, p_upload_id uuid DEFAULT NULL
) RETURNS TABLE (id uuid, version integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    item_id uuid;
BEGIN
    INSERT INTO public.contributions AS c (capsule_id, owner_id, kind)
    VALUES (p_capsule_id, p_owner_id, p_kind) RETURNING c.id INTO item_id;
    INSERT INTO public.contribution_versions (contribution_id, version, text, share_on_open, upload_id)
    VALUES (item_id, 1, p_text, p_share_on_open, p_upload_id);
    RETURN QUERY SELECT item_id, 1;
END;
$$;

CREATE FUNCTION public.edit_contribution(
    p_capsule_id uuid, p_owner_id text, p_id uuid, p_expected_version integer,
    p_text text, p_share_on_open boolean
) RETURNS TABLE (id uuid, version integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    UPDATE public.contributions c SET current_version = c.current_version + 1
    WHERE c.id = p_id AND c.owner_id = p_owner_id AND c.capsule_id = p_capsule_id
        AND c.status = 'ACTIVE' AND c.current_version = p_expected_version;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Contribution unavailable or stale' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.contribution_versions (contribution_id, version, text, share_on_open, upload_id)
    SELECT p_id, p_expected_version + 1, p_text, p_share_on_open, v.upload_id
    FROM public.contribution_versions v WHERE v.contribution_id = p_id AND v.version = p_expected_version;
    RETURN QUERY SELECT p_id, p_expected_version + 1;
END;
$$;

CREATE FUNCTION public.withdraw_contribution(p_capsule_id uuid, p_owner_id text, p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    UPDATE public.contributions SET status = 'WITHDRAWN'
    WHERE id = p_id AND owner_id = p_owner_id AND capsule_id = p_capsule_id AND status = 'ACTIVE';
    IF NOT FOUND THEN RAISE EXCEPTION 'Contribution unavailable'; END IF;
END;
$$;

ALTER TABLE public.contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contribution_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_uploads ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.contributions, public.contribution_versions, public.media_uploads
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_contribution_write(), public.guard_contribution_version(),
    public.finish_upload(), public.record_contribution_change(),
    public.create_contribution(uuid,text,text,text,boolean,uuid),
    public.edit_contribution(uuid,text,uuid,integer,text,boolean),
    public.withdraw_contribution(uuid,text,uuid)
    FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT (id, capsule_id, owner_id, kind, current_version) ON public.contributions TO authenticated;
GRANT SELECT (contribution_id, version, text, share_on_open) ON public.contribution_versions TO authenticated;

CREATE POLICY contributions_own_active ON public.contributions FOR SELECT TO authenticated
    USING (owner_id = (SELECT auth.uid()) AND status = 'ACTIVE' AND EXISTS (
        SELECT FROM public.memberships m WHERE m.capsule_id = contributions.capsule_id
            AND m.user_id = contributions.owner_id AND m.revoked_at IS NULL
    ));
-- Parent RLS already excludes other authors, revoked members and withdrawals.
CREATE POLICY contribution_versions_own_current ON public.contribution_versions FOR SELECT TO authenticated
    USING (EXISTS (SELECT FROM public.contributions c
        WHERE c.id = contribution_versions.contribution_id AND c.current_version = contribution_versions.version));

GRANT SELECT ON public.contributions, public.contribution_versions, public.media_uploads TO service_role;
GRANT INSERT (capsule_id, owner_id, kind), UPDATE (current_version, status)
    ON public.contributions TO service_role;
GRANT INSERT (contribution_id, version, text, share_on_open, upload_id)
    ON public.contribution_versions TO service_role;
GRANT INSERT (capsule_id, owner_id, kind, declared_mime, declared_bytes, expires_at),
    UPDATE (status, validated_mime, validated_bytes, duration_seconds)
    ON public.media_uploads TO service_role;
GRANT EXECUTE ON FUNCTION public.create_contribution(uuid,text,text,text,boolean,uuid),
    public.edit_contribution(uuid,text,uuid,integer,text,boolean),
    public.withdraw_contribution(uuid,text,uuid) TO service_role;
