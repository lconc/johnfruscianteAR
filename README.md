# John Frusciante AR (Book AR)

Point your phone at a page of the book. When the page is recognized:

- **audio** linked to that page plays while the page is in view
- **video** linked to that page plays right on top of the page and follows it

The **admin** (`/admin`) lets you upload page images and connect each one to an audio or video file.

- Image tracking runs in the phone's browser with [MindAR](https://github.com/hiukim/mind-ar-js) + three.js. No app install.
- Hosting: a static site on **Cloudflare Workers** (no server code).
- Data: **Supabase**. Table `targets` (pages + media), table `app_state` (the published tracker), storage bucket
  `book-ar` (images, media, `.mind` file), Supabase Auth for the admin login.

## Setup

### 1. Supabase

1. Create a new project at [supabase.com/dashboard](https://supabase.com/dashboard).
2. **SQL Editor → New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql), click **Run**.
   It creates the tables, the `book-ar` storage bucket and the security rules: everyone can view, only admins can change.
3. **Authentication → Users → Add user → Create new user**: your email and a password, tick **Auto Confirm User**.
4. Back in **SQL Editor**, make that user an admin (put your email in):
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';
   ```
5. Optional but recommended: **Authentication → Sign In / Providers**, turn off **Allow new users to sign up**.
6. **Storage → Settings**: check the global file size limit. On the free plan one file can be at most 50 MB,
   so compress long videos (720p H.264 MP4 is plenty for a page).
7. Copy the **Project URL** and the **publishable key** (Project Settings → API Keys; the older "anon public" key also works)
   into [`public/config.js`](public/config.js) and commit. Both are meant to be public. Never use the secret / service_role key.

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
