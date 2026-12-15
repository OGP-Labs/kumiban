# Trello import

Owners and admins bring Trello boards over from **Settings › Workspace › Import** (also offered during onboarding). There are two ways in:

| | Connect Trello | Upload a JSON export |
|---|---|---|
| Needs | A Trello API key: the workspace's own, or the server's `TRELLO_API_KEY` (below) | Nothing |
| Boards | Every board the person can open in Trello, with a checkbox each | One board per file |
| Uploaded files | Copied into Kumiban as attachments | Kept as links to Trello (they open only for someone signed in to Trello) |

Everything else comes over the same way either route: lists, cards and their order, labels, checklists, due dates, members, comments (with their author and date, marked "from Trello") and links. Archived cards come over when **Include archived cards** is ticked.

## Set up Connect Trello

**Connect Trello** needs a Trello API key. Kumiban uses, in order:

1. **The workspace's own key.** An owner or admin saves it in **Settings › Workspace › Import**. Kumiban checks it with Trello before saving, stores it encrypted (the server needs `TRELLO_TOKEN_KEY`, see `docs/self-hosting.md`), and afterwards shows only its last 4 characters and who added it. Owners and admins can change or remove it; each change is in the audit log.
2. **The server's key,** `TRELLO_API_KEY`, for workspaces that haven't saved their own. Useful on a self-hosted server where one key serves everyone.
3. **No key:** the Import dialog offers only **Upload a JSON export**.

To get a key, whichever place it goes:

1. Open trello.com/power-ups/admin, signed in as an admin of a Trello workspace, and choose **New**.
2. Fill in the form: a name people will recognise on Trello's sign-in page (for example your Kumiban's name), the workspace, your contact details, and your server's address (`APP_URL`) as the **Iframe connector URL**. Trello requires that field; Kumiban doesn't use it. Choose **Create**.
3. Open **Authorization › Trello Auth** and generate an API key. (Kumiban uses Trello's API key sign-in, not **OAuth 2.0**: leave that page, its callback URL and its scopes empty.)
4. On the same page, under **Allowed origins**, add your server's address (`APP_URL`, for example `https://kanban.example.com`). Without it, Trello's sign-in page won't send people back to Kumiban.
5. Paste the key into **Settings › Workspace › Import** for one workspace, or set it as `TRELLO_API_KEY` on the server and restart it for all workspaces.

Kumiban uses only the API key. It doesn't need the app's **Secret**: leave it on Trello's page. The app doesn't need a listing either: it is never published to Trello's Power-Up directory, and people see only its name on Trello's sign-in page.

**What the sign-in allows.** Each person who connects signs in to Trello themselves and grants read-only access for one day. Kumiban uses that token to list their boards, read the ones they pick and download their uploaded files, and only ever sends it to Trello's own hosts.

## Upload a JSON export

In Trello, open the board's menu › **Print, export and share** › **Export as JSON**, save the file, then choose **Upload a JSON export** in Kumiban's Import dialog. One file is one board; repeat for each board.

## What comes over, and what doesn't

- **Files:** with Connect Trello, each file uploaded to a Trello card is copied into Kumiban, up to the per-file limit (`MAX_UPLOAD_MB`). Files over the limit, and file types Kumiban doesn't accept, stay as links. With a JSON export, every uploaded file stays a link.
- **Links** that weren't uploads (Google Docs, Figma and so on) stay links on the card either way.
- **Custom fields** move into the card's description. **Power-Up data** isn't imported.
- **People:** each Trello member is matched to a person here by email, or you choose to invite them (as a member or a guest) or keep only their name on their cards and comments.

The result screen lists what was skipped or changed for each board.

## How an import runs

- It runs on the server as a background job, so closing the dialog doesn't stop it. A notification says when it finishes.
- A board is imported fully or not at all. If an import stops, the result says which boards came over and offers **Try again**.
- Imported boards are visible to the workspace, and no agent sees them until someone shares the board with it.
- Importing the same Trello board again asks before making a second copy.
