-- دور المسؤول (owner) + حماية من الحذف/التعديل من غير المسؤول
-- نفّذ في Supabase SQL Editor مرة واحدة

-- توسيع CHECK للصلاحيات
ALTER TABLE public.student_codes DROP CONSTRAINT IF EXISTS student_codes_role_check;
ALTER TABLE public.student_codes
  ADD CONSTRAINT student_codes_role_check
  CHECK (role IN ('student', 'moderator', 'admin', 'owner', 'super_admin'));

-- profiles قد تستخدم super_admin للمسؤول
-- دالة: هل المستخدم الحالي مسؤول؟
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

REVOKE ALL ON FUNCTION public.is_platform_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_owner() TO authenticated;

-- منع حذف/إيقاف صف المسؤول من غير المسؤول
CREATE OR REPLACE FUNCTION public.protect_owner_student_code()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role IN ('owner', 'super_admin') AND NOT public.is_platform_owner() THEN
      RAISE EXCEPTION 'لا يمكن حذف حساب المسؤول.' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.role IN ('owner', 'super_admin') AND NOT public.is_platform_owner() THEN
      IF NEW.role IS DISTINCT FROM OLD.role
         OR NEW.is_active IS DISTINCT FROM OLD.is_active
         OR NEW.linked_user_id IS DISTINCT FROM OLD.linked_user_id
         OR NEW.code IS DISTINCT FROM OLD.code THEN
        RAISE EXCEPTION 'لا يمكن تعديل حساب المسؤول إلا بواسطة المسؤول.' USING ERRCODE = '42501';
      END IF;
    END IF;
    -- منع ترقية لـ owner من غير المسؤول (إلا لو مفيش مسؤول)
    IF NEW.role IN ('owner', 'super_admin')
       AND COALESCE(OLD.role, '') NOT IN ('owner', 'super_admin')
       AND NOT public.is_platform_owner()
       AND EXISTS (SELECT 1 FROM public.student_codes WHERE role IN ('owner', 'super_admin')) THEN
      RAISE EXCEPTION 'تعيين المسؤول للمسؤول الحالي فقط.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_owner_student_code_trg ON public.student_codes;
CREATE TRIGGER protect_owner_student_code_trg
  BEFORE UPDATE OR DELETE ON public.student_codes
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_owner_student_code();

NOTIFY pgrst, 'reload schema';
