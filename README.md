# Seller Swipe

Sort the sellers in your Telegram buy/sell groups one card at a time: **Keep**, **Maybe** or **Skip**, with a note on each.

It's a React + TypeScript app built with Vite, using Telegram's UI kit (`@telegram-apps/telegram-ui`). There's no server code; the build is a static site. It runs in two ways:

- **In any browser.** Open the page and load your exports.
- **As a Telegram Mini App.** It picks up Telegram's colours, uses haptics and the back button, and **syncs your choices and notes to your Telegram account** (CloudStorage), so you can decide on a computer and see the result on your phone.

## How it works

1. In Telegram Desktop, open a group, then ⋮ → **Export chat history** → format **JSON**, and pick a **From** date (2 months back the first time). Tick **Photos** if you want pictures.
2. In the app, go to **Load** → **Choose result.json**, or **Choose export folder (with photos)**. You can pick several files at once. Whole-account exports work too.
3. Every person who posted becomes a seller card. The same person in several groups becomes one card. Each card shows their latest posts, the groups they post in, and any @usernames or phone numbers from their posts.
4. **Swipe** right to keep, left to skip, or use the buttons. On a computer, use ← ↓ → and Z to undo, and O to open the seller in Telegram.
5. **Checking a seller's profile:**
   - **In a browser:** **Open profile** opens their profile straight in the Telegram app (`tg://user?id=…`). This works when Telegram knows them, which it usually does for people in groups you're in. **Open latest post** is the fallback: it opens the post, and you tap their avatar there. Both links skip the t.me web page.
   - **In the Mini App:** Telegram only lets Mini Apps open `t.me` links, and those need a username. When a seller gives their own @username in their posts ("DM @…", or the same handle in several posts), the card shows **Open @username**. Otherwise it shows **Open latest post**, and the Mini App stays open while you look.
   - **Public groups:** add the group's @username on the **Load** tab. Cards then show the seller's newest post the way Telegram shows it, **with their profile photo**, using Telegram's official post widget.
6. **Sellers** lists everyone by choice, with search.
7. **Load** shows each group's date range and the **From** date to use for your next export. Overlapping exports never double-count.

Files are read in the browser and never uploaded. What's saved (in `localStorage`): groups, sellers, their 6 newest posts (text only), choices and notes. Photos only live until the page closes; load the folder again to see them.

### Limits

- **Telegram exports are a manual step.** A Mini App can't read a group's history by itself. Automating that would need a bot added to each group plus a server (or a userbot/MTProto client), which is a later version.
- Exports have no profile pictures and no usernames for senders. That's why profile photos only appear for public groups (through Telegram's post widget), and why the Mini App needs a username found in the seller's posts.
- The username guess is a guess: a seller could write "DM @…" with someone else's handle. The card says where the username came from.
- Usernames are found when an export is loaded. For sellers saved before this feature, load any export of their group again (even one you already loaded) to fill them in.
- Post links (`t.me/c/…`) only work for supergroups and channels, and only for members. Basic groups have no message links.
- Telegram sync holds choices and notes for up to about 1000 sellers (1024 keys of CloudStorage). Posts and photos don't sync.

## Run it locally

Needs Node 20.19+ or 22.12+.

```powershell
npm install
```

```powershell
npm run dev
```

Then open http://127.0.0.1:5173. `public/sample/` holds two fake exports for trying it out: load `public/sample/ChatExport_gadgets` as a folder to see photos.

`npm run build` type-checks and writes the static site to `dist/`.

### Code layout

- `src/lib/`: data and logic, with no UI.
  - `importer.ts` reads exports.
  - `store.ts` handles saving.
  - `cloud.ts` handles Telegram sync.
  - `backup.ts`, `actions.ts` and `links.ts` cover backups, decisions and links back into Telegram.
  - `telegram.ts` wraps the Mini App API.
- `src/views/`: the four tabs (Swipe, Sellers, Load, Backup).
- `src/components/SellerCard.tsx`: the seller card used on Swipe and in the Sellers sheet.

Saved data uses the same browser storage key as the first (plain JS) version, so it carries over.

## Deploying

Every push to `main` runs `.github/workflows/deploy.yml`, which builds the site and publishes it to GitHub Pages at https://laytix.github.io/seller-swipe/.

## Make it a Telegram Mini App

1. Host the site with **HTTPS**. The GitHub Pages link above works.
2. In Telegram, talk to [@BotFather](https://t.me/BotFather):
   - `/newbot` to create a bot (if you don't have one).
   - `/newapp`, choose the bot, and give it the HTTPS URL. You get a link like `https://t.me/yourbot/sellerswipe`.
   - Optionally, `/mybots` → your bot → **Bot Settings** → **Menu Button** → set the same URL, so the app opens from the bot chat.
3. Open the link in Telegram. Loading exports works best in **Telegram Desktop** (that's where the export files are). On your phone, the **Sellers** tab shows the synced choices and notes.

`telegram-web-app.js` is loaded from telegram.org as Telegram's docs say. It has no integrity hash because Telegram updates that file in place.
