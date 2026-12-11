# ⚓ Chanakya University — NCC Naval Wing Portal (Supabase edition)

Cadets sign up, log in, upload camp photos and report sheets, and edit their own profile.
The Associate NCC Officer (admin) marks parade attendance, reviews reports and manages cadets.
All data lives in **Supabase** (Auth + Postgres + Storage + Realtime).

## Project layout
```
index.html  style.css  server.js  Start_NCC_Cadets_Hub.bat  package.json
js/config.js   <- your Supabase URL + anon key (edit this)
images/ncc-logo.png  <- NCC emblem used in header, footer and login pages
js/data.js     <- static content (journey, awards list, ranks)
js/store.js    <- all Supabase calls
js/app.js      <- UI
supabase/schema.sql   <- run once in Supabase
```

> **Updating an existing project?** Re-run the whole `supabase/schema.sql` (it is safe to re-run). It adds the achievements and name/regimental-number change-request tables, cadet-leader attendance rights and the parade-dates function.

## 1. Create the Supabase project
1. https://supabase.com → **New project** (save the database password).
2. **SQL Editor → New query**, paste all of `supabase/schema.sql`, click **Run**.
   (Creates tables, security rules, storage buckets, realtime. Safe to re-run.)

## 2. Connect the app
**Project Settings → API** → copy **Project URL** and the **anon public** key into `js/config.js`:
```js
window.NCC_CONFIG = {
  SUPABASE_URL: "https://xxxxxxxx.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOi..."
};
```
Never put the `service_role` key in this file.

## 3. Auth settings (Authentication → ...)
* **URL Configuration**: Site URL = `http://localhost:3000` (add your live URL later under Redirect URLs).
  Needed for the email-confirmation and password-reset links.
* **Providers → Email**: for quick testing you can turn **Confirm email** off; leave it on in production.
* Password minimum is 6 characters (Supabase default).

## 4. Create the Officer (admin) account
1. **Authentication → Users → Add user → Create new user**: officer email + strong password, tick *Auto Confirm User*.
2. Run in the SQL Editor (edit the email):
```sql
update public.profiles
   set role = 'admin', name = 'Sub. Lt. Dr. Pradeep Kumar Sharma',
       regimental_no = 'CU-ANO-NAVY-01',
       rank = 'Associate NCC Officer (ANO)', division = 'Chanakya University Naval Wing HQ'
 where email = 'ano.navy@chanakyauniversity.edu.in';
```
The officer logs in with that email (or `CU-ANO-NAVY-01`) and sees the **Admin Portal**.

## 5. Run
Double-click `Start_NCC_Cadets_Hub.bat` (or `npm start`) → http://localhost:3000.
Serve it over http(s) (not by double-clicking index.html) so Supabase email links work.
To go live, upload the folder to any static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages)
and add that URL to Supabase **Redirect URLs**.

## What each role can do
| | Visitor | Cadet | Cadet leader (PO Cdt / Cadet Captain / Senior Cadet Captain) | Officer |
|---|---|---|---|---|
| Cadet directory, achievements, gallery | view | view | view | view |
| Post / delete gallery photos (Gallery page) | – | own | own | any |
| Submit camp report photo/file | – | yes (own, private) | yes | review / approve / request resubmission / delete |
| **Add Achievement** (award or camp) | – | submit → goes public after Officer approval | same | approve / reject |
| Edit email, phone, photo, bio, division, password | – | own profile | own profile | own profile |
| Change Full Name / Regimental No. | – | request → needs Officer approval | request | approves |
| Sign out | – | Profile page | Profile page | Profile page |
| Home: **My Attendance** (replaces Cadets Enrolled) | – | own days present / absent / % | same | – |
| Home: **Camps Attended** card | – | own count | own count | – |
| Home: **Official Parade Attendance** (days present, days absent, %) | – | – | – | yes |
| **Mark parade attendance** | – | – | yes (Mark Attendance page) | yes |
| Change ranks, commission cadets (completed NCC: login disabled, records kept), remove cadets, audit log | – | – | – | yes |

Attendance %: a *parade day* is any date on which attendance was recorded. A cadet's absent days are the parade days since they joined that they were not marked present.
Rank is assigned only by the Officer (it decides who may mark attendance), so cadets cannot edit it.

Rules are enforced by Postgres row-level security, not just by the UI.

## Notes
* Camp reports are private: a cadet sees only their own, the Officer sees all (so other cadets' dossiers don't list reports).
* Changing an email sends a confirmation link to the new address; the profile updates once it is confirmed.
* Forgot password emails a reset link; after opening it the app asks for a new password.
* Logging in by name or regimental number looks up the email through a database function (`get_login_email`).
  If you'd rather not allow that, make the login box email-only.
* Photos are resized in the browser (max 1600px) before upload. Limits: avatars 2 MB, gallery 8 MB, reports 10 MB.
* Awards and camps are added by cadets (**Add Achievement**) and approved by the Officer under **Admin Portal → Achievement Approvals**.
* **Commission** (Admin Portal → Cadet Management) marks a cadet as having completed NCC: they can no longer log in, but their camps and awards stay in the directory and totals. **Reinstate** reverses it. The *Year in NCC* column is set by the Officer from a **1st / 2nd / 3rd Year** dropdown (the database refuses anything above 3). Until the Officer sets it, it is counted automatically from the day the cadet joined and never goes past 3rd year.
* **Audit Log** shows the latest 5 records; **View All** at the bottom shows every record (up to the latest 2000) and **Show Latest 5** collapses it again.
