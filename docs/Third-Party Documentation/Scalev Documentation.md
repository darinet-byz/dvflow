# Scalev API v3 Technical Reference & Agent Integration Specification

This reference manual specifies the complete architecture, endpoints, authentication protocols, payload schemas, and event-driven integration models for Scalev API v3. Designed for software engineers, systems integrators, and AI agent developers, this specification provides technical documentation for building headless storefronts, automating catalog operations, executing order fulfillment workflows, processing webhook notifications, configuring privacy settings, and embedding conversion tracking across the Scalev commerce engine.

---

## 1. System Overview & Core Architecture

Scalev API v3 is a headless, RESTful commerce platform engineered for high-throughput storefront, customer management, and enterprise backend operations. All API operations are conducted over HTTPS under a single unified namespace.

### Base Base URL

```http
https://api.scalev.com
```

All API routes documented within this specification exist under the `/v3` version path (e.g., `https://api.scalev.com/v3/stores`).

### Core System Principles

1. **Direct Browser Execution**: Storefront API endpoints under `/v3/stores/{store_id}/public/*` are engineered for direct execution within end-user browsers. Placing storefront endpoints behind backend reverse proxies, middleware, or edge serverless functions is strictly anti-pattern; proxying client requests consolidates diverse end-user traffic onto shared server IP addresses, triggering rate limits, failing spam detection, and corrupting duplicate order protection mechanisms.
2. **Stateless Authentication**: Access control relies strictly on explicit authorization headers (Business API Keys, OAuth Bearer Tokens, Storefront Public Keys, or Customer JWTs).
3. **Decoupled Event Engine**: Real-time state synchronization is delivered asynchronously via signed HTTP POST webhooks, providing guaranteed at-least-once delivery with HMAC-SHA256 payload verification.

### Unified Response Format

Scalev API v3 standardizes all HTTP response payloads without using legacy wrapper envelopes. Single resources return the resource JSON object directly at the root, while collection responses distinguish between non-paginated arrays and cursor-paginated sets.

The table below outlines the core response envelopes utilized across the API surface.

| Response Pattern | HTTP Status | Payload Envelope Structure | Usage Context |
| :--- | :--- | :--- | :--- |
| **Single Resource** | 200 / 201 | Root JSON Object (`{ "id": "...", ... }`) | Direct entity reads, updates, or single creation calls |
| **Non-Paginated Collection** | 200 OK | `{ "data": [...], "is_paginated": false }` | Fixed lookups (shipping options, payment methods) |
| **Paginated Collection** | 200 OK | `{ "data": [...], "is_paginated": true, "has_next": true, "next_cursor": "...", "page_size": 25 }` | Open-ended lists (orders, catalog items, locations) |
| **Standard Error** | 4xx / 5xx | `{ "error": "...", "error_code": "..." }` | Validation failures, rate limits, authorization rejections |

#### Single Resource Response Example

```json
{
  "id": "01948092-9b80-7f91-b23d-1a8686278331",
  "order_id": "250130JQHFZG",
  "status": "pending",
  "payment_status": "unpaid",
  "gross_revenue": "168724.00",
  "created_at": "2025-01-29T20:28:08Z"
}
```

#### Non-Paginated Collection Response Example

```json
{
  "data": [
    {
      "courier_service_id": 123,
      "courier_code": "jne",
      "service_code": "REG",
      "name": "Regular",
      "cost": 12000,
      "etd": "2-3"
    }
  ],
  "is_paginated": false
}
```

#### Paginated Collection Response Example

Large or open-ended collections utilize opaque, cursor-based pagination. Page navigation is controlled exclusively using `next_cursor` and `previous_cursor` query parameters. Client applications must never attempt to calculate numeric page numbers or fabricate cursor strings.

```json
{
  "data": [
    {
      "id": "01948092-9b80-7f91-b23d-1a8686278331",
      "name": "Product SKU Alpha"
    }
  ],
  "is_paginated": true,
  "has_next": true,
  "has_previous": false,
  "next_cursor": "eyJpZCI6MTAxLCJjcmVhdGVkX2F0IjoxNzEwMDAwMDAwfQ",
  "previous_cursor": null,
  "page_size": 25
}
```

#### Universal Error Response Format

Errors return standard HTTP status codes accompanied by a structured JSON object containing an `error` message and an optional string `error_code`.

```json
{
  "error": "The requested API scope is missing from your key permissions.",
  "error_code": "insufficient_permissions"
}
```

---

## 2. Authentication & Authorization Framework

Scalev API v3 enforces four distinct authentication schemes depending on the target endpoint family. Developers must select the exact credential model matching their application tier.

The following matrix summarizes authorization requirements across all Scalev API route families.

| Authentication Family | Applicable Route Surface | Header / Credentials Required | Target Audience |
| :--- | :--- | :--- | :--- |
| **Business API Keys** | Machine-to-Machine `/v3/*` | `Authorization: Bearer sk_...` or `rk_...` | Backend Services, Cron Jobs, Internal Automation |
| **OAuth 2.0 Bearer** | Merchant-Authorized `/v3/*` | `Authorization: Bearer ACCESS_TOKEN` | Third-Party Apps, Integrations, MCP Assistants |
| **Storefront Public API** | Browser Public `/v3/stores/{store_id}/public/*` | `X-Scalev-Storefront-Api-Key: sfpk_...` | Public Single Page Apps, Headless Storefronts |
| **Customer JWT** | Signed-in Customer `/v3/stores/{store_id}/customers/me/*` | `Authorization: Bearer CUSTOMER_JWT` | Customer Account Portals, Subscriber Apps |

### 2.1 Machine Authentication with API Keys

Business API Keys are configured in the Scalev Dashboard under **Settings > Developers > API Keys** (`/setting/developers/api-keys`). A business account can maintain at most 10 active API keys simultaneously. API Keys are passed in the `Authorization` request header using Bearer format.

```http
Authorization: Bearer sk_your_secret_key_here
```

API Keys are categorized into two structural types:

1. **Secret Keys (`sk_...`)**: Full-access machine credentials providing complete scope coverage across machine-eligible business endpoints. Secret keys ignore scope configuration settings. They must be stored in secure environment variables or secret managers and never exposed in browser or mobile code.
2. **Restricted Keys (`rk_...`)**: Scope-limited machine credentials restricted to explicitly assigned permission scopes (e.g., `order:read`, `product:list`, `business:read`). Requests attempting actions outside assigned scopes are rejected with HTTP 403 Forbidden (`{ "error": "Forbidden" }`).

### 2.2 OAuth 2.0 Authorization Code Flow with PKCE

Integrations acting on behalf of third-party Scalev merchants must authenticate using OAuth 2.0 Authorization Code with Proof Key for Code Exchange (PKCE) using the `S256` code challenge method.

#### OAuth Infrastructure Endpoints

- **Frontend Authorization URL**: `https://app.scalev.com/oauth/authorize`
- **API Base URL**: `https://api.scalev.com`
- **Machine OAuth API Surface**: `https://api.scalev.com/v3/oauth/*`

#### Step-by-Step Authorization Sequence

1. **PKCE Parameter Generation**: The client application generates a cryptographically random `code_verifier` (43–128 characters) and computes the `code_challenge` using SHA-256 and Base64-URL encoding.
2. **Browser Redirection**: The client redirects the merchant browser to the authorization entrypoint:
   ```http
   GET https://app.scalev.com/oauth/authorize?client_id=YOUR_CLIENT_ID&redirect_uri=YOUR_REDIRECT_URI&response_type=code&state=RANDOM_STATE_STRING&code_challenge=CODE_CHALLENGE&code_challenge_method=S256
   ```
3. **Merchant Consent**: The merchant authenticates on Scalev, selects one or more connected businesses, and approves requested scopes.
4. **Authorization Code Callback**: Scalev redirects the browser back to the registered `redirect_uri` with an authorization code valid for 10 minutes:
   ```http
   GET https://your-app.example.com/oauth/callback?code=AUTHORIZATION_CODE&state=RANDOM_STATE_STRING
   ```
5. **Token Exchange**: The backend exchanges the authorization code for access and refresh tokens:
   ```http
   POST https://api.scalev.com/v3/oauth/token
   Content-Type: application/json

   {
     "grant_type": "authorization_code",
     "code": "AUTHORIZATION_CODE",
     "code_verifier": "CODE_VERIFIER",
     "client_id": "YOUR_CLIENT_ID",
     "client_secret": "YOUR_CLIENT_SECRET"
   }
   ```
   **Response Payload**:
   ```json
   {
     "access_token": "ACCESS_TOKEN_STRING",
     "refresh_token": "REFRESH_TOKEN_STRING",
     "token_type": "Bearer",
     "expires_in": 3600
   }
   ```
6. **Multi-Business Selection**: Call `GET /v3/me` to inspect active connected businesses (`connected_businesses[]`). For OAuth tokens granting access to multiple merchant businesses, business-scoped requests must explicitly pass the `b_uid` query parameter (e.g., `GET /v3/orders?b_uid=ABC123`).
7. **Token Refresh & Lifecycle**: Access tokens expire in 1 hour; refresh tokens expire in 30 days. Exchanging a refresh token via `POST /v3/oauth/token` (`grant_type: "refresh_token"`) returns a new access token and a rotated refresh token. Client backend storage must replace both tokens immediately upon receipt.

### 2.3 Storefront Public Authentication

Public storefront runtime routes under `/v3/stores/{store_id}/public/*` require a publishable Storefront API Key generated in store settings.

```http
X-Scalev-Storefront-Api-Key: sfpk_live_example_key
```

Anonymous shoppers maintain guest cart state across page reloads using the `X-Scalev-Guest-Token` header. The guest token is issued by the server in response headers on the first cart interaction (`GET /public/cart` or `POST /public/cart/items`) and must be stored in browser `localStorage` and echoed back on subsequent cart and checkout calls.

```http
X-Scalev-Guest-Token: 7e7f8c12-2e1d-4b31-97ad-5ca4f8d1c2d0
```

### 2.4 Customer Authentication Model

Customer identity management operates under `/v3/stores/{store_id}/public/auth/*` for sign-in and `/v3/stores/{store_id}/customers/me/*` for account management.

1. **Sign-In Request**:
   ```http
   POST /v3/stores/{store_id}/public/auth/login
   Content-Type: application/json

   {
     "email": "customer@example.com",
     "password": "customer-password"
   }
   ```
2. **OTP Branching**: If the store mandates One-Time Password verification, the response returns `{ "message": "If this email exists in our system, an OTP has been sent to it." }`. The application must prompt for the code and invoke `POST /v3/stores/{store_id}/public/auth/otp/verify` with payload `{ "email": "...", "otp": "123456" }`.
3. **Customer JWT Handling**: Successful authentication returns an access JWT (expires in 900 seconds) and a refresh JWT (expires in 30 days). Access tokens are passed in the HTTP Authorization header (`Authorization: Bearer <customer_access_token>`). Refresh tokens rotate single-use tokens via `POST /public/auth/jwt/refresh`. Logout revokes tokens via `POST /public/auth/jwt/blacklist`.

---

## 3. Catalog & Product Management API

The Scalev catalog engine manages digital products, physical items, and bundle price options. Backend systems manage catalog entities through business-authenticated endpoints.

### 3.1 Catalog Data Structures

#### Variant Schema (`variant_unique_id`)

The product variant is the fundamental purchasable unit for individual items.

```json
{
  "id": 494535,
  "unique_id": "variant_Wifko5BIJbnQoo9LPAiJ63Kv",
  "name": "Default Variant",
  "fullname": "Event Ticket - Standard Pass",
  "sku": "EVT-STD-001",
  "price": 150000,
  "available_qty": 100
}
```

#### Bundle Price Option Schema (`bundle_price_option_unique_id`)

Bundle price options represent pre-packaged combinations of products sold at promotional tiers.

```json
{
  "id": 31925,
  "unique_id": "bpo_FN9odhpi1VOF7FLxMhtiWdJo",
  "name": "VIP Group Package (5 Tickets)",
  "price": 650000
}
```

### 3.2 Programmatic Catalog Endpoint Operations

Backend systems access catalog management using business API keys or OAuth tokens with `product:list`, `product:read`, `bundle:list`, and `bundle:read` scopes.

```http
GET /v3/stores/simplified
GET /v3/stores/{store_id}/products
GET /v3/stores/{store_id}/variants/{variant_id}
GET /v3/stores/{store_id}/bundles
GET /v3/stores/{store_id}/bundles/{bundle_id}
GET /v3/stores/{store_id}/bundle-price-options/{id}
```

When integrating event management platforms, backend systems call product creation endpoints to create digital variants dynamically. By programmatically iterating over store contexts, applications can assign unique product links and variants to distinct event dates, venues, or advertisers.

---

## 4. Landing Pages & HTML Mode Runtime Engine

Scalev allows merchants and backend applications to deploy landing pages authored in custom HTML, CSS, and JavaScript via HTML Mode (`render_mode: "html_mode"`).

### 4.1 Programmatic Page Creation via API

Backend services create landing pages and publish initial display versions in a single request using `POST /v3/pages`.

```http
POST /v3/pages
Authorization: Bearer sk_your_api_key
Content-Type: application/json

{
  "name": "Exclusive Concert Ticket Launch",
  "slug": "concert-launch-2026",
  "is_published": true,
  "page_display": {
    "render_mode": "html_mode",
    "html_document": "<!doctype html><html lang=\"id\"><head><title>Launch</title></head><body><main><h1>Buy Tickets</h1><button id=\"checkout-btn\">Order Now</button></main></body></html>",
    "csp_policy": {
      "connect_src": ["https://api.scalev.com"],
      "script_src": ["'self'"]
    },
    "meta": { "lang": "id" },
    "form_display": {
      "store_id": 123,
      "variant_ids": [494535],
      "bundle_price_option_ids": [],
      "after_submit_event": "success_page"
    }
  }
}
```

### 4.2 The `window.Scalev` Browser Runtime Interface

Published HTML Mode pages inject the global `window.Scalev` JavaScript object before trailing body scripts. Frontend applications use this SDK to interface with commerce data, location lookups, checkout execution, and prefill management.

#### 1. Page & Store Data Inspection

Synchronously retrieves public context, available store products, bundle options, and active payment methods.

```javascript
const scalevData = window.Scalev.data.get();
const store = scalevData.store;
const paymentOptions = store.paymentMethodOptions || [];

// Render payment methods dynamically
paymentOptions.forEach(method => {
  console.log(`Payment Option: ${method.display}, Value: ${method.value}, Logo: ${method.logoUrl}`);
});
```

> **Forced PayLink Runtime Rule**: When `store.isPaymentLinkEnabled` is `true`, PayLink is forced business-wide for that page. `store.paymentMethodOptions` returns an empty array, every order is generated as `payment_link`, and custom frontend forms MUST omit payment selection interfaces entirely.

#### 2. Cascading Location Search

Provides address lookups for shipping calculation and location selection.

```javascript
// Search location by keyword
const locations = await window.Scalev.location.search({ search: "Cempaka Putih" });

// Cascading hierarchy lookup
const provinces = await window.Scalev.location.provinces({ search: "DKI" });
const cities = await window.Scalev.location.cities(provinces[0].id);
const subdistricts = await window.Scalev.location.subdistricts(cities[0].id);
const postalCodes = await window.Scalev.location.postalCodes(subdistricts[0].id);
```

#### 3. Shipping Options & Summary Calculation

```javascript
const shippingOptions = await window.Scalev.checkout.shippingOptions({
  paymentMethod: "bank_transfer",
  destination: { subdistrictId: 9089, postalCode: "10510" },
  items: [{ type: "product", variantUniqueId: "variant_xxx", quantity: 1 }]
});

const summary = await window.Scalev.checkout.estimateSummary({
  destination: { subdistrictId: 9089, postalCode: "10510" },
  items: [{ type: "product", variantUniqueId: "variant_xxx", quantity: 1 }],
  paymentMethod: "bank_transfer",
  shipping: shippingOptions[0]
});
```

#### 4. Order Creation & Navigation Execution

`Scalev.checkout.createOrder()` validates form input, creates the order, and returns the order object containing `redirectUrl`.

```javascript
const orderPayload = {
  customer: {
    name: "John Doe",
    phone: "6281234567890",
    email: "john@example.com"
  },
  destination: {
    address: "Jl. Sudirman No. 45",
    subdistrictId: 9089,
    postalCode: "10510"
  },
  items: [{ type: "product", variantUniqueId: "variant_xxx", quantity: 1 }],
  paymentMethod: "va_bca",
  shipping: shippingOptions[0]
};

try {
  const order = await window.Scalev.checkout.createOrder(orderPayload);
  
  // Execute mandatory After-Checkout navigation using redirectUrl
  const targetUrl = typeof order.redirectUrl === "string" ? order.redirectUrl.trim() : "";
  if (targetUrl) {
    if (window.self !== window.top) {
      window.parent.postMessage(targetUrl, "*");
    } else {
      window.location.assign(targetUrl);
    }
  }
} catch (error) {
  console.error("Order Creation Failed:", error.message);
}
```

### 4.3 After Checkout Redirect Destinations

The server resolves the precise post-checkout destination and supplies it in `order.redirectUrl`. Client code must open `order.redirectUrl` unchanged and never attempt to construct custom URLs or use deprecated fields such as `order.paymentUrl`.

The six editor-configurable redirect success types resolved server-side are:

1. `success_page`: Scalev hosted Payment Instructions page (`/o/{secret_slug}/success`).
2. `direct_to_whatsapp`: WhatsApp link pre-filled with visitor-to-store message assigned to sales rotators.
3. `direct_to_custom_whatsapp`: WhatsApp link directed to a fixed phone number.
4. `other_page`: Redirection to another specified Scalev landing page.
5. `order_page`: Public order summary or invoice view (`/o/{secret_slug}`).
6. `custom_url`: Custom external URL specified in editor settings.

---

## 5. Storefront & Checkout Engine

### 5.1 Programmatic Order Creation API (`POST /v3/orders`)

Backend integrations create digital or physical orders programmatically using machine authentication (`Authorization: Bearer sk_...`).

#### Digital Product Order Request Payload

```http
POST /v3/orders
Authorization: Bearer sk_your_api_key
Content-Type: application/json

{
  "store_unique_id": "store_vlzpML8edzxO5roOdV7Oyfn6",
  "customer_name": "Jane Doe",
  "customer_phone": "628123456789",
  "customer_email": "jane.doe@example.com",
  "ordervariants": [
    {
      "quantity": 1,
      "variant_unique_id": "variant_Wifko5BIJbnQoo9LPAiJ63Kv"
    }
  ],
  "payment_method": "payment_link"
}
```

#### Physical Product Order Request Payload

Physical product orders require explicit shipping destination parameters, warehouse assignments, courier codes, and calculated shipping fees.

```http
POST /v3/orders
Authorization: Bearer sk_your_api_key
Content-Type: application/json

{
  "store_unique_id": "store_vlzpML8edzxO5roOdV7Oyfn6",
  "customer_name": "Jane Doe",
  "customer_phone": "628123456789",
  "customer_email": "jane.doe@example.com",
  "ordervariants": [
    {
      "quantity": 1,
      "variant_unique_id": "variant_Wifko5BIJbnQoo9LPAiJ63Kv"
    }
  ],
  "payment_method": "payment_link",
  "address": "Jl. Pegangsaan Timur No. 28",
  "location_id": 9089,
  "postal_code": "10510",
  "warehouse_unique_id": "warehouse_FN9odhpi1VOF7FLxMhtiWdJo",
  "courier_service_id": 123,
  "shipping_cost": 20000,
  "shipment_provider_code": "lincah"
}
```

#### Retrieving `redirect_url` for Business API Orders

The business-authenticated `POST /v3/orders` response returns canonical order IDs (`id` UUIDv7 and business `order_id`) and `secret_slug`, but omits the server-calculated `redirect_url`. To obtain `redirect_url` for business-created orders:

1. Extract `secret_slug` and `store_unique_id` from the creation response.
2. Call the public order endpoint using the Storefront API Key:
   ```http
   GET /v3/stores/{store_id}/public/orders/{secret_slug}
   X-Scalev-Storefront-Api-Key: sfpk_...
   ```
3. Read `redirect_url` from the public order response and redirect the buyer.

### 5.2 Deferred Payment Execution via PayLink (`payment_link`)

When an order specifies `"payment_method": "payment_link"`, Scalev creates an unpaid order and generates a hosted PayLink page. The buyer selects the final payment method (Virtual Account, E-Wallet, QRIS, Manual Bank Transfer) directly on the PayLink page. Once paid, the order updates its `payment_method` to the concrete method utilized while preserving `is_from_payment_link: true` for audit tracking.

### 5.3 Checkout Intents & Abandoned Recovery Engine

Checkout intents capture partial form entries before an order is committed, allowing merchants to track drop-offs and recover abandoned checkouts.

```http
POST /v3/stores/{store_id}/public/checkout-intents
X-Scalev-Storefront-Api-Key: sfpk_...
Content-Type: application/json

{
  "client_session_id": "e9b73e6d-b9a6-4e24-9228-4ad39b63e8cc",
  "form_widget_id": "storefront-checkout",
  "recaptcha_token": "<recaptcha-token>",
  "fields": {
    "customer_name": "Budi Santoso",
    "customer_email": "budi@example.com",
    "customer_phone": "08123456789"
  },
  "items": [{ "type": "variant", "variant_id": 101, "quantity": 2 }]
}
```

#### Token Lifecycle & Recovery Mechanism

- **Autosave Intent Token (`cit_...`)**: Issued upon intent initialization (`POST /public/checkout-intents`) and valid for 24 hours. Used in the `X-Scalev-Checkout-Intent-Token` header to authorize periodic `PATCH` snapshot updates.
- **Prefill Recovery Token (`cip_...`)**: Included within `recovery_url` generated for abandoned checkouts (`GET /v3/checkout-intents?status=abandoned`). Valid for 30 days. When opened by a returning buyer, calling `GET /v3/checkout-intents/prefill?checkout_intent_prefill_token=cip_...` restores saved form fields and items without exposing write capability.

---

## 6. Webhook Event System & Security Specification

Scalev Webhooks deliver real-time HTTP POST notifications when key business events occur.

### 6.1 Webhook Configuration & Setup

1. Subscription Plan Requirement: Webhook features require an active **Basic, Pro, or Ultimate** plan.
2. Setup Path: Configured in the Scalev Dashboard under **Settings > Developers > Webhooks**.
3. Initial Handshake Test: When saving active webhooks, Scalev dispatches a test payload (`business.test_event`). The client endpoint must return an immediate HTTP 2xx response to validate activation.
4. **Apps Webhooks Particulars**: Applications receiving webhooks on behalf of authorizing merchants receive requests signed using **the business's own Signing Secret** (rather than the user's secret). Deliveries include the `X-Scalev-App-Id` HTTP header to identify the target application.

### 6.2 HMAC-SHA256 Signature Verification Specification

Scalev signs every webhook request payload using HMAC-SHA256 and transmits the Base64-encoded signature in the `X-Scalev-Hmac-Sha256` HTTP header. Receiving servers MUST calculate the expected HMAC signature over the **exact raw request body bytes** before parsing JSON and compare signatures in constant time.

```
Header Name: X-Scalev-Hmac-Sha256
Algorithm:   HMAC-SHA256(Signing_Secret, Raw_Request_Body_Bytes)
Encoding:    Base64
```

#### Node.js Express Verification Implementation

```javascript
import crypto from "node:crypto";
import express from "express";

const app = express();
const signingSecret = process.env.SCALEV_WEBHOOK_SIGNING_SECRET;

function verifyScalevSignature(rawBody, receivedSignature) {
  if (!signingSecret || !receivedSignature) return false;

  const expectedBuffer = crypto
    .createHmac("sha256", signingSecret)
    .update(rawBody)
    .digest();

  let receivedBuffer;
  try {
    receivedBuffer = Buffer.from(receivedSignature, "base64");
  } catch {
    return false;
  }

  return (
    receivedBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(receivedBuffer, expectedBuffer)
  );
}

app.post(
  "/webhooks/scalev",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const signature = req.get("X-Scalev-Hmac-Sha256");

    if (!Buffer.isBuffer(req.body) || !verifyScalevSignature(req.body, signature)) {
      return res.status(401).send("Invalid Webhook Signature");
    }

    const event = JSON.parse(req.body.toString("utf8"));
    
    // Store event.unique_id in database with UNIQUE constraint for idempotency
    try {
      await saveWebhookInbox(event.unique_id, event.event, event.data);
      return res.sendStatus(204);
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") {
        return res.sendStatus(204); // Duplicate event acknowledged safely
      }
      return res.sendStatus(500);
    }
  }
);
```

#### Python FastAPI / Flask Verification Implementation

```python
import hmac
import hashlib
import base64

def verify_scalev_webhook(raw_body_bytes: bytes, signature_header: str, signing_secret: str) -> bool:
    if not signing_secret or not signature_header:
        return False
        
    expected_bytes = hmac.new(
        signing_secret.encode('utf-8'),
        raw_body_bytes,
        hashlib.sha256
    ).digest()
    
    try:
        received_bytes = base64.b64decode(signature_header)
    except Exception:
        return False
        
    return hmac.compare_digest(expected_bytes, received_bytes)
```

### 6.3 Comprehensive Webhook Event Catalog

The table below catalogs all webhook events emitted by Scalev.

| Event Name | Triggering Condition | Data Payload Content | Primary Integration Use Case |
| :--- | :--- | :--- | :--- |
| `order.created` | New order is created in system | Full order data, destination address, line items | Order recording, presencing, initial inbox capture |
| `order.epayment_created` | E-payment transaction generated | Order metadata, payment gateway reference | E-payment initiation tracking |
| `order.updated` | Existing order details modified | Updated order state fields | Order synchronization |
| `order.deleted` | Order record deleted | Order ID, timestamp | Database cleanup |
| `order.status_changed` | Order workflow status changes | Status transition timestamps | Fulfillment workflow tracking |
| `order.payment_status_changed`| Payment status changes | Payment status history, gateway details | Audit logging |
| `order.spam_created` | Order marked as spam by AI/admin | Order details, spam score | Fraud prevention |
| `payment.received` | Payment status becomes `paid` or `settled` | Order ID, customer details, payment method | **Fulfillment & access provisioning** |
| `payment.failed` | Payment status becomes `conflict` | Order ID, failure metadata | Support alerting |
| `checkout_intent.abandoned` | Intent idle for 15+ minutes | Captured fields, recovery URL (`cip_...`) | Automated email remarketing |
| `checkout_intent.completed` | Intent linked to created order | Intent snapshot, linked order ID | Conversion funnel analytics |

#### `order.created` Data Schema Payload Example

```json
{
  "id": "01948092-9b80-7f91-b23d-1a8686278331",
  "order_id": "250130JQHFZG",
  "secret_slug": "WjCc_Jk-EK2F8xLCseNKfjFIaESbm9-W2RZvRaas",
  "status": "pending",
  "payment_status": "unpaid",
  "payment_method": "bank_transfer",
  "gross_revenue": "168724.00",
  "net_revenue": "149724.00",
  "product_price": "150000.00",
  "shipping_cost": "19000.00",
  "destination_address": {
    "name": "Budi Santoso",
    "phone": "628112345678",
    "email": "budi@example.com",
    "address": "Jl. Merdeka No. 1",
    "subdistrict": "Gayungan",
    "city": "Kota Surabaya",
    "province": "Jawa Timur",
    "postal_code": "60235"
  },
  "orderlines": [
    {
      "quantity": 1,
      "product_name": "Concert VIP Pass",
      "variant_unique_id": "variant_Wifko5BIJbnQoo9LPAiJ63Kv",
      "variant_sku": "VIP-001",
      "variant_price": "150000.00"
    }
  ],
  "created_at": "2025-01-29T20:28:08Z"
}
```

#### `payment.received` Data Schema Payload Example

```json
{
  "id": "01948092-9b80-7f91-b23d-1a8686278331",
  "order_id": "250130JQHFZG",
  "payment_status": "paid",
  "payment_method": "va_bca",
  "paid_time": "2025-01-29T20:30:14Z",
  "customer_id": 28024,
  "financial_entity": {
    "code": "bca",
    "name": "Bank Central Asia"
  }
}
```

*Note: The `payment.received` payload identifies the order and payment state but excludes `orderlines`. Systems performing variant-specific fulfillment must subscribe to `order.created` and store `orderlines` mapped to `id` for joint processing upon receiving `payment.received`.*

---

## 7. Advertising Conversion & Pixel Tracking API

Scalev provides server-side advertising conversion relay endpoints for Meta, TikTok, and Kwai (SnackVideo). This architecture enables browser pixel deduplication alongside Conversions API (CAPI) server events.

### 7.1 Server Relay Analytics Endpoints

Public conversion endpoints operate under store context using the publishable Storefront API Key:

```http
POST /v3/stores/{store_id}/public/analytics/meta/events
POST /v3/stores/{store_id}/public/analytics/tiktok/events
POST /v3/stores/{store_id}/public/analytics/snackvideo/events
```

Header Requirement: `X-Scalev-Storefront-Api-Key: sfpk_...`. Endpoints return HTTP 204 No Content upon accepting events for asynchronous processing.

### 7.2 Click & Attribution Parameter Storage

Frontends capture click parameters immediately upon boot and persist them in browser cookies for 7 to 90 days.

The following table summarizes ad click parameter storage requirements across platforms.

| Ad Platform | Query Parameter | Cookie Name | Target Destination |
| :--- | :--- | :--- | :--- |
| **Meta (Facebook)** | `fbclid` | `_fbc` (90 days) | Meta Conversions API |
| **Meta Browser ID** | *Generated if missing* | `_fbp` (90 days) | Meta Conversions API |
| **TikTok** | `ttclid` | `_ttclid` (7 days) | TikTok Events API |
| **TikTok Browser ID** | *Set by TikTok Pixel* | `_ttp` | TikTok Events API |
| **SnackVideo / Kwai** | `click_id` | `_kwai_click_id` (7 days) | SnackVideo Events API |

### 7.3 Deduplication Protocol (`event_id`)

To prevent double-counting conversions in Meta and TikTok, frontends MUST generate a single unique `event_id` per shopper action and pass that exact ID to both the browser pixel SDK and the Scalev Server Analytics API payload.

- **Interaction Events** (PageView, AddToCart, InitiateCheckout): Generate a random UUID string (e.g., `add_to_cart_e9b73e6d-b9a6-4e24-9228`).
- **Order Purchase Events**: Use a deterministic ID string derived from order attributes (e.g., `${order.order_id}-Purchase-FORM`).

### 7.4 Meta Conversion Payload Structure Example

```json
{
  "event_source_url": "https://shop.example.com/products/vip-ticket",
  "referrer_url": "https://facebook.com/",
  "user_data": {
    "country": "id",
    "em": "buyer@example.com",
    "ph": "628123456789",
    "fbc": "fb.1.1710000000000.fbclid_value",
    "fbp": "fb.1.1710000000000.1234567890",
    "external_id": "customer_28024"
  },
  "events": [
    {
      "event_id": "250130JQHFZG-Purchase-FORM",
      "event_name": "Purchase",
      "parameters": {
        "content_ids": ["variant_Wifko5BIJbnQoo9LPAiJ63Kv"],
        "content_type": "product",
        "value": 150000,
        "currency": "IDR"
      }
    }
  ],
  "variants": [
    {
      "variant_unique_id": "variant_Wifko5BIJbnQoo9LPAiJ63Kv",
      "quantity": 1
    }
  ]
}
```

---

## 8. Web Analytics & Privacy Configuration API

### 8.1 Web Analytics & Revenue Attribution Endpoints

Scalev Web Analytics provides reporting endpoints for traffic analysis, user navigation paths, order funnels, and UTM revenue attribution under `/v3/web-analytics/*`. All reporting endpoints require machine authentication (`Authorization: Bearer <token>`) with scope `web_analytics:read`.

The table below catalogs primary Web Analytics reporting endpoints.

| Endpoint GET Path | Primary Metric / Report Delivered | Key Query Parameters |
| :--- | :--- | :--- |
| `/v3/web-analytics/traffic` | Daily views, visitors, and sessions breakdown | `from`, `to`, `timezone`, `store_id` |
| `/v3/web-analytics/order-funnel` | Pageview-to-Order and Pageview-to-Paid Conversion | `from`, `to`, `entity_type`, `entity_id` |
| `/v3/web-analytics/journey` | Page-to-page transition flow counts | `from`, `to`, `timezone`, `limit` |
| `/v3/web-analytics/source-revenue` | UTM Campaign/Source first-touch traffic vs paid order revenue | `from`, `to`, `utm_type`, `timezone` |

### 8.2 Customer Privacy Settings API

Business administrators manage consent requirements across geographic jurisdictions using `/v3/customer-privacy`.

- **Read Settings**: `GET /v3/customer-privacy` (Requires scope `business:read`). Returns integer `revision` and current ISO 3166-1 alpha-2 country codes for `analytics_consent_countries` and `marketing_consent_countries`.
- **Update Settings**: `PATCH /v3/customer-privacy` (Requires scope `business:update`). Must include the exact current integer `revision` and complete lists for both consent categories. If another modification occurred concurrently, the API returns **HTTP 409 Conflict** (`error_code: "customer_privacy_conflict"`).

---

## 9. Model Context Protocol (MCP) Integration Specification

Scalev provides an official remote Model Context Protocol (MCP) connector to enable AI assistants (ChatGPT, Claude, Claude Code, Codex, OpenClaw) to securely execute API actions against merchant accounts.

### MCP Infrastructure Coordinates

- **Remote MCP Server URL**: `https://mcp.scalev.com/mcp`
- **OAuth Issuer Authorization Base**: `https://api.scalev.com/v3/oauth`
- **Browser Consent Page**: `https://app.scalev.com/oauth/authorize`

### Exposed Tool Categories

The Scalev MCP server exposes 25 structured tools including:

1. `get_me`: Returns authenticated user profile, active app details, and connected business UUIDs.
2. `search`: Discovers available API endpoints, parameters, and required permission scopes.
3. `get`: Executes safe HTTP GET business API calls.
4. `execute_safe`: Executes non-destructive non-GET operations (creation, metadata updates, status changes).
5. `execute_destructive`: Executes destructive operations (deletions, cancellations, revocations).
6. Semantic Tools: Dedicated helper tools for Landing Pages (`list_landing_pages`, `create_landing_page`, `create_landing_page_display`), Orders (`list_orders`, `create_order`, `change_order_status`), and Documentation (`get_docs`).

AI assistants connecting to accounts with multiple connected businesses MUST supply `business_unique_id` in top-level tool parameters on every business-scoped tool invocation.

---

## 10. System Rate Limits, Error Handling & Production Rules

### 10.1 Rate Limiting Specifications

Scalev enforces multi-tier rate limiting depending on the authentication context.

The table below details rate limit buckets and response metadata headers.

| Request Category | Rate Limit Quota | Rate Limit Headers |
| :--- | :--- | :--- |
| **Machine Business APIs** (API Keys & OAuth Tokens) | 10,000 requests / hour per key<br>100 requests / 10 seconds burst | `X-Ratelimit-Limit`<br>`X-Ratelimit-Remaining`<br>`X-Ratelimit-Reset` |
| **Storefront Public APIs** (`sfpk_...` & Guest Tokens) | IP / Client Bucket Limiter | `X-Ratelimit-Limit`<br>`X-Ratelimit-Remaining`<br>`X-Ratelimit-Reset` |
| **Web Analytics Reports** | 600 requests / hour per credential | Standard rate headers |

Exceeding rate limits returns **HTTP 429 Too Many Requests**. Client applications must inspect rate limit headers and execute exponential backoff with jitter upon encountering 429 status codes.

### 10.2 HTTP Status Code Matrix

- `200 OK`: Request succeeded; entity returned.
- `201 Created`: Resource created successfully.
- `204 No Content`: Action succeeded with no response body (webhooks, blacklist, analytics).
- `400 Bad Request`: Malformed JSON, invalid parameters, or invalid pagination cursor.
- `401 Unauthorized`: Missing or invalid API key, expired OAuth token, or bad webhook HMAC signature.
- `403 Forbidden`: Authenticated user or key lacks required scopes or store permissions.
- `404 Not Found`: Resource or store endpoint does not exist.
- `409 Conflict`: Revision conflict (e.g., outdated customer privacy revision or duplicate state update).
- `422 Unprocessable Entity`: Validation failure on payload fields.
- `429 Too Many Requests`: Rate limit threshold exceeded.
- `5xx Server Error`: Internal system error.

### 10.3 Production Integration Checklist

1. **Security & Secrets**: Never expose Secret API Keys (`sk_...`), OAuth App Client Secrets, or Webhook Signing Secrets in frontend JavaScript or public repositories.
2. **Webhook Verification**: Verify HMAC-SHA256 signatures on raw byte streams before parsing JSON payloads.
3. **Webhook Idempotency**: Store `event.unique_id` in database tables with unique constraints. Ensure event handlers process duplicate events safely without duplicate fulfillment.
4. **Checkout Navigation**: Always navigate browsers using `order.redirectUrl` returned by `createOrder()` or public order lookups. Never fallback to deprecated `payment_url`.
5. **Deduplicate Ad Conversions**: Match browser pixel `eventID` / `event_id` with server CAPI event IDs. Use deterministic order IDs (`${order_id}-Purchase-FORM`) for purchase events.
