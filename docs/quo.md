# Quo SMS setup

1. In the client's Quo workspace, open Settings → API and generate a dedicated API key for Tidy Rides. Copy it directly to Netlify; never commit it or send it in chat.
2. Find the sender's Quo phone number ID (starts with `PN`), not its displayed telephone number. Use the [List phone numbers API](https://www.quo.com/docs/2026-03-30/phone-numbers/list-phone-numbers) with the key and `Quo-Api-Version: 2026-03-30`; match the client's business number to its `id`. Use an approved sender with messaging registration and sufficient API messaging credits.
3. In the client's Netlify project, set these production environment variables (Functions scope; all scopes if your plan does not offer scope selection):
   - `SMS_PROVIDER=quo`
   - `QUO_API_KEY` — secret API key
   - `QUO_PHONE_NUMBER_ID` — sender ID
4. Ensure the existing `APP_ORIGIN` and `NOTIFICATION_WORKER_SECRET` are configured and redeploy via the GitHub Actions production workflow. No database migration or SMS webhook is needed for outbound messages.
5. Test with an authorized test recipient who opts into SMS at booking. The existing scheduled worker runs every 15 minutes, so allow time for delivery. Confirm the message in Quo and on the handset, and verify STOP opt-out using the same test number. Check sender registration, credits and failed notification rows if the message does not arrive.

The adapter uses the [versioned send-message API](https://www.quo.com/docs/2026-03-30/messages/send-a-message). The existing queue sends confirmations, change decisions, cancellations, and repeat reminders for opted-in customers where applicable. Job progress messages remain email-only, including pickup photo attachments. Quo API texting is SMS only. A successful 202 marks a queue job accepted by Quo; carrier delivery and inbound replies are not tracked by the booking platform. Quo handles blocked recipients and STOP replies; review opt-out behavior before launch. Rate-limit responses retry through the existing worker; ambiguous responses or network failures require operator review to avoid duplicates. Do not switch providers to bypass opt-outs.
