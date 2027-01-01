# Setting up the Rusty Build It website

How to run the website on your computer, then host your own copy on [Railway](https://railway.com).
For the Minecraft mod, see [mod/README.md](mod/README.md).

Railway's dashboard and prices change. This was checked against its docs in December 2026; if a
button isn't where this says, the linked Railway page is right.

## What you'll have

| Part | What it does | Needed? |
| --- | --- | --- |
| **Web service** | One Node server: the site and its `/api` | Yes |
| **Postgres** | Accounts, each user's cloud library, daily AI limits | For sign-in and AI |
| **Anthropic API key** | Fill → AI, where Claude designs builds | For AI only |
| **Site passcode** | One shared code visitors enter before they see anything | Yes, when hosted |

Without Postgres and a key, exploring worlds, building and the library in the browser all still
work. A hosted site needs **both** for AI, because designs require a signed-in user.

Worlds are opened in the visitor's browser and never uploaded.

## 1. Run it on your computer

You need [Node.js](https://nodejs.org) 22 or later, Git, and access to the GitHub repo.

```bash
git clone https://github.com/svdropout/rusty-build-it.git
cd rusty-build-it
npm install
npm run dev
```

Open http://localhost:5178 and open a world. No settings are needed for this, and there's no
passcode with `npm run dev`.

To try AI designs locally, copy the settings template, then add your key to `.env.local`:

```bash
cp .env.example .env.local
```

Restart `npm run dev` afterwards. More help is in [web/API-KEY.md](web/API-KEY.md). To try
accounts locally, also set `DATABASE_URL` to a Postgres database of your own.

Before deploying, check that the tests and the production build pass:

```bash
npm test
npm run build
```

## 2. Create the Railway project

You need a Railway account linked to a GitHub account that can access the repo. To host your own
version, fork the repo or push it to a repo of yours first.

1. In the [Railway dashboard](https://railway.com/dashboard), click **New Project** → **GitHub repo**.
2. Pick the repo. If it isn't listed, give Railway's GitHub app access to it.
3. Choose **Deploy Now**.

Railway installs, builds (`npm run build`) and starts (`npm start`) the site by itself, using the
`package.json` at the top of the repo. Under the service's **Settings**, check:

| Setting | Value |
| --- | --- |
| Root directory | Leave empty. Not `web`: the build also needs `shared/` and the top `package.json` |
| Branch | `main`, or whichever branch should go live |
| Build and start commands | Leave empty |
| Healthcheck | HTTP, path `/api/status` (recommended: a build that won't start never replaces the working one) |

Don't set `PORT`. Railway provides it and the server reads it.

This guide calls the service `web`; rename it in its settings if you like.

## 3. Set the site passcode

A hosted site stays locked for everyone until it has a passcode.

1. Open the **web** service → **Variables** → **New Variable**, and add `SITE_PASSCODE` with a
   passcode of your choice. Spaces inside it count; spaces around it don't.
2. Deploy the staged change.

Visitors enter it once each time they open their browser, and again after 24 hours. Signed-in users
need it too. It keeps passers-by out, but it's one shared code, so don't treat it as strong
security. To change it, edit the variable and deploy: everyone then has to enter the new one.

## 4. Add the database

1. On the project canvas, click **+ New** and add **PostgreSQL**.
2. Open the **web** service → **Variables** → **New Variable**:

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |

   Type it exactly like that. It's a reference that Railway fills in, so you never copy the
   password. If your database service isn't called `Postgres`, use its name instead.
3. Deploy the staged change.

The server creates its tables when it starts. There's nothing to run by hand.

Leave the database private, which is the default. The site reaches it over Railway's private
network.

## 5. Add the Anthropic API key

Skip this if you don't want AI designs.

1. In the [Claude Console](https://platform.claude.com), create a key just for this site, and set
   a **monthly spend limit**. Every design is billed to this key.
2. In Railway, open the **web** service → **Variables** and add `ANTHROPIC_API_KEY` with the key.
3. Deploy the staged change.
4. Recommended: open the variable's **⋮** menu and choose **Seal**, so nobody can read the key
   back. You can still replace it, but sealing can't be undone.

Each signed-in user gets 20 designs a day (`DAILY_DESIGNS` in `web/server/designHandler.ts`).
**Anyone with the site passcode can create an account**, so the spend limit is what caps your bill.

## 6. Get a web address

In the **web** service, open **Settings → Networking** and click **Generate Domain**. Railway sets
up HTTPS. You can add
[your own domain](https://docs.railway.com/networking/domains/working-with-domains) there too.

## 7. Check it works

Open `https://<your-domain>/api/status`, the one address that needs no passcode. With a key set, it shows:

```json
{"designer":true,"keyConfigured":true,"model":"claude-opus-5-5","signInRequired":true}
```

Then, on the site:

1. Enter the passcode, then open a world. Chrome and Edge can save changes back into the world folder; other browsers
   download them as a zip.
2. Create an account. If that works, the database is connected.
3. Save something to the Library and reload the page. It should still be there.
4. On the Build tab, select an area and try **Fill → AI**. This is a real, billed request.

## Settings

Set these in Railway's **Variables**, or in `.env.local` on your computer.

| Name | What | Secret? |
| --- | --- | --- |
| `SITE_PASSCODE` | The code visitors enter. Hosted server only (`npm start`, not `npm run dev`) | Share it only with visitors |
| `ANTHROPIC_API_KEY` | Pays for AI designs. Only the server uses it | **Yes** |
| `DATABASE_URL` | Postgres connection | **Yes** |
| `PG_POOL_MAX` | Most database connections at once. Optional, 10 by default. Hosted server only | No |

**Keeping secrets safe**

- Never commit keys. `.env.local` is git-ignored; `.env.example` must only hold empty values.
- Never give a secret a name starting with `VITE_`. Vite can put those in the browser's code.
- If a key leaks, delete it in the Claude Console and add a new one in Railway. Removing it from
  the code isn't enough, because git keeps the history.

## Updating the site

Every push to the connected branch deploys. For a repo with both versions in it, that includes
changes only to the mod, unless you set
[watch paths](https://docs.railway.com/builds/build-configuration) such as `/web/**`, `/shared/**`,
`/package.json` and `/package-lock.json`.

**To undo a bad deploy:** web service → **Deployments** → **⋮** on the last good one → **Rollback**.
Railway keeps old builds for a limited time (72 hours on Hobby, 120 on Pro). After that, revert the
commit and push.

## A preview site (optional)

To try changes before they go live, make a second copy with its own database:

1. From the environment menu at the top of the project, choose **+ New Environment** →
   **Duplicate Environment**, and name it, e.g. `preview`.
2. In the new environment, set the **web** service's branch to your preview branch, e.g. `refactor`.
3. Check that `DATABASE_URL` is still `${{Postgres.DATABASE_URL}}`, so it uses this environment's
   own database. Check `SITE_PASSCODE` is set too. Sealed variables aren't copied: add
   `ANTHROPIC_API_KEY` again, ideally a separate key with a low limit.
4. Review and deploy the staged changes, then generate a domain.

Accounts and libraries aren't shared between the two.

## Backups and costs

- **Backups:** in the **Postgres** service's **Backups** tab, turn on a daily or weekly schedule.
  They're on by default only on Pro and Enterprise. Users can also save their own copy with
  **Export library**.
- **Railway:** Hobby is $5 a month and includes $5 of usage; Pro is $20 and includes $20. You pay
  for usage above that. See [pricing](https://docs.railway.com/pricing/plans).
- **A hard limit:** set one ($10 or more) on Railway's
  [usage page](https://docs.railway.com/pricing/cost-control). Reaching it takes the site offline
  until you raise it or the next billing cycle starts.
- **Anthropic:** billed separately, per design.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| The build can't find `shared/prompts`, or npm can't find its lock file | Clear the service's root directory. It must be the top of the repo |
| "The site hasn't been built" | The build was skipped. Clear any custom build command |
| "This site isn't open yet" | `SITE_PASSCODE` is missing from the **web** service, or the change wasn't deployed |
| "Too many wrong passcodes" | 20 wrong tries from one address. Wait 15 minutes |
| "The site needs its passcode again" | 24 hours are up, or the passcode changed. Enter it in a new tab, then carry on in the old one |
| "Accounts aren't set up on this server" | `DATABASE_URL` is missing from the **web** service, or the change wasn't deployed |
| "The account database isn't reachable right now" | Check Postgres is running and the name in `${{Postgres.DATABASE_URL}}` matches it. The web service's logs show the reason |
| "Opus designs are turned off: accounts aren't set up" | AI needs the database too: do step 4 |
| `keyConfigured` is `false`, or a note asks for a key | `ANTHROPIC_API_KEY` is missing from the **web** service, or the change wasn't deployed |
| "The Anthropic API key was rejected" | The key is wrong or deleted. Make a new one |
| "Requests must come from this site" | A proxy in front of Railway is changing the host name. Point the domain straight at Railway |
| Pushing doesn't deploy | Check the branch, and Railway's [autodeploy requirements](https://docs.railway.com/deployments/github-autodeploys) |

The server only needs Node 22 and Postgres, so other hosts work too: run `npm install`,
`npm run build` and `npm start` with the same settings. Put it behind HTTPS, with a proxy that
keeps the original host name.
