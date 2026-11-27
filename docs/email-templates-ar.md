# قوالب إيميلات تسجيل الدخول بالعربي (Supabase → Authentication → Emails → Templates)
تُلصق بعد ربط خدمة SMTP (Brevo أو Resend). المتغير `{{ .ConfirmationURL }}` يضعه Supabase تلقائيًا.

## Confirm sign up — تأكيد الحساب
**Subject:** تأكيد حسابك في ClinicOS
```html
<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #e3e8ee;border-radius:12px">
  <h2 style="color:#0f766e;margin-top:0">مرحبًا بك في ClinicOS 👋</h2>
  <p>شكرًا لتسجيلك. اضغط الزر لتأكيد بريدك الإلكتروني وإكمال إنشاء حسابك:</p>
  <p style="text-align:center;margin:28px 0"><a href="{{ .ConfirmationURL }}" style="background:#0f766e;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold">تأكيد الحساب</a></p>
  <p style="color:#6b7785;font-size:13px">إذا لم تقم بالتسجيل، تجاهل هذه الرسالة.</p>
</div>
```

## Reset password — استعادة كلمة المرور
**Subject:** استعادة كلمة المرور — ClinicOS
```html
<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #e3e8ee;border-radius:12px">
  <h2 style="color:#0f766e;margin-top:0">استعادة كلمة المرور</h2>
  <p>وصلنا طلب لتغيير كلمة المرور لحسابك. اضغط الزر لاختيار كلمة مرور جديدة:</p>
  <p style="text-align:center;margin:28px 0"><a href="{{ .ConfirmationURL }}" style="background:#0f766e;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold">تغيير كلمة المرور</a></p>
  <p style="color:#6b7785;font-size:13px">إذا لم تطلب ذلك، تجاهل الرسالة وستبقى كلمة مرورك كما هي.</p>
</div>
```

## Change email address — تغيير البريد
**Subject:** تأكيد البريد الجديد — ClinicOS
```html
<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:520px;margin:auto;padding:24px">
  <h2 style="color:#0f766e">تأكيد البريد الإلكتروني الجديد</h2>
  <p>اضغط لتأكيد تغيير بريدك إلى {{ .NewEmail }}:</p>
  <p><a href="{{ .ConfirmationURL }}" style="background:#0f766e;color:#fff;padding:10px 24px;border-radius:8px;text-decoration:none">تأكيد</a></p>
</div>
```

## إعداد Brevo (مجاني 300 إيميل يوميًا)
1. أنشئ حسابًا على brevo.com ← SMTP & API ← أنشئ SMTP key.
2. في Supabase ← Authentication ← Emails ← SMTP Settings: فعّل Custom SMTP واكتب:
   Host `smtp-relay.brevo.com` · Port `587` · Username: بريد حساب Brevo · Password: الـ SMTP key ·
   Sender email: بريد موثّق في Brevo · Sender name: `ClinicOS`.
3. في Authentication ← Rate Limits ارفع "Emails per hour" إلى 100.
4. الصق القوالب أعلاه.
