# Setup (about 45 minutes the first time)

You need Node.js 22 and a terminal on your PC. Never paste keys or tokens into chat: they go into Forge variables.

## 1. Atlassian site and Forge CLI (required)

1. Get a free developer site with Jira and Confluence: http://go.atlassian.com/cloud-dev. Note its address, e.g. `salim-dev.atlassian.net`.
2. Check that Rovo is on for the site (admin.atlassian.com → your site → Rovo). If you can't find it, tell Claude.
3. In Jira, create a project called **FastSteps Procurement** with key **FS** (a team-managed Kanban project is fine).
4. In Confluence, create a space called **FastSteps** and note its key.
5. Create an API token at https://id.atlassian.com/manage-profile/security/api-tokens.
6. In a terminal:
   ```
   npm install -g @forge/cli
   forge login                      # your Atlassian email + the API token
   git clone <this repo> && cd faststeps-procurement-desk
   npm install
   forge register                   # gives the app its own ID in manifest.yml
   forge deploy
   forge install --site salim-dev.atlassian.net --product jira
   forge install --site salim-dev.atlassian.net --product confluence --upgrade
   ```
7. Commit the changed `manifest.yml` (it now has your app ID).

## 2. Secrets (required for real channels and AI)

```
forge variables set --encrypt INBOUND_SECRET <a long random string>
forge variables set --encrypt GROQ_API_KEY <key from console.groq.com>
forge deploy
```
Without `GROQ_API_KEY` the app still works with its rule-based parser.

## 3. First run

Jira → Apps → **FastSteps Procurement Desk** → Setup: set the Confluence space key, click **Load demo data**, then **Save settings**. Copy the inbound address shown there.

## 4. Telegram (10 minutes)

1. In Telegram, message @BotFather, send `/newbot`, and keep the token.
2. `forge variables set --encrypt TELEGRAM_BOT_TOKEN <token>` then `forge deploy`.
3. Point the bot at the app (replace the parts in brackets):
   ```
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook" -d "url=<INBOUND ADDRESS>?ch=telegram" -d "secret_token=<INBOUND_SECRET>"
   ```
4. A supplier messages the bot. Their chat ID appears in the Inbox; add it to the supplier on the Suppliers tab.

## 5. WhatsApp test number (20 minutes)

1. https://developers.facebook.com → My Apps → Create app → Business → add **WhatsApp**.
2. WhatsApp → API Setup shows a free **test number** and its **Phone number ID**. Add up to 5 phones (yours, a friend's) as recipients and verify them.
3. Create a token (the temporary one lasts 24 hours; a System User token lasts longer).
4. ```
   forge variables set --encrypt WHATSAPP_TOKEN <token>
   forge variables set --encrypt WHATSAPP_PHONE_ID <phone number id>
   forge variables set --encrypt WHATSAPP_VERIFY_TOKEN <any word you choose>
   forge deploy
   ```
5. WhatsApp → Configuration → Webhook: callback URL `<INBOUND ADDRESS>?ch=whatsapp&key=<INBOUND_SECRET>`, verify token = the word above. Subscribe to **messages**.
6. WhatsApp only lets the business reply freely within 24 hours of the person's last message, so in the demo each "supplier" sends "hi" to the test number first.

## 6. Email (optional, needs a domain on Cloudflare)

Cloudflare Email Routing → route `quotes@yourdomain` to the worker in `cloudflare/`. Deploy it with `npx wrangler deploy`, set its secrets `FORGE_INBOUND_URL` and `INBOUND_SECRET`, then `forge variables set EMAIL_SEND_URL https://faststeps-email.<you>.workers.dev/send`. Without a domain, show email with the Try it tab.

## 7. Install link for judges

`forge deploy -e production`, then in https://developer.atlassian.com/console → your app → Distribution, turn on sharing and copy the installation link into the Devpost form.
