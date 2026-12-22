# Seller Swipe

Sort the sellers in your Telegram buy/sell groups one card at a time: **Keep**, **Maybe** or **Skip**, with a note on each.

It's a React + TypeScript app built with Vite, using Telegram's UI kit (`@telegram-apps/telegram-ui`). There's no server code; the build is a static site. It runs in two ways:

- **In any browser.** Open the page and load your exports.
- **As a Telegram Mini App.** It picks up Telegram's colours, uses haptics and the back button, and **syncs through your Telegram account** (CloudStorage): load exports on a computer, then swipe on your phone. Choices and notes sync both ways.

## How it works

1. In Telegram Desktop, open a group, then ⋮ → **Export chat history** → format **JSON**, and pick a **From** date (2 months back the first time). Tick **Photos** if you want pictures.
2. In the app, go to **Load** → **Choose result.json**, or **Choose export folder (with photos)**. You can pick several files at once. Whole-account exports work too.
3. Every person who posted becomes a seller card. The same person in several groups becomes one card. Each card shows their latest posts, the groups they post in, and any @usernames or phone numbers from their posts.
4. **Swipe** right to keep, left to skip, or use the buttons. On a computer, use ← ↓ → and Z to undo, and O to open the seller in Telegram.
5. **Checking a seller's profile:**
   - **Everywhere:** **Open latest post** opens the post in Telegram; tap their avatar there for the profile. Telegram only offers direct profile links by username (links by numeric account ID, `tg://user?id=…`, work only as mentions inside messages), so that's the reliable way in. In a browser, links skip the t.me web page.
   - **Sellers who give their own @username** in their posts ("DM @…", or the same handle in several posts) also get **Open @username**: in a browser it opens their profile directly; in the Mini App it opens their chat, one tap from the profile, and the Mini App stays open while you look.
   - **Public groups:** add the group's @username on the **Load** tab. Cards then show the seller's newest post the way Telegram shows it, **with their profile photo**, using Telegram's official post widget.
6. **Sellers** lists everyone by choice (Keep / Maybe / Skip / To do), with search and filters by **tag**, **group** and sort (last posted, most posts, name). Tags show on each row.
   - **Swipe filters:** **Posts** (2+, 3+, 5+, 10+) and **Active** (last 7 / 30 / 90 days, counted back from your newest loaded post) cut the pile; the count shows how many are hidden.
   - **Tags:** add your own on any card (e.g. *phones*, *trusted*). Tags you've used before are one tap away. They sync between devices and are in backups.
   - The same person posting in several groups is one card: sellers are matched by their Telegram account ID, which is the same in every group.
   - **Deleted accounts** (exports name them "Deleted Account" or leave the name empty): the account can't be messaged, but their posts may hold a phone number or another @username. By default Swipe hides deleted accounts that left no contacts and shows a count; those that left contacts stay, marked **Deleted**. The **Accounts** filter (Swipe and Sellers) picks live only, deleted with contacts, or everyone. If a deleted account's phone number (last 10 digits) or @username also appears for a live seller, both cards say they're probably the same person, with a link to the other card. Contacts shared by more than 3 live sellers (a group admin's handle, say) are ignored for this.
7. **Export** (Sellers tab, above the list) exports the list as it's shown, with its filters and search: usually your Keep list, or one tag of it. Each seller comes with tags, note, phone numbers, username, a Telegram link (profile if they gave a username, else their latest post), groups, post count, dates and latest post.
   - **Copy as text:** a numbered list to paste into Saved Messages or a note.
   - **Copy for a spreadsheet:** paste into an empty Google Sheets or Excel sheet and each detail lands in its own column.
   - **Save as CSV file:** browser only (the Mini App can't save files). Cells that start with = + - @, and phone numbers, get a leading apostrophe so spreadsheets keep them as text and never run them as formulas.
8. **Load** shows each group's date range and the **From** date to use for your next export. Overlapping exports never double-count.

**Groups you can't export.** If **Export chat history** is missing, the group has *Restrict saving content* on. Use **Add seller** (Sellers tab, or Load → Groups you can't export): paste their @username or a link to one of their messages (long-press → Copy link), give a name and where you found them, and put them in Swipe, Keep or Maybe. Sellers you add come first in Swipe and skip the Posts / Active filters. They sync between devices, are included in backups and exports, and can be edited or removed from their card. If a later export includes them (the same username, as long as only one seller uses it, or the exact message you linked), they're merged into that seller, keeping your choice, note and tags.

**Skip deletes posts.** When you skip a seller, their posts' text is deleted from the device (and isn't synced). The app keeps only what it needs to remember them as skipped: name, account ID, groups, post count, dates, contacts and a link to their newest post. Undo right after a Skip puts the posts back; after that they're gone, and newer exports don't add posts for skipped sellers. If you change a skipped seller to Keep or Maybe, loading an export of their group brings their posts back.

Files are read in the browser and never uploaded. What's saved (in the browser's IndexedDB, which has room for tens of thousands of sellers): groups, sellers, their 6 newest posts (text only), choices and notes. Photos only live until the page closes; load the folder again to see them.

**One tab at a time.** Opening the app in a second browser tab saves and stops the first, so they can't overwrite each other. **Use it here** switches back.

### Limits

- **Telegram exports are a manual step.** A Mini App can't read a group's history by itself. Automating that would need a bot added to each group plus a server (or a userbot/MTProto client), which is a later version.
- Exports have no profile pictures and no usernames for senders. That's why profile photos only appear for public groups (through Telegram's post widget), and why the Mini App needs a username found in the seller's posts.
- The username guess is a guess: a seller could write "DM @…" with someone else's handle. The card says where the username came from.
- A seller saved before deleted-account detection is still caught if their name is "Deleted Account". One whose old name was kept is flagged the next time an export of their group is loaded.
- Usernames are found when an export is loaded. For sellers saved before this feature, load any export of their group again (even one you already loaded) to fill them in.
- Post links (`t.me/c/…`) only work for supergroups and channels, and only for members. Basic groups have no message links.
- Telegram gives each Mini App 1024 keys of 4096 characters per user (about 4 MB). Choices, notes and tags are packed into 320 shared keys, plus 8 for sellers added by hand. Choices are written compactly (base-36 ids, times in seconds): about 65,000 decisions fit, and 45,000 were tested. The seller list gets the rest (about 2.8 MB after compression; tested with 45,000 sellers; without posts the list fits roughly 60,000 to 75,000, fewer when many have phone numbers or usernames): the name, groups and contacts of every seller you haven't skipped, plus the newest posts of sellers still to decide (or on Maybe). When that doesn't fit, posts are trimmed (3 → 2 → 1, shorter), then only the most active sellers get one. Skipped sellers are left out to save space: other devices still know they're skipped, but only show details for ones they already had. Take a Skip back and the computer sends that seller again the next time the app opens there. Sellers you've kept are sent with a link to their newest post, and a device never loses posts it already has because a newer list left them out. As you decide, the computer sends the next batch the next time the app opens there. Photos don't sync.
- The computer that loaded the exports sends the list; other devices receive it. Sending 45,000 sellers is about 600 writes, a minute or two.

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
  - `cloud.ts` handles Telegram sync (choice/note slots and the compressed seller list); `pack.ts` compresses; `idb.ts` and `store.ts` keep data in IndexedDB.
  - `backup.ts`, `actions.ts` and `links.ts` cover backups, decisions and links back into Telegram.
  - `exportList.ts` turns a list into text, spreadsheet rows or CSV.
  - `forget.ts` deletes skipped sellers' posts.
  - `added.ts` sellers added by hand: reading a username or message link, and merging them into exported sellers.
  - `deleted.ts` spots deleted accounts and matches them to live ones by shared contacts.
  - `tabLock.ts` keeps the app active in one browser tab at a time.
  - `telegram.ts` wraps the Mini App API.
- `src/views/`: the four tabs (Swipe, Sellers, Load, Backup).
- `src/components/SellerCard.tsx`: the seller card used on Swipe and in the Sellers sheet.

Saved data uses the same browser storage key as the first (plain JS) version, so it carries over.

## Deploying

Every push to `main` deploys to two places:

- **Vercel: https://seller-swipe.vercel.app/** (the address the Mini App uses). Vercel builds from the repository by itself.
- **GitHub Pages: https://laytix.github.io/seller-swipe/**, built by `.github/workflows/deploy.yml`. Some internet providers block GitHub Pages, which is why the Mini App points at Vercel.

## Make it a Telegram Mini App

1. Host the site with **HTTPS**. The GitHub Pages link above works.
2. In Telegram, talk to [@BotFather](https://t.me/BotFather):
   - `/newbot` to create a bot (if you don't have one).
   - `/newapp`, choose the bot, and give it the HTTPS URL. You get a link like `https://t.me/yourbot/sellerswipe`.
   - Optionally, `/mybots` → your bot → **Bot Settings** → **Menu Button** → set the same URL, so the app opens from the bot chat.
3. Open the link in Telegram. Loading exports works best in **Telegram Desktop** (that's where the export files are). Then open the same link on your phone: the seller list arrives and you can swipe there. **Phone sync** on the Load tab shows what was sent and received.

`telegram-web-app.js` is loaded from telegram.org as Telegram's docs say. It has no integrity hash because Telegram updates that file in place.
