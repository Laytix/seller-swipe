# Seller Swipe

Sort the sellers in your Telegram buy/sell groups one card at a time: **Keep**, **Maybe** or **Skip**, with a note on each.

It's a static web app: `index.html`, `style.css` and `app.js`, with no build step and no server code. It runs in two ways:

- **In any browser.** Open the page and load your exports.
- **As a Telegram Mini App.** It picks up Telegram's colours, uses haptics and the back button, and **syncs your choices and notes to your Telegram account** (CloudStorage), so you can decide on a computer and see the result on your phone.

## How it works

1. In Telegram Desktop, open a group, then ⋮ → **Export chat history** → format **JSON**, and pick a **From** date (2 months back the first time). Tick **Photos** if you want pictures.
2. In the app, go to **Load** → **Choose result.json**, or **Choose export folder (with photos)**. You can pick several files at once. Whole-account exports work too.
3. Every person who posted becomes a seller card. The same person in several groups becomes one card. Each card shows their latest posts, the groups they post in, and any @usernames or phone numbers from their posts.
4. **Swipe** right to keep, left to skip, or use the buttons. On a computer, use ← ↓ → and Z to undo. **Open in Telegram** opens the seller's latest post; tap their avatar there to see the profile.
5. **Sellers** lists everyone by choice, with search.
6. **Load** shows each group's date range and the **From** date to use for your next export. Overlapping exports never double-count.

Files are read in the browser and never uploaded. What's saved (in `localStorage`): groups, sellers, their 6 newest posts (text only), choices and notes. Photos only live until the page closes; load the folder again to see them.

### Limits

- **Telegram exports are a manual step.** A Mini App can't read a group's history by itself. Automating that would need a bot added to each group plus a server (or a userbot/MTProto client), which is a later version.
- Exports have no profile pictures and no usernames for senders, which is why **Open in Telegram** goes through a post.
- Post links (`t.me/c/…`) only work for supergroups and channels, and only for members. Basic groups have no message links.
- Telegram sync holds choices and notes for up to about 1000 sellers (1024 keys of CloudStorage). Posts and photos don't sync.

## Run it locally

```powershell
python -m http.server 5173 --bind 127.0.0.1
```

Then open http://127.0.0.1:5173. `sample/` holds two fake exports for trying it out: load `sample/ChatExport_gadgets` as a folder to see photos.

## Make it a Telegram Mini App

1. Host the three files anywhere with **HTTPS**: GitHub Pages, Netlify, Cloudflare Pages, etc. Leave `sample/` out if you like.
2. In Telegram, talk to [@BotFather](https://t.me/BotFather):
   - `/newbot` to create a bot (if you don't have one).
   - `/newapp`, choose the bot, and give it the HTTPS URL. You get a link like `https://t.me/yourbot/sellerswipe`.
   - Optionally, `/mybots` → your bot → **Bot Settings** → **Menu Button** → set the same URL, so the app opens from the bot chat.
3. Open the link in Telegram. Loading exports works best in **Telegram Desktop** (that's where the export files are). On your phone, the **Sellers** tab shows the synced choices and notes.

`telegram-web-app.js` is loaded from telegram.org as Telegram's docs say. It has no integrity hash because Telegram updates that file in place.
