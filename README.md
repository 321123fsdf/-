# Project: Pestilence web service

The website and its Node.js/Express API live in this directory. The API stores board posts, password hashes, and login sessions in MariaDB.

## Local setup

1. Install Node.js 20 or newer and MariaDB.
2. From this directory, connect to MariaDB and apply `database/schema.sql`, `database/roblox-admin.sql`, then `database/roblox-community.sql`:

   ```powershell
   mariadb -u root -p
   ```

   Then run this at the MariaDB prompt:

   ```sql
   SOURCE database/schema.sql;
   SOURCE database/roblox-admin.sql;
   SOURCE database/roblox-community.sql;
   ```

<!-- 야이거안돼 -->
3. Copy `.env.example` to `.env`. For local development, set `DB_HOST` and leave `DB_HOST_MODE` empty. For a deployment, set `DB_HOST_MODE` to `public` or `private` and fill in the selected `DB_HOST_PUBLIC` or `DB_HOST_PRIVATE`. Set the database credentials and a random `SESSION_SECRET` of at least 32 characters. Generate the session secret with `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`. Keep `.env` private. `DB_HOST` remains supported when endpoint selection is not enabled.
4. Install dependencies and start the website:

   ```powershell
   npm install
   npm start
   ```

5. Open `http://localhost:3000`. To provision an account, run `npm run create-user -- <username>` and enter its password at the hidden prompt.
6. On the board page, select **Sign in** to open the login dialog. The existing keyboard unlock phrase also works. Logged-in users can manage ordinary website posts. Cross-posting announcements and moderating Roblox posts from the website require an admin account.

The phrase only opens the login dialog; it is visible in the client-side page and is not an authentication secret. The server verifies the account password and enforces login for all write operations.

## Website pages

- `index.html`: full-screen plaza background, trailer dialog, and recent community posts.
- `codex.html`: control-room background and a searchable location gallery. Location entries are maintained in `codex.js`.
- `board.html`: winter-village background, category filters, search within the loaded feed, sign-in, posts, and moderated comments.

The pages share `style.css` and the music player in `site.js`. Music selection and playback position carry between pages using local storage. Browsers may require pressing Play again after navigation. The original screenshot files in `images/` are used directly; the page background blur is applied with CSS.

Deploy the three HTML files, `style.css`, `site.js`, `home.js`, `codex.js`, `board-ui.js`, and `images/` with the updated `server.js`. Keep the existing `mp3/` files. Restart the Express service so the new Codex and JavaScript routes are available. This design change requires no database migration.

The hidden video pages also require `section.html`, `saveus.html`, `media-page.css`, `media-page.js`, and `videos/`. `section.html` plays `circle.mp4`. `saveus.html` plays the browser-compatible `saveme.mp4` copy of `saveme.mov`; keep both files. The MP4 contains the original H.264 video and AAC audio without re-encoding. These pages display only the video and attempt autoplay with sound. If the browser blocks audible autoplay, clicking the page or pressing a key retries playback. These pages also work when opened directly from disk.

## AWS deployment

<!-- 야이거안돼 -->
Apply the three schema files in the local setup section against RDS, then configure the environment variables from `.env.example` on EC2. Create a dedicated application login with `SELECT`, `INSERT`, `UPDATE`, and `DELETE` on `main.*`. Set `DB_HOST_MODE=private` for EC2-to-RDS traffic in the same VPC, enable `DB_SSL`, and set `NODE_ENV=production`. Set `TRUST_PROXY=true` with the existing trusted Caddy reverse proxy. Restrict RDS inbound access to the EC2 security group and keep public access disabled. Use `DB_HOST_MODE=public` only for deployments that intentionally require the public endpoint and have appropriate network restrictions.

## Deploy the Roblox Admin Console

### Password admin login (default; no Roblox verification needed)

Deploy `server.js`, `admin-access.js`, `roblox-admin.js`, `admin-login.html`,
`admin-login.js`, `admin.html`, and `admin.css` together. Keep the existing
`roblox-oauth.js` file installed (OAuth remains optional). In the real EC2 `.env`:

```dotenv
ADMIN_AUTH_MODE=password
ADMIN_USERNAMES='["YOUR_EXISTING_WEBSITE_USERNAME"]'
ADMIN_ROBLOX_USER_IDS='{"YOUR_EXISTING_WEBSITE_USERNAME":"YOUR_ROBLOX_USER_ID"}'
```

The Roblox ID mapping is optional for server-only commands. It is **required for
text-filtering commands** (`m`, `sm`, `notify`, etc.), `me`, and in-game menus.
The mapped Roblox account must be online in the selected server. These commands
use that real Player as their sender; the bridge never substitutes a recipient,
fabricates a Player, or disables filtering. Without an online mapped account,
sender-dependent commands are rejected with setup instructions. Other commands
can run as the server: use player names, `id-USER_ID`, or `all` as targets. Scripts
still work; their `player` global is nil without an online mapped player. This
mapping is configured by the server operator and is not Roblox OAuth verification.

For example, if your website login is `admin` and your Roblox User ID is
`3143445861`, set `ADMIN_ROBLOX_USER_IDS='{"admin":"3143445861"}'` in the real EC2
`.env`, restart `pestilence`, and join the selected game server with that account.
Do not put another player's ID here. Updating `.env.example` alone has no effect.

Restart the website with `sudo systemctl restart pestilence`. Open `/admin/login`
and enter the existing website username and password. Only accounts listed in
`ADMIN_USERNAMES` can enter the admin console. Existing database migrations and
game bridge configuration still apply. No new migration is required for this
login change. OAuth credentials can remain unset in password mode.

The OAuth setup instructions below are only needed if you later explicitly set
`ADMIN_AUTH_MODE=roblox`.

### Full command and script console update

Apply `database/roblox-console-execution.sql` after the existing migrations before
starting this version of the website. Deploy the updated `roblox-admin.js`,
`admin.html`, `admin.js`, and `admin.css`. Install the updated
`roblox/AWSConsole/Core.luau` and `Server-AWSConsole.luau` sources in the matching
Studio modules, keeping the existing Config values, then publish and join a new
server. Protocol 4 is required for the two new execution actions; older bridges
continue receiving the original shortcuts only.

Enter full Adonis commands such as `:givescrap all 100`, `:time 12`, or
`:setstat id-123456789 MeleeDamage 25`. A missing prefix uses the configured admin
prefix. Each submission executes one registered command through Adonis's argument
parser and command function. Any registered command can be invoked. Commands that
need a player, including native menus and `me`, require the signed-in Roblox
account to be present in the selected server. Menus appear in that player's game.
The external website admin session authorizes execution, regardless of the
player's in-game admin rank. Commands still enforce their own preconditions.

Use **Server script** for server-side code. It exposes `game`, `workspace`, `_G`,
`server` (Adonis), `service`, and `player` (the signed-in account's player when
online). `print` and `warn` flow into server output; returned values and errors
appear in history. Native Luau compilation is used if LoadStringEnabled is
already enabled. Otherwise the existing Adonis Lua compiler is used, so scripts
must use Lua-compatible syntax. This integration does not change that setting.

Yielding executions are cancelled after 15 seconds while the bridge continues
heartbeats and output delivery. Cancellation does not undo changes already made
or cancel child tasks spawned by the script. A non-yielding infinite loop can
still stall the game server; use yielding loops. History records the submitting
website account and exact source. Existing admin OAuth checks, bridge credentials,
expiry, receipts, and duplicate-request protection remain in effect. Apply your
planned IP restriction to the browser admin routes at the reverse proxy; Roblox
servers still need access to `/bridge/*` from their own addresses.

1. Upload `server.js`, `roblox-admin.js`, `roblox-oauth.js`, `shared-board.js`, `board.html`, `admin.html`, `admin.js`, `admin-login.html`, `admin-login.js`, and `admin.css` to the app directory on EC2. For a first deployment, apply `database/roblox-admin.sql` and then `database/roblox-community.sql` with the RDS administrator account.
2. In [Creator Hub credentials](https://create.roblox.com/dashboard/credentials), register an OAuth 2.0 app for the website, enable the `openid` scope, and add the exact public callback URL `https://YOUR_EC2_HOST/admin/auth/roblox/callback`. Use the same HTTPS origin that serves the website. If Roblox rejects an IP callback, use your HTTPS hostname in both Creator Hub and the EC2 configuration.
3. Set the following variables in the EC2 `.env`. Replace the sample Roblox user ID and website username with the actual values. A mapped website username must exist in MariaDB and appear in `ADMIN_USERNAMES`. List only the place IDs where you install the bridge plugin.

   ```dotenv
   ADMIN_USERNAMES='["YOUR_WEBSITE_USERNAME"]'
   ROBLOX_OAUTH_CLIENT_ID=YOUR_OAUTH_CLIENT_ID
   ROBLOX_OAUTH_CLIENT_SECRET=YOUR_OAUTH_CLIENT_SECRET
   ROBLOX_OAUTH_REDIRECT_URI=https://YOUR_EC2_HOST/admin/auth/roblox/callback
   ROBLOX_OAUTH_ADMIN_ACCOUNTS='{"123456789":"YOUR_WEBSITE_USERNAME"}'
   ROBLOX_BRIDGE_TOKEN=YOUR_RANDOM_BRIDGE_TOKEN
   ROBLOX_PLACE_IDS=111712195411012,121100867311218
   TRUST_PROXY=true
   ```

   Keep the OAuth client secret on EC2. The game-server bridge uses its own token, which you can generate with `node-24 -e 'console.log(require("node:crypto").randomBytes(48).toString("base64url"))'`. Restart Express with `sudo systemctl restart pestilence`. Open `https://YOUR_EC2_HOST/admin` and choose **Continue with Roblox**. Admin sessions expire after one hour. If OAuth configuration is missing or invalid, the console stays locked. Users can still sign in to the regular board with their website passwords.

4. In Creator Hub, create an experience secret named `ProjectAdminBridge` with the same bridge token. Set its domain to the exact host in the bridge URL. Keep the token in the Roblox secrets store and the EC2 environment. Enable **Allow HTTP Requests** for the experience.
<!-- 야이거안돼 -->
5. In Studio, replace the sources of the existing Adonis `Server-AWSConsole` ModuleScript and its `Core` and `Config` child modules with the files under `roblox/AWSConsole`. In `Config`, set `Endpoint` to the public HTTPS base URL (for example, `https://YOUR_EC2_HOST`, with no path or trailing slash) and set `Enabled = true`. Publish to the place you intend to test. For the lobby, repeat these module changes in that place if it should appear in the browser.
6. Join a newly started published server. At `/admin`, select the server and check its roster and output. Run `status` and look for **COMPLETED**. The console supports `-kick USER_ID`, `-respawn USER_ID`, `-heal USER_ID`, `-freeze USER_ID`, and `-thaw USER_ID` through Adonis. Clicking a player fills in their User ID. **DISPATCHED** means Adonis accepted the invocation. Check the game or server output to confirm the effect. The Roblox module captures server output unless `CaptureOutput = false` in its config. Output is admin-only and retained for one day.

The browser shows servers that checked in within 60 seconds. Commands expire if they have not been picked up in 45 seconds. A claimed command with a missing result is displayed as **UNKNOWN** after 60 seconds. The command history records the issuing website account and the result.

## Deploy the shared board and dialogue

### Categories, comments, and in-game editing update

Apply `database/post-categories-comments.sql` **after** the existing community
migration, before restarting the updated backend. At your TLS-enabled MariaDB
prompt (already connected to RDS), use the path on EC2:

```sql
SOURCE /path/to/your/app/database/post-categories-comments.sql;
```

Deploy these website files together: `server.js`, `shared-board.js`,
`post-board.js`, `web-board-router.js`, and `board.html`. Then restart the
`pestilence` service. No new environment variables or OAuth setup are needed.
Do not publish the new game scripts until the migration and backend are deployed.

The matching Studio update consists of `ServerStorage.PostStore`, its new
`Policy` child ModuleScript (`PostPolicy.luau`), `ServerScriptService.PostBoardService`,
`StarterGui.Class.MenuClient.PostsTab`, and the existing Adonis
`Server-AWSConsole` plugin. Keep that plugin's Config and Core child modules and
their existing settings. Its server-only permission hook checks the player's
Adonis Admins rank or higher; it works even when external-console polling is off.
Publish the updated place and use a new server after the website is ready.

Both boards offer Announcement (red), Off Topic (white), Question/Help (orange),
and Information (purple). Only admins can select Announcement. Only new
Announcements notify players; edits and comments do not notify. Existing web
developer announcements are migrated to Announcement, and existing game posts
default to Off Topic. Ordinary website posts remain website-only as before.

Game authors can edit their own posts. Create, edit, and comment all require
the server-reported Roblox `Player.AgeChecked == AgeCheckStatus.Checked` state.
Use **VERIFY AGE** to open Roblox's age-check prompt and refresh afterward.
Account age, client claims, phone verification and `IsVerified()` are not used
as substitutes. If the API cannot report the state, submissions fail closed;
reading remains available. No Studio bypass is enabled.

All game submissions are Roblox broadcast-filtered before saving or displaying;
filtering failure publishes nothing. Game comments appear on both boards.
Posts, edits and comments share a durable one-minute author cooldown across game
servers. HTTP retries use receipts to prevent duplicate publication.

Website comments are **premoderated and website-only**. Roblox filtering requires
the actual author to be online in the current game server, and website password
accounts currently have no linked Roblox identity. Unreviewed comments are visible
only to their author and website admins. Admins open the post's Comments section
to Approve or Remove a submission. Approval does not falsely mark it Roblox-filtered
and does not relay it into the game. All website comment content is rendered as
plain text, never HTML. Moderation is a human review process, not an automated
Roblox profanity filter. To support cross-platform web-authored comments later,
add a verified account-linking/filtering workflow first.

Verification: `npm run test:posts` runs isolated API/ownership/moderation tests;
`npm run test:console` protects the existing console. `PostBoard.spec.luau` tests
game policy, fail-closed filtering, permissions, shared cooldowns and UI creation
against mocked services. These do not replace a live RDS integration playtest.

After applying the community migration and starting Express, replace these existing Studio scripts from the matching files in `roblox/PostBoard`:

| Studio script | File |
| --- | --- |
| `ServerStorage.PostStore` | `PostStore.luau` |
| `ServerScriptService.PostBoardService` | `PostBoardService.luau` |
| `StarterGui.Class.MenuClient.PostsTab` | `PostsTab.luau` |

`PostStore` uses the same server-side `ProjectAdminBridge` secret. Its default base URL points to the existing EC2 Elastic IP. If the bridge uses a hostname, set the `Endpoint` string attribute on the `PostStore` ModuleScript to the same HTTPS base URL. Keep the existing dialogue scripts in place.

Publish the place and join a new Roblox server. Create a post in-game and refresh the website board to verify it appears. Create a developer announcement from an admin website account with **Roblox에도 공식 공지로 게시** checked. Refresh the in-game board to see it. Players in a running server receive dialogue such as `New post arrived "Patch Notes"` on the next board poll. A server's first successful poll establishes the baseline so existing posts do not generate startup notices.

Ordinary website posts remain visible on the website. Admins can edit existing website posts and explicitly publish them as developer announcements. In-game posts pass through Roblox text filtering and share a one-minute posting limit across game servers. Previously in-memory Roblox posts were local to their original server, and there is no database history to import for them.
