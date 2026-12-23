# Payments and launch checklist

Flyfate is delivered as a local practice installation. The business owner must provide an approved payment account, private configuration, verified inventory and a public HTTPS deployment for real checkout. No merchant credentials or customer database travel with this ZIP.

| FLYFATE_PAYMENTS | Customer experience | Required configuration |
| --- | --- | --- |
| demo | Local simulations with fictional details | No credentials |
| enquiry | Plans and agency requests | Public default with PUBLIC_URL |
| test | Razorpay test checkout | Test key ID, test key secret, separate webhook secret |
| links | Hosted payment link for a signed-in private quote | Business account ID, matching webhook secret, HTTPS origin |
| live | Integrated Razorpay checkout for agency inventory and private offers | Live key ID, live key secret, separate webhook secret, HTTPS origin |

Modes have separate listings and inventory. Changing modes does not turn an example into a live sale. The owner dashboard shows the current mode. Keep credentials, environment and merchant stable while orders or refunds remain outstanding. Gateway orders are bound to a fingerprint of the configured key ID. Reconcile and plan any key rotation before changing it. Do not run a demo alongside a production database.

## Integrated checkout

Use the business’s server-side `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`. The webhook secret must differ from the key secret. Use separate test and live deployments. Configure automatic capture in the business account and verify it in provider testing. The website confirms a booking only after a matching captured payment during the hold. It does not capture a merely authorised payment itself.

Flyfate calculates the total and creates the payment order on the server. The page opens Razorpay Standard Checkout. Card, bank and UPI authorisation details belong exclusively in the provider’s checkout. The server checks the signature, order ID, amount, currency and provider status. It also checks pending orders in the background. Refer to [Standard Checkout integration](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/), [Orders](https://razorpay.com/docs/api/orders/create/), [Payment details](https://razorpay.com/docs/api/payments/fetch-with-id/) and [Order payments](https://razorpay.com/docs/api/orders/fetch-payments/).

On the provider side, send event notifications to `https://YOUR-PUBLIC-HOST/api/razorpay/webhook` using the matching webhook secret. Enable payment.authorized, payment.captured, payment.failed, order.paid, payment.refunded, refund.created, refund.processed and refund.failed as available. Preserve the raw JSON request body and provider signature headers through the proxy. See [webhook validation and testing](https://razorpay.com/docs/webhooks/validate-test/).

## Hosted links without gateway API keys

This option is for an existing business Razorpay account and single-customer offers. It depends on signed webhooks and manual work in the business dashboard. There is no API-based payment lookup in this mode.

1. Supply the correct `RAZORPAY_ACCOUNT_ID` and a dedicated `RAZORPAY_WEBHOOK_SECRET` of at least 20 characters. Use the public HTTPS webhook URL above. Subscribe to payment_link.paid, payment_link.partially_paid, payment_link.expired, payment_link.cancelled and the refund events.
2. Start from an enquiry associated with a signed-in account. In the business dashboard, prepare a new standard INR payment link with the exact full quote amount, the enquiry ID as Reference ID and no instalments or partial payment. Check the destination merchant and expiry. See [Standard Payment Links](https://razorpay.com/docs/payments/payment-links/create/).
3. In the agency inbox open that enquiry, choose **Create a private offer**, enter the matching terms and amount, and supply the exact short URL in the `https://rzp.io/rzp/…` format. Confirm with the owner password. Do not share the link separately. The server cannot check its destination or value before the provider sends an event.
4. After the traveller opens payment, that link stays bound to one booking. Returning to the website never marks it paid. The server checks the merchant, reference, exact URL, order, full amount and captured payment against the signed [payment link event](https://razorpay.com/docs/webhooks/payment-links/).
5. The Flyfate inventory hold lasts 15 minutes. The business must cancel unused links in Razorpay when a hold expires or is released. Pausing an offer does not revoke an external link. Reconcile late, partial, missing and mismatched payments manually. Issue any full refund in the business dashboard. Flyfate listens for [refund events](https://razorpay.com/docs/webhooks/refunds/).

## Operating payments

- Before fulfilment, check the booking status, available supplier confirmation and provider records for any unresolved payment. Never use a customer screenshot as proof.
- If the browser closes, use **My bookings → Check payment status**. Wait for verification before retrying. A captured payment after the hold has expired goes to review. It cannot reclaim stock already sold to someone else.
- For integrated checkout, the owner can approve a full refund with password confirmation. The refund request uses a stable reference. A timeout requires checking the existing request before retrying. Review the [refund request](https://razorpay.com/docs/api/refunds/create-normal/) and [refund lookup](https://razorpay.com/docs/api/refunds/fetch-multiple-refund-payment/) contracts. Manual or partial refunds require reconciliation.
- The site does not contact suppliers, issue third-party tickets, calculate a separate tax invoice or automatically cancel supplier arrangements. The agency is responsible for those tasks and for customer communication outside the site.

## Before enabling sales

Use an isolated test deployment. Check a successful checkout, decline, interrupted browser, missing callback, delayed capture, duplicate webhook, expired hold, inventory contention, customer cancellation and completed refund. Check both mobile and desktop, the provider’s settlement record and the site’s owner report. Verify a backup restore and a customer support follow-up. Review the actual terms and checkout amount for every listing.

The included automated tests use simulated provider responses. They do not certify a real merchant account, issued payment URL, hosted iframe, webhook delivery or supplier fulfilment. Keep public checkout in enquiry mode until the business has completed these checks.
