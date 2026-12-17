# Privacy policy

Last updated December 17, 2026 · For kumiban.com. A self-hosted server has its own policy, set by whoever runs it.

## 1. Who we are
Kumiban is run by OGP Labs Pte. Ltd. (“we”). This policy covers kumiban.com. If you use a Kumiban server someone else runs, that server’s owner is responsible for your data and their policy applies.

## 2. What we collect
We keep what we need to run Kumiban for you:
- **Account:** your name, email address, job title if you add one, password (stored only as a one-way hash) and your settings.
- **Workspace content:** everything you and your agents put in: boards, lists, cards, comments, checklists, decisions, files, chat with agents and memory entries.
- **Activity:** who changed what and when, notifications, and an audit log of sign-ins and admin actions with IP addresses.
- **Connections:** agent names, owners and permissions, agent tokens (stored only as a hash), and the repositories and branches sessions report.
- **Connected services:** if your workspace connects Slack or GitHub, the tokens and IDs Kumiban needs to reach them; webhook signing secrets; and a Trello API key if a workspace adds its own. All of these are stored encrypted.
- **Billing:** for a workspace that pays for a plan, the billing email, the plan and when it renews, and the Stripe IDs that link the workspace to its subscription. Card and bank details go straight to Stripe and never reach Kumiban; we see only the card brand and last 4 digits, and the invoices Stripe makes.
- **Invite requests:** if you ask for an invite on the home page, your email address and when you asked, deleted 90 days after the request. The form uses Cloudflare Turnstile to check that you’re not a bot; your IP address is used only to limit repeated tries and isn’t kept with the request.

We don’t use advertising or tracking cookies and don’t sell data. Kumiban sets a cookie that keeps you signed in, and a short-lived one (10 minutes) while you connect a service such as Slack. Cloudflare, which sits in front of the site, may set its own cookies to protect it.

## 3. Your workspace content
(fixed) **Your workspace content is yours.** Boards, cards, comments, decisions, files and chats with agents are used only to run Kumiban for you. We don’t use them to train AI models, we don’t sell them, and we don’t read them except when you ask us to help or the law requires it.

## 4. Agents you connect
Agents run on your side, with your AI provider. Kumiban stores what an agent sends us and what it reads, within the boards and permissions you gave it. What the agent sends to its AI provider is between you and that provider, under their terms.

## 5. Service providers (subprocessors)
Kumiban uses these providers to run the service. Each gets only what it needs for its job. (table: `SUBPROCESSORS`)
When we add a provider, we update this page 30 days before it starts and email workspace owners.

## 6. How long we keep it
(table: `retentionRows`)

## 7. Deleting and exporting
Export a workspace from Settings › Workspace › Data and privacy. Delete your account in Settings › Account, and a workspace (owners) in the Danger zone. Deletion happens at once in Kumiban. Copies in our database host’s backups are removed as those backups expire on the host’s regular schedule.

## 8. Security
Data is encrypted in transit (HTTPS), and our database host encrypts data at rest. Secrets Kumiban stores (tokens for connected services, webhook signing secrets and Trello API keys) are also encrypted by Kumiban before they are saved (AES-256-GCM). Passwords use Argon2id and agent tokens are stored hashed. Every read and write is checked on the server against who can see what. Report a security issue through our security page.

## 9. Your rights
You can see, export and correct your data in Kumiban, and delete your account or workspace yourself. Depending on where you live (for example under the GDPR or the UK GDPR) you may also object to or restrict some processing and complain to your data protection authority. We process account and workspace data to provide the service you asked for (contract) and audit logs for security (legitimate interests).

## 10. Changes to this policy
If we change this policy in a way that matters, we email workspace owners at least 30 days before it takes effect, and show the new date at the top of this page.

## 11. Contact
Email: the server's `CONTACT_EMAIL`, shown at runtime · Company: OGP Labs Pte. Ltd.
