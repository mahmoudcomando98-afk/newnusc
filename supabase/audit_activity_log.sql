-- =============================================================================
-- سجل نشاط المنصة — يظهر للمسؤول فقط (owner / super_admin)
-- نفّذ مرة في Supabase SQL Editor
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  meta JSONB DEFAULT '{}'::jsonb,
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- توافق مع مخططات قديمة
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS actor_id UUID;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS entity_type TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS entity_id TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS meta JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS action TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now();

CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON public.audit_logs (actor_id);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON public.audit_logs (action);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_platform_owner()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('owner', 'super_admin')
      AND COALESCE(is_active, true) = true
  )
  OR EXISTS (
    SELECT 1 FROM public.student_codes
    WHERE linked_user_id = auth.uid()
      AND role IN ('owner', 'super_admin')
      AND COALESCE(is_active, true) = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'super_admin', 'owner', 'moderator')
      AND COALESCE(is_active, true) = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_moderator()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_admin();
$$;

GRANT EXECUTE ON FUNCTION public.is_platform_owner() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_moderator() TO authenticated;

-- قراءة السجل للمسؤول فقط
DROP POLICY IF EXISTS "Admins can view audit logs" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_admin_select" ON public.audit_logs;
DROP POLICY IF EXISTS audit_owner_select ON public.audit_logs;
DROP POLICY IF EXISTS "System can insert audit logs" ON public.audit_logs;
DROP POLICY IF EXISTS audit_insert_authenticated ON public.audit_logs;

CREATE POLICY audit_owner_select
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_platform_owner());

-- الإدخال عبر الدالة SECURITY DEFINER فقط (السياسة تمنع insert المباشر العشوائي)
-- نسمح INSERT للمصادقين عبر الدالة التي تتجاوز RLS
CREATE POLICY audit_insert_authenticated
  ON public.audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (actor_id = auth.uid() OR public.is_admin());

GRANT SELECT ON public.audit_logs TO authenticated;

CREATE OR REPLACE FUNCTION public.write_audit_log(
  p_action TEXT,
  p_entity_type TEXT DEFAULT NULL,
  p_entity_id TEXT DEFAULT NULL,
  p_meta JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  new_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول';
  END IF;
  IF p_action IS NULL OR length(trim(p_action)) < 2 THEN
    RAISE EXCEPTION 'action مطلوب';
  END IF;
  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  VALUES (
    auth.uid(),
    left(trim(p_action), 120),
    left(coalesce(p_entity_type, ''), 80),
    left(coalesce(p_entity_id, ''), 120),
    coalesce(p_meta, '{}'::jsonb)
  )
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.write_audit_log(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.write_audit_log(TEXT, TEXT, TEXT, JSONB) TO authenticated;

-- ---------------------------------------------------------------------------
-- تسجيل تلقائي لتغييرات الجداول الحساسة
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_trigger_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id TEXT;
  v_meta JSONB := '{}'::jsonb;
  v_action TEXT;
  v_label TEXT;
BEGIN
  v_action := lower(TG_OP);
  IF TG_OP = 'DELETE' THEN
    v_id := COALESCE(OLD.id::text, '');
  ELSE
    v_id := COALESCE(NEW.id::text, '');
  END IF;

  -- meta مختصرة حسب الجدول
  IF TG_TABLE_NAME = 'student_codes' THEN
    IF TG_OP = 'DELETE' THEN
      v_meta := jsonb_build_object(
        'code', OLD.code,
        'full_name', OLD.full_name,
        'role', OLD.role
      );
      v_label := 'حذف كود طالب';
    ELSIF TG_OP = 'INSERT' THEN
      v_meta := jsonb_build_object(
        'code', NEW.code,
        'full_name', NEW.full_name,
        'role', NEW.role
      );
      v_label := 'إضافة كود طالب';
    ELSE
      v_meta := jsonb_build_object(
        'code', NEW.code,
        'full_name', NEW.full_name,
        'role', NEW.role,
        'is_active', NEW.is_active,
        'old_role', OLD.role,
        'old_name', OLD.full_name
      );
      v_label := 'تعديل كود طالب';
    END IF;
  ELSIF TG_TABLE_NAME = 'materials' THEN
    IF TG_OP = 'DELETE' THEN
      v_meta := jsonb_build_object('title', OLD.title, 'material_type', OLD.material_type, 'subject_id', OLD.subject_id);
      v_label := 'حذف مادة/ملف';
    ELSIF TG_OP = 'INSERT' THEN
      v_meta := jsonb_build_object('title', NEW.title, 'material_type', NEW.material_type, 'subject_id', NEW.subject_id);
      v_label := 'رفع/إضافة محتوى';
    ELSE
      v_meta := jsonb_build_object(
        'title', NEW.title,
        'material_type', NEW.material_type,
        'is_published', NEW.is_published,
        'old_title', OLD.title
      );
      v_label := 'تعديل محتوى';
    END IF;
  ELSIF TG_TABLE_NAME = 'announcements' THEN
    IF TG_OP = 'DELETE' THEN
      v_meta := jsonb_build_object('title', OLD.title);
      v_label := 'حذف إعلان';
    ELSIF TG_OP = 'INSERT' THEN
      v_meta := jsonb_build_object('title', NEW.title);
      v_label := 'نشر إعلان';
    ELSE
      v_meta := jsonb_build_object('title', NEW.title);
      v_label := 'تعديل إعلان';
    END IF;
  ELSIF TG_TABLE_NAME = 'profiles' THEN
    IF TG_OP = 'UPDATE' THEN
      v_meta := jsonb_build_object(
        'full_name', NEW.full_name,
        'role', NEW.role,
        'old_role', OLD.role,
        'is_active', NEW.is_active,
        'old_is_active', OLD.is_active,
        'is_banned', NEW.is_banned
      );
      IF OLD.is_banned IS DISTINCT FROM NEW.is_banned OR OLD.is_active IS DISTINCT FROM NEW.is_active THEN
        v_label := CASE WHEN COALESCE(NEW.is_banned, false) OR NEW.is_active = false THEN 'حظر طالب' ELSE 'فك حظر/تفعيل طالب' END;
      ELSIF OLD.role IS DISTINCT FROM NEW.role THEN
        v_label := 'تغيير صلاحية مستخدم';
      ELSE
        v_label := 'تعديل بروفايل';
      END IF;
    ELSE
      RETURN COALESCE(NEW, OLD);
    END IF;
  ELSIF TG_TABLE_NAME = 'final_exams' THEN
    IF TG_OP = 'DELETE' THEN
      v_meta := jsonb_build_object('title', OLD.title, 'exam_date', OLD.exam_date);
      v_label := 'حذف امتحان فاينل';
    ELSIF TG_OP = 'INSERT' THEN
      v_meta := jsonb_build_object('title', NEW.title, 'exam_date', NEW.exam_date);
      v_label := 'إضافة امتحان فاينل';
    ELSE
      v_meta := jsonb_build_object('title', NEW.title, 'exam_date', NEW.exam_date, 'is_published', NEW.is_published);
      v_label := 'تعديل امتحان فاينل';
    END IF;
  ELSIF TG_TABLE_NAME = 'notifications' THEN
    IF TG_OP = 'INSERT' THEN
      v_meta := jsonb_build_object('title', NEW.title, 'is_global', NEW.is_global);
      v_label := 'إرسال إشعار';
    ELSIF TG_OP = 'DELETE' THEN
      v_meta := jsonb_build_object('title', OLD.title);
      v_label := 'حذف إشعار';
    ELSE
      v_label := 'تعديل إشعار';
      v_meta := jsonb_build_object('title', NEW.title);
    END IF;
  ELSIF TG_TABLE_NAME = 'subjects' THEN
    IF TG_OP = 'DELETE' THEN
      v_meta := jsonb_build_object('name', OLD.name);
      v_label := 'حذف مادة دراسية';
    ELSIF TG_OP = 'INSERT' THEN
      v_meta := jsonb_build_object('name', NEW.name);
      v_label := 'إضافة مادة دراسية';
    ELSE
      v_meta := jsonb_build_object('name', NEW.name);
      v_label := 'تعديل مادة دراسية';
    END IF;
  ELSE
    v_label := TG_OP || ' ' || TG_TABLE_NAME;
    v_meta := jsonb_build_object('table', TG_TABLE_NAME);
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  VALUES (
    auth.uid(),
    v_label,
    TG_TABLE_NAME,
    v_id,
    v_meta
  );

  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  -- لا تفشل العملية الأصلية لو فشل التسجيل
  RETURN COALESCE(NEW, OLD);
END;
$$;

-- ربط التريجرز (آمن التكرار)
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'student_codes',
    'materials',
    'announcements',
    'profiles',
    'final_exams',
    'notifications',
    'subjects'
  ]
  LOOP
    BEGIN
      EXECUTE format('DROP TRIGGER IF EXISTS audit_%s_trg ON public.%I', t, t);
      EXECUTE format(
        'CREATE TRIGGER audit_%s_trg AFTER INSERT OR UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.audit_trigger_fn()',
        t, t
      );
    EXCEPTION WHEN undefined_table THEN
      RAISE NOTICE 'table % missing, skip audit trigger', t;
    END;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
