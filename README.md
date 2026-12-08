# EmailTracker

Read receipts for Gmail. A Chrome extension adds a 1x1 pixel to emails you send, and a small Cloudflare Worker logs when it loads. Gmail's own schedule send works as normal since the pixel is already in the body.

## Setup

### Worker

```
cd worker
npm install
npx wrangler d1 create email-tracker      # paste the database_id into wrangler.toml
npm run db:remote
npx wrangler secret put API_KEY           # any long random string, e.g. openssl rand -hex 24
npx wrangler deploy
```

Deploy prints a URL like `https://email-tracker.<you>.workers.dev`.

### Extension

1. Open `chrome://extensions` and turn on Developer mode.
2. Click Load unpacked and pick the `extension` folder.
3. Open the extension's Settings and enter the Worker URL and the API key.
4. Reload Gmail.

New emails get tracked by default. Click the "✓✓ Tracked" pill next to Send to turn it off for one email, or switch it off for all new emails in the popup.

## Where opens show up

- A badge above each tracked message when you open the thread
- ✓ or ✓✓ next to the subject in Sent and Scheduled
- The popup lists recent emails. Click one to see each open time.

## Your own opens

Opening your own sent email in Gmail loads the pixel too. The extension handles this in three ways.

1. It blocks the compose window from loading the pixel while you write.
2. When a tracked message shows up on your screen, it tells the Worker. The Worker drops the open that view just caused and ignores that email for the next 45 seconds.
3. It strips old pixels out of quoted text when you reply, so a reply doesn't count as an open of the earlier email.

## Limits

- Opens from the Gmail phone app or another computer without the extension count as real opens.
- Gmail proxies images, so you get a time but no location.
- Apple Mail preloads images, which can show an open right after sending even if nobody read it.
- Some people block images, so "not opened" doesn't always mean unread.
- The Sent list matches emails by subject, so two tracked emails with the same subject show the newer one's count.
- Gmail changes its page often. If the pill or badges stop showing up, the selectors in `content.js` probably need an update.
