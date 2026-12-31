# Daraja STK Push sandbox setup

The POS sends Daraja requests from Electron's main process. Do not put Daraja keys in renderer code, screenshots, logs, or commits. The `.env` file is ignored by Git; keep the consumer secret and passkey there.

## Configure sandbox values

Merge the keys from `.env.example` into the existing ignored `.env`; do not overwrite existing credentials. Set the sandbox values from your Daraja app:

- `MPESA_ENV=sandbox`
- `MPESA_CONSUMER_KEY` and `MPESA_CONSUMER_SECRET`
- `MPESA_SHORTCODE` and `MPESA_PASSKEY`
- `MPESA_TRANSACTION_TYPE=CustomerPayBillOnline` for a Paybill or `CustomerBuyGoodsOnline` for a Till
- `MPESA_CALLBACK_PORT` set to a free local port, for example `4546`

The callback URL must be a public HTTPS URL. The callback listener only binds to `127.0.0.1`; expose that one local port through a temporary tunnel for sandbox testing.

## Start a temporary tunnel

Use the same local port in `MPESA_CALLBACK_PORT` and the tunnel target. For example, with `MPESA_CALLBACK_PORT=4546`, start Mwalimu POS, then in another PowerShell window run:

```powershell
ngrok http 4546
```

Alternatively, with Cloudflare Tunnel:

```powershell
cloudflared tunnel --url http://127.0.0.1:4546
```

Copy the generated HTTPS origin into `.env` as `MPESA_CALLBACK_URL` (without a path, query, or trailing slash). The public URL's HTTPS port is managed by the tunnel; do not add the local port to `MPESA_CALLBACK_URL`. Restart Mwalimu POS after changing `.env`, leave both the app and tunnel running, and use Daraja sandbox test numbers to send a prompt. The app creates a unique, unguessable callback path for each request.

The ngrok URL is temporary and may change after restarting ngrok. Update `.env` and restart the app whenever the tunnel URL changes. A browser GET to the tunnel origin may return `405 Method Not Allowed`; the callback listener accepts Daraja POST callbacks. This setup is for sandbox testing only; production payments need a stable hosted HTTPS callback and durable shared backend.

## Diagnostics

M-Pesa diagnostics are written through Electron's main-process logger. In development, check the terminal that launched the app; the app log file is also available through Electron's standard log location. Logs identify configuration, listener, OAuth, STK, and callback stages, including HTTP status, provider error code, and request duration where available. They intentionally do not log consumer credentials, passkeys, access tokens, customer phone numbers, or callback tokens.

For an `Invalid Access Token` response, look for `M-Pesa OAuth token acquired` followed by `M-Pesa STK request failed`. The STK failure entry includes the Daraja HTTP status and stage. If OAuth itself fails, the log entry is `M-Pesa OAuth token request failed`. Share only those relevant diagnostic lines when troubleshooting; never share `.env`.

## Payment confirmation and audit

The local callback updates the SQLite transaction log only after checking that the callback's checkout ID, phone, amount, and M-Pesa receipt match the pending request. A successful callback enables the shopkeeper to confirm the sale. The Sales page's **M-Pesa audit** view includes pending, failed, cancelled, expired, successful, and confirmed requests with their event history.

Daraja STK callbacks return payer phone, amount, receipt number, and transaction timestamp; they do not return the registered account holder's name. The UI labels the cart customer name separately from the verified payer phone. A payment with missing or mismatched callback details is marked for review and cannot complete a sale.
