# Privacy

**BorderWorth works without an account. Your shopping stays on your device.**

Last updated: 2026-07-27

---

## What is stored, and where

| Data                                       | Where                      | Leaves the device? |
| ------------------------------------------ | -------------------------- | ------------------ |
| Trips, travellers, departure/return times  | This device (AsyncStorage) | No                 |
| Basket items, prices, Canadian comparisons | This device                | No                 |
| Scan history (last 100)                    | This device                | No                 |
| Settings and preferences                   | This device                | No                 |
| Manual exchange rate                       | This device (SecureStore)  | No                 |
| Cached exchange rate                       | This device                | No                 |

There is no account, no login, and no user profile on any server. Nothing above is
transmitted anywhere.

---

## What leaves the device, and when

Only three things, and only when you take a specific action:

**1. Photos you take for label reading.** When you photograph a product or receipt, the
image is resized, re-encoded (which strips EXIF metadata including GPS), and sent over
HTTPS to a secure backend function that reads the text. It is **never stored**, **never
logged**, and is **deleted immediately after processing**. The local temporary files are
deleted too, including when extraction fails.

**2. Barcodes you scan.** The barcode number alone is sent to a product database to look
up the product name. No personal information accompanies it. Results are cached so the
same barcode is not looked up twice.

**3. Product names, when you search Canadian prices.** Only the product name, brand and
model — never your trip, your basket, or anything about you.

In **demo mode** (the default) even these do not happen. Everything runs on bundled sample
data with no network access at all.

---

## What is never collected

- Your name, email, phone number or address
- Your location — no GPS, no geolocation permission, and EXIF is stripped from photos
- Your payment information
- Your contacts, calendar or any other app's data
- Advertising identifiers
- A persistent tracking identifier of any kind

---

## Analytics

**Off by default.** Nothing is collected unless you turn on
**Settings → Data and privacy → Share anonymous usage data**.

The telemetry adapter ships as a no-op that reports itself disabled, so there is no code
path that transmits usage data while the setting is off.

---

## Permissions

| Permission    | Why                              | Optional?                                 |
| ------------- | -------------------------------- | ----------------------------------------- |
| Camera        | Scan barcodes, photograph labels | Yes — manual entry works fully without it |
| Photo library | Choose an existing product photo | Yes                                       |

Neither is required. The app is fully functional with both denied.

---

## Deleting your data

**Settings → Data and privacy → Delete all local data** erases every trip, basket item,
scan, setting and cached value from this device. It sweeps the whole `borderworth.v1`
storage namespace, so data written by older versions goes too.

Uninstalling the app also removes everything.

Because there is no account, there is nothing held on a server to request deletion of.

---

## Server-side data

If you connect the app to a BorderWorth backend, it stores:

- **Barcode lookup cache** — barcode number and product details, shared across all users
  to avoid repeated calls to free upstream services. Contains no personal information and
  cannot be linked to a person.
- **Exchange rate cache** — public Bank of Canada data.
- **Rate-limit counters** — a truncated SHA-256 hash of request headers. **No raw IP
  address or token is stored.**

That is all. There is no user table with anything in it, because there are no users.

---

## Third parties

| Service                | Receives                           | When                                 |
| ---------------------- | ---------------------------------- | ------------------------------------ |
| Bank of Canada (Valet) | Nothing — a public rate is fetched | Rate refresh                         |
| Open Food Facts        | A barcode number                   | Barcode scan, non-demo mode          |
| OpenAI                 | One photo, held transiently        | Photo scan, if configured            |
| Shopping-search API    | Product name/brand/model           | Canadian price search, if configured |
| Tax API                | State and ZIP                      | Tax lookup, if configured            |

The last three are optional and disabled unless an operator configures credentials.

---

## Children

BorderWorth is not directed at children and collects no personal information from anyone.

---

## Changes

Material changes will be reflected here and in the in-app privacy summary, with an updated
date at the top.

## Contact

support@borderworth.example
