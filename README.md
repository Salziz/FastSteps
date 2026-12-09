# FastSteps Procurement Desk

**Codegeist 2026 · Apps for Business Teams · Atlassian Forge + Rovo**

Procurement agencies in Nigeria run on WhatsApp. Client orders, supplier quotes, voice notes and price checks are scattered across WhatsApp, Telegram and email, and when a price looks wrong someone spends a day at the market collecting quotes.

FastSteps Procurement Desk puts all of it inside Jira and Confluence:

1. **Requests in.** A client's WhatsApp, Telegram or email message ("40 cartons of A4 paper, 20 packs of tissue by Monday") becomes a Jira purchase request with each line item.
2. **Request for quotes.** One click (or one sentence to the Rovo agent) sends the request to the right suppliers on their own channel.
3. **Quotes captured.** Suppliers reply however they like, including voice notes. AI turns each reply into a structured quote on the Jira issue.
4. **Market check.** Every quoted price is compared with a market benchmark built from all captured quotes, market runner reports and official figures. Prices above the usual range are flagged.
5. **Compare and approve.** The issue panel ranks quotes by coverage, total and delivery date. Approving tells the supplier and the client.
6. **Chase.** An hourly job chases suppliers who miss their promised date and labels the issue.
7. **Memory.** Confluence keeps a supplier scorecard page per supplier and a daily price brief.

The **FastSteps Buyer** Rovo agent can do all of this in conversation: "compare the quotes on FS-12", "is ₦9,600 fair for a carton of A4 paper?", "chase the supplier".

## How it is built

| Part | Forge module |
| --- | --- |
| Inbound WhatsApp (Cloud API), Telegram (bot) and email (Cloudflare Email Worker) | `webtrigger` → async `consumer` queue |
| Message reading and voice note transcription | Groq (`openai/gpt-oss-120b`, `whisper-large-v3-turbo`), with a rule-based parser fallback |
| Purchase requests, quotes, comments | Jira REST API, `jira:issuePanel` (UI Kit) |
| Inbox, test messages, suppliers, market prices, setup | `jira:globalPage` (UI Kit) |
| Agent | `rovo:agent` with 8 `action` modules |
| Delivery chasing, daily Confluence refresh | `scheduledTrigger` |
| Supplier pages and price brief | Confluence REST API v2 |
| Data | Forge key-value storage |

AI never invents prices: a price the model returns is kept only if it appears in the message text.

## Try it without a phone

Open **Apps → FastSteps Procurement Desk**, go to **Setup → Load demo data**, then use the **Try it** tab. Test messages run through exactly the same pipeline as real WhatsApp, Telegram and email messages.

## Development

```
npm install
npm test               # unit tests and an end-to-end flow test with in-memory fakes
npm run validate       # checks manifest.yml against the official Forge manifest schema
forge deploy && forge install
```

Setup for a new site: [docs/setup.md](docs/setup.md). Demo video script: [docs/demo-script.md](docs/demo-script.md).

Sample prices in `data/sample-prices.json` are illustrative demo data and are labelled "sample" everywhere in the app.
