# Quickzy ↔ Pharmone: sending delivery orders

Written for: Pharmone developers building the order send from Pharmone.

## What Pharmone does

When a pharmacy order is ready for collection, Pharmone sends it to Quickzy. Quickzy works out the delivery fee, collects the order from the pharmacy and delivers it. Pharmone keeps taking payment for the medicines itself. **Pharmone never sends prices, and Quickzy never charges for medicines.**

## Endpoint

```
POST https://<quickzy-domain>/api/integrations/orders
Authorization: Bearer <PHARMONE_API_KEY>
Content-Type: application/json
```

**Getting a key:** Quickzy's admin creates the key in the Quickzy admin panel (Pharmacy Payments → Partner API keys) and sends it to you once. It looks like `qzk_live_…`. Keep it on your server only and never put it in a browser or app. If it is lost or leaked, ask Quickzy to revoke it and issue a new one.

Quickzy will also give you the live domain.

## Request body

```json
{
  "sourceOrderId": "PH-10025",
  "pickup": {
    "locationId": "PHARMACY-001",
    "name": "Pharmone Pharmacy Bethnal Green",
    "address": { "line1": "12 Cambridge Heath Road", "city": "London", "postcode": "E2 9NP" },
    "contactPhone": "02070000000"
  },
  "dropoff": {
    "customerName": "Jane Doe",
    "address": { "line1": "4 Park Road", "city": "London", "postcode": "NW1 6XE" },
    "contactPhone": "07700900000"
  },
  "patientNotes": "Ring the bell, leave with reception if no answer.",
  "parcel": { "weightKg": 1, "contentsDescription": "Prescription medicines" },
  "deliveryRequirements": { "deliveryType": "PHARMACY_DELIVERY", "collectionReady": true }
}
```

| Field | Required | Rules |
|---|---|---|
| `sourceOrderId` | yes | Your order number. Letters, numbers, `-` and `_` only, max 64. Sending the same value twice is safe (see Duplicates). |
| `pickup.locationId` | yes | Your pharmacy location ID. |
| `pickup.name` | yes | Pharmacy name, 2–120 characters. |
| `pickup.address.line1` | yes | 3–200 characters. |
| `pickup.address.postcode` | yes | A London postcode, e.g. `E2 9NP`. |
| `pickup.address.city` | no | Defaults to `London`. |
| `pickup.contactPhone` | yes | 6–30 characters. |
| `dropoff.customerName` | yes | 2–120 characters. |
| `dropoff.address.line1` / `postcode` | yes | As above. Postcode must be inside London coverage. |
| `dropoff.contactPhone` | yes | 6–30 characters. |
| `patientNotes` | no | Up to 1000 characters. Only send what the driver needs to deliver. |
| `parcel.weightKg` | no | 0–30 kg, default 1. Heavier parcels are refused. |
| `parcel.contentsDescription` | no | Default "Pharmacy order". |
| `deliveryRequirements.collectionReady` | yes | Must be `true`. Only send orders the pharmacy has finished preparing. |

**Do not send** prices, card details, prescription images or clinical records.

## Responses

**201 Created**: order accepted, waiting for payment.

```json
{
  "success": true,
  "duplicate": false,
  "deliveryReference": "PH-PH-10025",
  "sourceOrderId": "PH-10025",
  "deliveryFeeGbp": 10.3,
  "paymentStatus": "PENDING_PAYMENT",
  "paymentInstructions": {
    "method": "BANK_TRANSFER",
    "accountName": "…",
    "sortCode": "…",
    "accountNumber": "…",
    "reference": "PH-PH-10025"
  }
}
```

Show `deliveryFeeGbp` and the bank details to the pharmacy owner. The owner pays that amount by bank transfer, using `reference` as the payment reference.

**200 OK, duplicate**: this `sourceOrderId` was already received. Nothing new was created. Treat it as success.

**400 Bad Request**: the body is not valid JSON, or a field is wrong. `details` lists each field and what is wrong with it.

**401 Unauthorized**: the API key is missing or wrong.

**422 Unprocessable**: the postcode is outside London, no driving route exists, or the parcel is over the weight limit. Fix the data and resend the same `sourceOrderId` only if it was never accepted.

**503 Service Unavailable**: the route could not be calculated. Retry after a short wait with the same body.

**500**: something went wrong on Quickzy's side. Retry later with the same body.

Error bodies look like `{ "success": false, "error": "…", "details": … }`.

## Duplicates and retries

`sourceOrderId` is the idempotency key. You can resend the same request safely: a repeat returns `200` with `"duplicate": true`. Do not change the `sourceOrderId` to retry.

## Example

```bash
curl -X POST "https://<quickzy-domain>/api/integrations/orders" \
  -H "Authorization: Bearer $PHARMONE_API_KEY" \
  -H "Content-Type: application/json" \
  -d @order.json
```

## Payment flow (for your staff)

1. Quickzy returns the delivery fee and bank details.
2. The pharmacy owner pays by bank transfer with the reference shown.
3. The owner logs in to Quickzy, opens their orders and enters the bank transfer reference.
4. Quickzy's admin checks the bank statement and confirms the payment.
5. Only then does Quickzy dispatch a driver.

## Not built yet

- **Status updates back to Pharmone** (driver assigned, collected, delivered, returned) are not sent yet. Pharmone will need a webhook URL and a signing secret when that is built. Until then, Pharmone can show the status to pharmacy staff only by checking with Quickzy.
- **Rate limits** on the endpoint are not yet in place.
- The field names above follow the agreed example. Quickzy may ask for changes once Pharmone's real payload is final.
