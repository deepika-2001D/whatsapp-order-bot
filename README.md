# Book House WhatsApp Order Bot
Node.js, Baileys, Firestore and Twilio SMS.

## Setup
1. Install Node.js 24.12 or later, then run `npm install`.
2. Create a Firebase project with Firestore. Download a service account key and save it in the project folder as `serviceAccountKey.json`.
3. Copy `.env.example` to `.env` and fill in the values.
4. Verify the test mobile number in Twilio.
5. Run `npm start` and scan the QR code with WhatsApp.
6. Admin page: http://localhost:3000

## Use
Send *hi* from a number listed in ALLOW_FROM, choose a book and quantity, give your details and type *yes*.
Type *cancel* to stop an order. Use the admin page to send "Out for delivery".

## Duplicate SMS protection
A Firestore transaction claims each SMS before sending it, so the same SMS is not sent twice.
A failed delivery SMS can be retried by sending "Out for delivery" again. A failed confirmation SMS has no retry button.

## Limitation
Twilio trial SMS uses preset template text, so it does not show the real order ID.cd C:\project\shop-order-bot
git add .
git status