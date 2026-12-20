# NiamChat
 
Real-time chat on plain HTML/CSS/JS with a Supabase backend (Postgres, Realtime, Row Level Security, RPC functions).
 
```
niamchat/
├── index.html
├── css/styles.css
├── js/config.js        ← put your Supabase URL + anon key here
├── js/app.js
└── supabase/schema.sql ← run once in the Supabase SQL editor
```
 
## Setup, step by step
 
### 1. Create the project
1. Go to https://supabase.com → **New project**. Pick a name, a strong database password and a region.
2. Wait until the project finishes provisioning.
 
### 2. Run the schema
1. Open **SQL Editor → New query**.
2. Paste the entire contents of `supabase/schema.sql` and press **Run**.
3. It should finish with "Success". It creates the tables, indexes, RLS policies, triggers, RPC functions and the realtime publication.
   If you ever need to start over, drop the schema objects (or create a fresh project) and run it again.
 
### 3. Enable anonymous sign-ins
NiamChat gives each browser a Supabase Auth identity (`auth.uid()`) so RLS can tell users apart.
**Authentication → Providers → Anonymous Sign-Ins → enable**.
Also turn on **CAPTCHA protection** (Authentication → Attack Protection) if you deploy publicly; the client would then need to pass the captcha token to `signInAnonymously`.
 
### 4. Set the owner passphrase (required)
The `Doneman123` username alone is NOT enough to become Owner. The server demands a secret passphrase.
In the SQL editor run (change the text!):
 
```sql
insert into public.app_secrets(key, value)
values ('owner_hash', extensions.crypt('PUT-A-LONG-UNIQUE-PASSPHRASE-HERE', extensions.gen_salt('bf')))
on conflict (key) do update set value = excluded.value;
```
Only the bcrypt hash is stored. Use 4+ random words. To change it later, run the same statement again.
 
### 5. Verify Realtime
**Database → Replication** (or Publications) → `supabase_realtime` should list: `messages, profiles, rooms, polls, poll_votes, contact_messages, notices, reports`. The schema adds them automatically.
 
### 6. Schedule expiry (recommended)
Enable **Database → Extensions → pg_cron**, then run:
 
```sql
select cron.schedule('niamchat-expire', '* * * * *', $$ select public.expire_state() $$);
```
Even without cron, expiry is enforced on every read (effective rank, mute and ban are computed from timestamps) and in `get_me()`.
 
### 7. Configure the frontend
Dashboard → **Project Settings → API**. Copy the **Project URL** and the **anon public** key into `js/config.js`.
Never use the `service_role` key in the browser.
 
### 8. Run it
```bash
cd niamchat
python3 -m http.server 8080      # or: npx serve
```
Open http://localhost:8080. To deploy, upload the folder to Netlify, Vercel, Cloudflare Pages or GitHub Pages.
 
### 9. Become the Owner
On the start screen type `Doneman123` → a passphrase field appears → enter the passphrase from step 4. The account displays as **Niam | Owner**. On another device repeat this; the Owner role moves to that device (the old device loses it).
 
## How permissions are enforced
* Clients can only **SELECT** (through RLS). There are no insert/update/delete policies, so every write goes through `SECURITY DEFINER` RPCs that re-check rank, bans, mutes, locks, slow mode and blocked words on the server.
* Rank order is enforced in `_can_mod`: staff cannot moderate equal or higher ranks. Mute limits (Admin 5 min, Creator 12 h, Owner unlimited), ban reasons (required) and Owner-only actions are checked in SQL.
* **One Owner only:** a unique partial index plus a trigger block any other row from ever holding `rank = 'owner'`; the only code path that sets it is `join_chat()` after a bcrypt passphrase check. Usernames are normalised (`i/1/l`, `o/0`, `rn/m`…) and anything resembling `niam`, `doneman`, `owner`, `admin`, `creator`, `staff`, `moderator` or `system` is rejected, so look-alikes cannot be registered.
* Expiry: `eff_rank()`, `is_banned()` and mute checks compare against `now()` on every call; `expire_state()` (cron + `get_me()`) tidies the rows and writes a log entry when a temporary rank ends.
* Ban screens: `get_me()` returns `banned`; the client also listens to realtime changes on its own profile row and re-checks when a timer ends. Banned users are blocked from every table by RLS (they can only use Contact Niam to appeal).
 
## Design notes and decisions
* **Rooms:** Public Chat (everyone), Admin Chat (Owner + Creator + Admin), Creator Chat (Owner + Creator).
* **Accounts:** non-owner accounts are anonymous sessions tied to the browser. Clearing site data or switching devices loses the account. To make accounts recoverable, add email/magic-link login and call `supabase.auth.updateUser({ email })` to convert the anonymous user.
* Deleted/purged messages are copied to `deleted_messages` (Owner can see them in a user's profile) and removed from `messages`.
* The Owner's real username is never exposed: `public_profiles` shows the Owner as `Niam`.
 
## Recommended hardening
1. **Use a long passphrase** (done in step 4). Optionally also require an Owner email: switch the Owner to real Supabase Auth (email + password + MFA) and replace the passphrase check in `join_chat()` with `auth.jwt()->>'email' = 'you@example.com'`.
2. Enable CAPTCHA and rate limits in Supabase Auth settings.
3. Add a rate limit for message sending (slow mode is per room; a global per-user throttle can be added inside `send_message`).
4. The `public_profiles` view runs with owner rights by design (it exposes only safe columns). Supabase's linter will flag it; that's expected.
5. Keep the `service_role` key private and rotate keys if the passphrase leaks.
 
## Not included (by design)
Anti-spam, anti-raid, max-length settings, image/link toggles, kick and scheduled announcements were removed in your spec. Message reactions/replies columns exist (`reply_to`) but the UI for them is not built yet.

ALSO PLEASE CREDIT ME  AT NIAMNANGALIA1234@GMAIL.COM
 
