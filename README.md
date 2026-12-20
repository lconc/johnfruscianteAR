# Book AR

Point your phone at a page of a book. When the page is recognized:

- **audio** linked to that page plays while the page is in view
- **video** linked to that page is drawn right on top of the page and follows it

An **admin** page lets you upload page images and connect each one to an audio or video file.

Image tracking runs in the phone's browser with [MindAR](https://github.com/hiukim/mind-ar-js) + three.js. No app install needed.

## Run it

Requires Node 20+.

```bash
npm install --ignore-scripts     # --ignore-scripts skips an optional native build MindAR doesn't need in the browser
ADMIN_PASSWORD=choose-one npm run start:https
```

The server prints the addresses:

- viewer: `https://<your-computer-ip>:3000/` (open on the phone, same Wi‑Fi)
- admin: `https://localhost:3000/admin` (user name: anything, password: `ADMIN_PASSWORD`, default `admin`)

Phones only give camera access on **https**. `start:https` makes a self-signed certificate, so the phone shows a
security warning the first time. Tap "Advanced" → "Proceed" (Android) or "Show details" → "visit this website" (iPhone).
`npm start` runs plain http, which works for the admin and for testing the viewer on `localhost`.

## Using the admin

1. **Add a page**: upload a photo or scan of the page, give it a name, and pick an audio or video file.
2. Options per page: loop, restart from the beginning each time the page is found, and how the video fits the page
   (cover = fills the page and crops, fit inside, stretch).
3. After any change to pages or images, the admin rebuilds the tracker in your browser and publishes it
   (the status bar shows progress). Changing only media or options doesn't need a rebuild.

Tips for pages that track well: flat, evenly lit scans; pages with pictures and detail work much better than
plain text or large empty areas.

## How it works

- `server.js` – Express server. Saves everything in `data/` (`db.json` + `uploads/`).
- `public/admin.*` – admin UI. Uses the MindAR compiler in the browser to turn all page images into one `.mind` file.
- `public/viewer.js` – phone viewer. Loads the `.mind` file, adds one anchor per page, and on *found* plays the
  media (video is a three.js plane exactly the page's size), on *lost* pauses it.

## Settings (environment variables)

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | |
| `HTTPS` | off | `1` = self-signed https for local phone testing |
| `ADMIN_PASSWORD` | `admin` | protects `/admin` |
| `DATA_DIR` | `./data` | where pages and media are stored |

For a real deployment, put it behind a host that gives you https (and leave `HTTPS` off).

## Deploy

The repo has a `Dockerfile`, so any host that builds Docker images works. What the host needs:

- `ADMIN_PASSWORD` set (the server refuses to start in production without it)
- a **persistent volume mounted at `/data`**, otherwise uploaded pages and media are lost on every restart
- https (all the usual hosts give you this automatically)

On Railway: New project → Deploy from GitHub repo → pick this repo. Then add a Volume with mount path `/data`,
add the variable `ADMIN_PASSWORD`, and under Networking generate a public domain.
