DENTOLYRA  /  INTERACTIVE CLINIC DEMO
====================================

Open the site
-------------
1. Extract the whole archive. Keep the folders together.
2. Open index.html in a current browser with JavaScript enabled.
3. Choose Sign in to explore Patient, Doctor or Reception. No password is required.

The site has no runtime dependencies or remote fonts. Some browsers isolate
storage when you double-click HTML files. For shared demo data across pages,
use the private preview or serve the folder locally. If Python is installed,
open a terminal in the folder containing index.html and run

    python -m http.server 8000 --bind 127.0.0.1

Open http://127.0.0.1:8000/ in one tab. Stop the server with Ctrl+C.

Try a full visit
----------------
- Select a service, dentist and date on the home page. Choose a time and
  enter 2468 to confirm a simulated visit for the demo patient Omar.
- Open the patient portal to reschedule or cancel. Switch workspaces using
  the grid beside the workspace name. Try checking the clinic bookings in
  Reception and the Doctor workspace.
- In Doctor, search for PT-1047, review the dental chart or add a draft.
- In Reception, move a patient through the queue or record a demo payment
  on INV-5108. Open Patient billing in the same tab to see the revised balance.
- The language and theme buttons switch between English, Arabic, light and dark.
- Choose Sign in, then Reset demo data to clear the demo for this browser
  and tab. Close other demo tabs to clear their session-only drafts.

Data and limitations
--------------------
This is a front-end prototype. All people, records, images, medical content,
prices and appointments are illustrative. Use fictional inputs only.
There is no account authentication, clinical database, real appointment,
message delivery, payment processing or email verification. Nothing entered
is sent to a clinic. Do not use this demo to store patient data or make
clinical decisions.

Booking options use the browser calendar and skip Fridays. The original
clinic schedule, treatment histories and monthly reports are sample snapshots
based on December 26, 2026. New demo bookings appear in a separate list.
The historical reports and reference charts do not recalculate from edits.
Bookings, simulated payments, queue progress and preferences use browser
storage. Clinical drafts, registration forms and conversations stay in the
current tab. Image previews last until the page reloads. No device sync.

Project files
-------------
index.html            Entry point and saved language/theme selection
en, ar                English and Arabic pages
en-dark, ar-dark      Dark variants of each page
assets/js             Shared catalogue, booking and workspace behavior
assets/css            Design tokens, public pages and workspace layouts
assets/images         Local images, logo and demo clinical illustrations
assets/fonts          DM Sans and Noto Sans Arabic
assets/licenses       Font license information

No build step is needed. To use a static host, upload this whole folder
with index.html at the document root.


دينتوليرا  /  نموذج تفاعلي لإدارة عيادة أسنان
==============================================

التشغيل
-------
١. فك ضغط الملف كاملًا واحتفظ بالمجلدات معًا.
٢. افتح index.html في متصفح حديث مع تفعيل JavaScript.
٣. اختر العربية، ثم تسجيل الدخول لاستعراض بوابة المريض أو مساحة الطبيب
   أو مكتب الاستقبال. لا تحتاج إلى كلمة مرور.

قد يفصل المتصفح بيانات الصفحات عند فتح الملفات مباشرةً. لتجربة انتقال
البيانات بين الواجهات، استخدم رابط المعاينة أو شغّل الأمر الموضّح أعلاه
من المجلد الرئيسي وافتح العنوان المحلي في علامة تبويب واحدة.

جرّب الحجز
----------
اختر الخدمة والطبيب والموعد ثم أدخل الرمز 2468 أو ٢٤٦٨. افتح بوابة المريض
لتعديل الموعد أو إلغائه. تظهر الحجوزات الجديدة في قائمة مستقلة بالواجهات.
يمكنك البحث برقم المريض PT-1047 وتجربة إضافة مسودة في مساحة الطبيب،
أو تسجيل الحضور وتجربة تحديث فاتورة INV-5108 في مكتب الاستقبال.
لمسح التغييرات، اختر تسجيل الدخول ثم مسح بيانات التجربة.

حدود التجربة
------------
استخدم بيانات خيالية فقط. لا يوجد نظام دخول فعلي أو قاعدة بيانات طبية
أو إرسال رسائل أو حجز أو دفع حقيقي. لا تستخدم النموذج لاتخاذ قرار طبي.
تُحفظ الحجوزات والمدفوعات التجريبية وحالة الانتظار والتفضيلات في المتصفح.
تبقى المسودات والمحادثات وبيانات التسجيل داخل علامة التبويب الحالية.
تختفي معاينات الصور عند إعادة تحميل الصفحة. لا تتزامن البيانات بين الأجهزة.
تعتمد المواعيد الجديدة على تاريخ المتصفح وتستثني الجمعة. تعرض التقارير
والسجلات الأصلية بيانات ثابتة للتوضيح بتاريخ ٢٦ ديسمبر ٢٠٢٦.
