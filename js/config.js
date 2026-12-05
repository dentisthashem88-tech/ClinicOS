// إعدادات الاتصال بقاعدة البيانات (مفاتيح عامة آمنة للاستخدام في المتصفح — الحماية عن طريق RLS)
// الإنتاج هو الافتراضي. لفتح بيئة التجارب: افتح ‎?env=staging‎ مرة واحدة (ويُلغى بـ ‎?env=production‎).
const ENVS = {
  production: { url: 'https://naavtpfmnsvikvatiqxa.supabase.co', key: 'sb_publishable_bSS0XTd8F_qdYkz2uReC4g_SlBIY9tP' },
  staging: { url: 'https://xpzxsmbhzvwfxkwfzofe.supabase.co', key: 'sb_publishable_i3abD07Qn1-GuI27rWmCPA_xPvlSuIZ' },
};
let env = 'production';
try {
  const q = new URLSearchParams(location.search).get('env');
  if (q === 'staging' || q === 'production') localStorage.setItem('clinicos_env', q);
  if (localStorage.getItem('clinicos_env') === 'staging') env = 'staging';
} catch { /* storage unavailable: stay on production */ }
export const ENV = env;
export const SUPABASE_URL = ENVS[env].url;
export const SUPABASE_KEY = ENVS[env].key;
export const CURRENCY = 'ج.م';
if (env === 'staging' && typeof document !== 'undefined') {
  const mark = () => { const d = document.createElement('div'); d.textContent = '🧪 بيئة التجارب — ليست بيانات حقيقية'; d.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:99999;background:#b54708;color:#fff;text-align:center;font:600 13px Cairo,Tahoma,sans-serif;padding:4px'; document.body.append(d); };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', mark) : mark();
}
