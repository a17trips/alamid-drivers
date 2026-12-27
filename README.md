# ALAMID Drivers

A small, separate app for ALAMID Travel Egypt: the operations team enters the day's
trips, and every driver has his own account and sees only his own trips.

- One Node service, no framework. One JSON document in Postgres (`DATABASE_URL`)
  or in `data.json` when no database is configured.
- Roles: `ops` writes (add / edit / cancel / restore), `viewer` reads everything,
  `driver` reads only the trips whose driver number matches his account.
- Web push to the matched driver on add / edit / cancel, plus a WhatsApp button
  for ops on every trip.
- Arabic (MSA), RTL, the ALAMID look.

## First run

    npm install
    node seed.js                 # creates the ops and viewer accounts, prints passwords once
    npm start                    # http://localhost:8080

Driver accounts are created inside the app, from «السائقون» (ops only): name,
phone, and a generated password shown once with a copy button.

## Phone matching

One normaliser everywhere (trip driver number, driver account, login): Arabic-Indic
digits to ASCII, drop everything but digits, drop a leading `00`, then
`0XXXXXXXXXX` (11 digits) and `1XXXXXXXXX` (10 digits) become `20XXXXXXXXXX`.
A trip with no driver number belongs to nobody.

## Deploy (Render + Neon)

1. New GitHub repo with this code.
2. New Render Web Service (free) from that repo: build `npm install`, start `npm start`.
3. New Neon Postgres project; put its connection string in the Render env var
   `DATABASE_URL` (and keep `SECURE_COOKIE=1`).
4. Run `node seed.js` once against that database (locally with the same
   `DATABASE_URL`, or from the Render shell) and keep the printed passwords.
5. Optional: the GitHub Action takes an encrypted snapshot nightly — set the repo
   secrets `ALAMID_DATABASE_URL` and `ALAMID_BACKUP_PASSPHRASE`.

Free Render sleeps after ~15 minutes idle, so the first open can take 30-60 seconds.
Push is sent by the request that changes the trip, so sleeping does not break it.

## Push

Each phone must tap the bell once and allow notifications. Android Chrome works from
the browser; iPhone needs iOS 16.4+ and the app added to the home screen.
