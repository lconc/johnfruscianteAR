# John Frusciante AR (Book AR)

Point your phone at a page of the book. When the page is recognized:

- **audio** linked to that page plays while the page is in view
- **video** linked to that page plays right on top of the page and follows it

The **admin** (`/admin`) lets you upload page images and connect each one to an audio or video file.

- Image tracking runs in the phone's browser with [MindAR](https://github.com/hiukim/mind-ar-js) + three.js. No app install.
- Hosting: a static site on **Cloudflare Workers** (no server code).
- Data: **Supabase**, in the shared project "apps". Everything is prefixed so it can't clash with the other apps:
  table `bookar_targets` (pages + media), table `bookar_app_state` (the published tracker), table `bookar_admins`,
  storage bucket `book-ar` (images, media, `.mind` file). Admin login uses the project's Supabase Auth users.

## Setup

### 1. Supabase (existing project "apps")

1. Open the **apps** project at [supabase.com/dashboard](https://supabase.com/dashboard).
2. **SQL Editor → New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql), click **Run**.
   It only adds new `bookar_` tables, a `book-ar` bucket and their security rules: everyone can view, only Book AR
   admins can change. It doesn't touch the other apps' tables, users or settings.
3. Make yourself a Book AR admin. If you already have a user in this project (from another app), use that email.
   If not, add one first under **Authentication → Users → Add user** (tick **Auto Confirm User**). Then in the SQL Editor:
   ```sql
   insert into public.bookar_admins (user_id) select id from auth.users where email = 'you@example.com';
   ```
   Other users of the project can sign in, but they can't change anything in Book AR.
4. **Storage → Settings**: check the global file size limit. On the free plan one file can be at most 50 MB,
   so compress long videos (720p H.264 MP4 is plenty for a page). This setting is shared with the other apps.
5. Copy the **Project URL** and the **publishable key** (Project Settings → API Keys; the older "anon public" key also works)
   into [`public/config.js`](public/config.js) and commit. Both are meant to be public. Never use the secret / service_role key.
   Your other apps probably already use these same two values.

Note: Supabase combines storage rules from all apps. If another app has a rule like "any signed-in user can upload
to any bucket", that also applies to `book-ar`. Rules that name their own bucket are fine.

### 2. Cloudflare

1. In the Cloudflare dashboard: **Workers & Pages → Create → Import a repository**, connect GitHub and pick this repo.
2. Leave the build command empty. The deploy command is `npx wrangler deploy` (the default). Click **Deploy**.
3. You get an address like `https://johnfrusciante-ar.<your-subdomain>.workers.dev`. Every push to `main` redeploys.
   You can add your own domain under the Worker's **Settings → Domains & Routes**.

### 3. Try it

1. On your computer open `https://…workers.dev/admin`, sign in, add a page image and its audio or video.
   The status bar shows when the tracker is built and published.
2. On your phone open `https://…workers.dev/`, tap **Start**, allow the camera, point it at the page.

Tips: flat, evenly lit photos or scans of the page work best. Pages with pictures and detail track much better
than pages that are mostly plain text.

## Local development

```bash
npx wrangler dev   # http://localhost:8787 (uses the Supabase project in public/config.js)
```

## Files

- `public/index.html`, `public/viewer.js` – phone viewer. Loads the `.mind` file, one anchor per page; on *found* plays
  the media (video is a plane exactly the page's size), on *lost* pauses it.
- `public/admin.html`, `public/admin.js` – admin. Builds the `.mind` tracker from all page images in the browser
  (MindAR compiler) and uploads it.
- `public/lib/data.js` – all Supabase calls.
- `supabase/schema.sql` – database, storage and security setup.
- `wrangler.jsonc` – Cloudflare config (serves `public/`).
