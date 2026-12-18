# Password reset by e-mail: setup and testing

The code is finished and tested. It stays **switched off** until you add the four settings below on Render. Until then, "Forgot password?" politely says it is not available.

## How it works (so you know what you are enabling)

1. The person types their e-mail on the "Forgot password?" screen. The app always answers with the same sentence, whether or not an account exists.
2. If the account exists, an e-mail is sent with a link such as `https://your-site/#reset-token=...`. The link works **once** and expires after **60 minutes**.
3. The page "Choose a new password" asks for the new password twice. The server stores it hashed (bcrypt). All older sessions on other devices are signed out.
4. Limits: 5 e-mails per hour per address, 20 per hour per network, 10 wrong-link tries per 10 minutes.

No database change is needed. Your Neon data is not touched.

## Which e-mail service and why

**Brevo** (free plan, about 300 e-mails a day at the time of checking). Render's free plan blocks the usual e-mail ports (SMTP), so e-mail must be sent through a service's web API. Brevo's API is used here.

**Important: you need a domain you own.** Your site address ends in `workers.dev`, which you cannot use for e-mail. Brevo's own help pages say e-mails sent "from" a free address such as `@gmail.com` are rewritten to a Brevo address and are often rejected or sent to spam. For reliable delivery:

- Buy a domain (for example in the Cloudflare dashboard: **Domain Registration**; a `.com` is roughly US$10 a year, check the price shown there).
- You can also point that domain at your website later, which looks better on the Play Store.

If you decide not to buy a domain yet, you can still test: use your own e-mail as the sender; it may arrive in spam or not at all.

## Step 1: Brevo (about 15 minutes)

1. Create a free account at https://www.brevo.com. New accounts can be reviewed before sending is allowed; wait for the approval e-mail.
2. Add your domain: **Senders, Domains & Dedicated IPs > Domains > Add a domain.** Brevo shows DNS records (a Brevo code, DKIM and DMARC). Add each one in the **Cloudflare dashboard > your domain > DNS > Records**, then click **Authenticate** in Brevo. Wait until it shows green ticks.
3. Add a sender such as `no-reply@yourdomain.com` (**Senders** tab) and confirm it.
4. Create the key: **SMTP & API > API keys > Generate a new API key**, name it `smart-inventory`, **copy it now** (it is shown only once).

(Brevo's menus change from time to time; use the names above as a guide.)

## Step 2: Render settings

Render dashboard > your `smart-inventory-api` service > **Environment** > Add:

| Name | Value |
|---|---|
| `BREVO_API_KEY` | the key you copied |
| `EMAIL_FROM_ADDRESS` | `no-reply@yourdomain.com` |
| `FRONTEND_URL` | `https://smart-inventory.smartspacee.workers.dev` |
| `EMAIL_FROM_NAME` | `Smart Inventory` (optional) |

Do **not** change the existing four settings. Save. Render redeploys by itself.

## Step 3: Upload the new code (order matters)

1. Copy the files from `Stage-reset-files.zip` over your project.
2. CMD, backend tests (no real e-mail is sent; they use a stand-in):
```
cd C:\Users\safri\OneDrive\Desktop\Smart-Inventory-App\backend
venv\Scripts\activate
python -m pytest tests -q
```
Expected: `25 passed`.
3. Build the frontend for the internet (your `.env.deploy` file already has the right API address):
```
cd C:\Users\safri\OneDrive\Desktop\Smart-Inventory-App\frontend
npm run build:deploy
```
4. Save to GitHub (Render redeploys the backend from this):
```
cd C:\Users\safri\OneDrive\Desktop\Smart-Inventory-App
git status
git add .
git status
git commit -m "Add password reset by e-mail"
git push
```
Before `git add .`, make sure `git status` shows no `.env`, `.db` or `backups` entries.
5. Upload the new `frontend\dist` folder to Cloudflare the same way you did before.

## Step 4: Test it for real (you must do this; I cannot)

1. Wait until Render says **Live**.
2. Open your site, click **Forgot password?**, type the e-mail of a **test account** (register one first), click **Send reset link**.
3. You should see: "If an account exists for that e-mail address, we have sent a link...".
4. Open the e-mail (check Spam). Click the button.
5. Choose a new password twice. You should see "Your password has been changed".
6. Sign in with the new password. The old one must fail.
7. Click the same e-mail link again: it must say the link is invalid or has expired.

Tell me what you see. Until an e-mail has really arrived and this list works, the feature is **not** confirmed as working.

If no e-mail arrives: Brevo dashboard > **Transactional > Logs** shows whether Brevo accepted or blocked it. Render > **Logs** shows lines starting with "E-mail provider rejected the message (HTTP ...)" (no secrets are written there).
