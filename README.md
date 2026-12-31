# Invenio Maps

[![Version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FWezhawk%2FInvenio-Maps%2Fmain%2Fpackage.json&query=%24.version&label=version)](https://github.com/Wezhawk/Invenio-Maps/releases)

A static, GitHub Pages-ready panorama explorer. Visitors can browse public Areas and move between geotagged panorama spheres; admins sign in to create Areas and upload images. Supabase provides authentication, metadata, and public image storage.

## Supabase setup

1. Create a Supabase project.
2. In **SQL Editor**, run [`supabase/schema.sql`](./supabase/schema.sql). If you already have a project, rerun it to add the panorama pitch and area default-panorama columns.
3. In **Authentication → Users**, create an account for each admin. Self-service sign-up is not enabled.
4. Add each admin’s Auth user ID to the private allowlist. In SQL Editor, replace the UUID with the user’s ID from **Authentication → Users**:

   ```sql
   insert into public.admin_users (user_id)
   values ('00000000-0000-0000-0000-000000000000');
   ```

   Admin authorization is enforced by database and Storage row-level security policies; knowing the public browser key does not grant admin access.
5. Copy the project URL and publishable (or legacy `anon`) key from **Project Settings → API**. Never use a `service_role` key in this app.

## Run locally

```sh
npm install
copy .env.example .env
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env`, then run:

```sh
npm run dev
```

Open the printed local URL. Sign in through **Admin sign in**, create an Area, then select one or more JPEG or PNG panoramas to upload to it. The uploader reads GPS coordinates and DJI `GimbalYawDegree` / `FlightYawDegree` metadata for each image when present; review or enter values individually before uploading. Images should be equirectangular panorama spheres. The included `Panoramas` folder contains sample DJI JPEGs that can be selected in the upload dialog. When an authorized admin signs in, the app automatically creates low-resolution previews for existing panoramas that do not have one.

## GitHub Pages deployment

1. Push this project to GitHub.
2. In the repository’s **Settings → Secrets and variables → Actions**, add repository secrets:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
3. In **Settings → Pages**, select **GitHub Actions** as the build and deployment source.
4. Push to the `main` branch. [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) builds and deploys the site.

The app uses relative asset paths and does not require a custom domain. The public Supabase URL and anon/publishable key are embedded in the static build by design; access control must remain in the SQL policies. Restrict Supabase Auth redirect URLs to your local dev URL and deployed Pages URL.

## Offline use

Open the site while connected and choose **Save offline** to store the app, its area and panorama list, and every full-resolution panorama in that browser. The button shows download progress; keep the page open until it reports that the copy is saved. Browser storage can be substantial and may be cleared by browser settings or storage pressure. After saving, the site and panoramas can be reopened without a connection. The app can be installed from the browser’s install option where supported. The mini-map’s OpenStreetMap road tiles still require an internet connection.

## Releases

The version in `package.json` is the source of truth for the website footer and the GitHub version badge. Run `npm version patch` (or `minor` / `major`) to update it and create a matching `v` tag, then push with `git push --follow-tags`. The release workflow checks that the tag matches `package.json` and creates a GitHub Release with generated notes.

## Navigation

Use the arrow keys or on-screen arrow buttons to choose the nearest panorama in the requested direction relative to the current view. Drag (or swipe) to pull the panorama around; dragging right turns the view left. Scroll or pinch to zoom. The viewer keeps the same direction and tilt when moving between panoramas. It aligns the panorama using Photo Sphere pose metadata or DJI gimbal yaw and pitch, so the nadir appears at its correct world direction. Candidate locations are selected using their GPS bearing and distance within the current Area. Admins can choose a default panorama for an area; clicking the area opens it directly, while **List all** opens its panorama list.

Run `npm test` for navigation tests and `npm run build` for a production build.
