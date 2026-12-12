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

## Join NCC (public recruitment form)
**Admin Portal → Join NCC — Applications** has an **on/off switch**.
* **ON**: a *Join NCC* item appears in the sidebar menu and a button on the Home page. Anyone (no login needed) can apply with
  Name, Course, Specialization, Year (Semester), Phone, Email and *Why do you want to join NCC?*
* **OFF**: the item and button disappear, and the database itself refuses new applications.
* The Officer sees every application in the same section, can mark it *New / Contacted / Shortlisted / Rejected* or delete it.
  Applications are readable by the Officer only. One application per email address.

## OTP for phone number and email (Profile page)
On **Profile**, phone and email can no longer be typed in directly. **Add / Change** opens a box: enter the new value → an OTP is sent → enter it → saved.
The database blocks direct edits of phone (cadets cannot bypass the OTP by calling the API).
Supabase sends the codes, so two things must be switched on in the Supabase dashboard:

**Phone (SMS OTP)** — Authentication → Providers → **Phone**: enable it and connect an SMS provider
(Twilio, Twilio Verify, MessageBird, Vonage or TextLocal). SMS messages cost money, and for India most providers need DLT registration.
Providers that are not built in (MSG91, Fast2SMS…) can be connected with the **Send SMS hook** (Authentication → Hooks).
For testing, the Phone provider page has **Test phone numbers and OTPs** — fixed codes, no SMS sent.
Each phone number can belong to only one account.

**Email (OTP instead of a link)**
1. Authentication → Providers → Email → turn **Secure email change** OFF (otherwise a code is sent to the old *and* new address).
2. Authentication → Email Templates → **Change Email Address**: replace the body with, for example:
   ```html
   <h2>Verify your new email</h2>
   <p>Your NCC portal verification code is: <strong>{{ .Token }}</strong></p>
   ```
3. Use your own SMTP (Authentication → SMTP Settings) so emails are not rate-limited.

After updating, re-run `supabase/schema.sql` (safe to re-run) — it adds the phone-sync trigger, the Join NCC tables and the phone lock.

## Automatic emails to cadets
When the Officer changes something of a cadet, the cadet gets an automatic email that starts with their **name and Regimental Number** and explains what was done.

| Officer action | Email sent |
|---|---|
| Changes rank | "Your rank has been updated" (old → new) |
| Sets Year in NCC | "Your Year in NCC has been updated" |
| Edits awards | "Your awards record has been updated" |
| Commissions / reinstates | "You have completed NCC" / "Your account has been reinstated" |
| Removes the cadet | "Your NCC cadet account has been removed" |
| Approves / asks to resubmit a camp report | "Your camp report has been approved" / "Resubmission requested" (with the Officer's remark) |
| Deletes a camp report or gallery photo | "…was removed" |
| Approves / rejects an achievement | "Your achievement was approved / not approved" |
| Approves / rejects a Name or Regimental No. change | "Your … change request was approved / rejected" |

Not emailed (to avoid flooding inboxes): daily attendance marks, and Join NCC applicants (they are not cadets yet).
Several changes made in one edit are combined into one email. Nothing is sent for a cadet's own actions.

How it works: the database queues each email in the `email_outbox` table (so nothing is missed), and a small Supabase **Edge Function** sends it.

**One-time setup**
1. Re-run `supabase/schema.sql` (adds the outbox table and the triggers).
2. Pick an email service (both have a free plan):
   * **Brevo** — easiest for a university: verify a single sender address, no domain needed (about 300 mails/day free).
   * **Resend** — needs a verified domain to email anyone other than yourself (100 mails/day free).
3. **Edge Functions → Deploy a new function → via Editor**: name it exactly `send-cadet-email`, paste the contents of
   `supabase/functions/send-cadet-email/index.ts`, and turn **Verify JWT** OFF. (CLI: `supabase functions deploy send-cadet-email --no-verify-jwt`.)
4. **Edge Functions → Secrets**, add:
   * `WEBHOOK_SECRET` — any long random text
   * `EMAIL_FROM` — e.g. `CU NCC Naval Wing <ncc@yourdomain.in>` (Brevo: your verified sender address)
   * `RESEND_API_KEY` (Resend) **or** `BREVO_API_KEY` + `EMAIL_PROVIDER` = `brevo` (Brevo)
   * `SITE_URL` — optional, adds an "Open the portal" button to the mail
5. **Integrations → Database Webhooks → Create a new hook**: table `email_outbox`, event **Insert**, type *Supabase Edge Function* (or HTTP POST to
   `https://<project-ref>.supabase.co/functions/v1/send-cadet-email`), and add the HTTP header `x-webhook-secret` with the same value as `WEBHOOK_SECRET`.

**Check it**: change a cadet's rank, then open **Table Editor → email_outbox**. Each row shows `sent`, `pending` or `failed` (with the reason in `error`).
To resend pending/failed mails, call the function with the secret header and an empty JSON body (`{}`).

## Officer: full cadet profile (click photo / name)
In the Admin Portal (Cadet Management, Attendance roster, Camp Reports, Achievement Approvals, Change Requests, Audit Log) and on the Home attendance table,
each cadet's **photo and name are clickable** for the Officer. It opens the cadet's dossier with an **Officer View** panel showing everything in the profile —
email, phone, school/department, division, rank, blood group, Year in NCC, status, registration date, attendance, camp reports — plus account details from the
database: last login, email / phone verified, achievements, photos uploaded and the 5 most recent activities.
The private part comes from the `admin_cadet_details` database function, which only the Officer can run (re-run `supabase/schema.sql` to add it).
Other users never see these details: for cadets the names stay plain text.

## Notes
* Camp reports are private: a cadet sees only their own, the Officer sees all (so other cadets' dossiers don't list reports).
* Changing an email or phone number needs an OTP (see above); no confirmation link is used.
* Forgot password emails a reset link; after opening it the app asks for a new password.
* Logging in by name or regimental number looks up the email through a database function (`get_login_email`).
  If you'd rather not allow that, make the login box email-only.
* Photos are resized in the browser (max 1600px) before upload. Limits: avatars 2 MB, gallery 8 MB, reports 10 MB.
* Awards and camps are added by cadets (**Add Achievement**) and approved by the Officer under **Admin Portal → Achievement Approvals**.
* **Commission** (Admin Portal → Cadet Management) marks a cadet as having completed NCC: they can no longer log in, but their camps and awards stay in the directory and totals. **Reinstate** reverses it. The *Year in NCC* column is set by the Officer from a **1st / 2nd / 3rd Year** dropdown (the database refuses anything above 3). Until the Officer sets it, it is counted automatically from the day the cadet joined and never goes past 3rd year.
* **Audit Log** shows the latest 5 records; **View All** at the bottom shows every record (up to the latest 2000) and **Show Latest 5** collapses it again.
