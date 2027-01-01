# Adding your Anthropic API key

The **Fill → Opus 5.5** feature (Build tab) calls Claude Opus 5.5 to design structures.
It needs an Anthropic API key. The key stays on the server: the server reads it and makes the
API calls, so it is never sent to the browser.

- **Hosted site (Railway):** add `ANTHROPIC_API_KEY` to the web service's **Variables** in the
  Railway dashboard. Railway redeploys the service with it.
- **On your computer:** follow the steps below.

## 1. Create `.env.local`

In the project folder (`~/rusty-build-it`), create a file named `.env.local` containing one line:

```
ANTHROPIC_API_KEY=sk-ant-your-key-here
```

Replace `sk-ant-your-key-here` with your key. Leave out quotes and spaces around the `=`.

To create it from the terminal (paste your key in place of the placeholder):

```bash
cd ~/rusty-build-it
echo 'ANTHROPIC_API_KEY=sk-ant-your-key-here' > .env.local
```

Or open the folder in a text editor and save a new file named exactly `.env.local`. Some editors
add `.txt`; make sure they don't.

## 2. Restart the dev server

The key is read when the server starts. If `npm run dev` is already running, stop it with
**Ctrl+C**, then start it again:

```bash
npm run dev
```

## 3. Check it worked

1. Open http://localhost:5178 and load a world.
2. Go to the **Build** tab and open **Fill → Opus 5.5** (select something first).
3. The yellow note asking for `ANTHROPIC_API_KEY` should be gone.

You can also open http://localhost:5178/api/status. It should show `"keyConfigured": true`.

Then try a build: select a Rectangle on the ground (anchor "floor"), open **Fill → Opus 5.5**, choose **House**, and press
**Design & fill**. Designing takes a minute or two. The panel shows progress while Opus works.

## Keeping the key safe

- `.env.local` is listed in `.gitignore`, so it won't be committed to git.
- Don't put the key in any file under `src/`, and don't rename it to start with `VITE_`.
  Vite sends `VITE_` variables to the browser.
- To change or remove the key, edit or delete `.env.local` and restart `npm run dev`.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| The yellow "Add ANTHROPIC_API_KEY" note is still there | The server didn't pick up the file. Check that the file is named exactly `.env.local`, is in `~/rusty-build-it` (next to `package.json`), and that you restarted `npm run dev`. |
| "The Anthropic API key was rejected" | The key is wrong or was revoked. Copy it again from the Anthropic Console (console.anthropic.com → API Keys). |
| "Rate limited by the Anthropic API" | Wait a minute and try again. |
| "Opus designs aren't set up on this site yet" | The hosted server has no key. Add `ANTHROPIC_API_KEY` to the service's Variables on Railway. |
| "Opus designs aren't available here" | The page isn't being served by the app's own server. Use `npm run dev`, or `npm run build` then `npm start`. |

Each design is one Claude Opus 5.5 request and is billed to the account that owns the key.
