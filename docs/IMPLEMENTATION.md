# Kept: Implementation

How Kept is built. What it does and why lives in `VISION.md`.

## 1. Architecture

```mermaid
flowchart LR
    User(["Household member<br/>voice, text, photo or document"])

    subgraph Clients["Clients"]
        direction TB
        Agent["User's AI assistant<br/>Claude, Gemini, ChatGPT…"]
        Bot["Messaging bot<br/>WhatsApp / Telegram"]
        Web["Web UI"]
        Scripts["Scripts & OpenAPI clients"]
    end

    subgraph Ledger["Kept"]
        direction TB
        MCP["MCP server<br/>tools, playbook"]
        API["REST API<br/>auth, validation, matching"]
        Sched["Scheduler<br/>repeats, updates, summary emails,<br/>year in review"]
        DB[("PostgreSQL")]
        MCP --> API
        API --> DB
        Sched --> DB
    end

    User --> Agent
    User --> Bot
    User --> Web
    Agent -- "MCP over HTTPS + OAuth2" --> MCP
    Bot -- "MCP" --> MCP
    Web -- "HTTPS, user login" --> API
    Scripts -- "HTTPS, API key" --> API
```

Every client calls Kept as one household member, and every request goes through the REST API, which authenticates the caller, validates the request, runs [matching](VISION.md#one-purchase-many-sources) and filters what the caller may see. The MCP server is the main way agents talk to the ledger. The web UI, scripts and anything that doesn't speak MCP use the REST API directly. One deployment serves many households from one PostgreSQL database, and the REST API scopes every query to the caller's household and, for transactions, to the caller. The scheduler creates [repeats](VISION.md#35-repeating-spending-phone-rent-subscriptions) on their dates and records updates for the agent to announce. The sequence diagrams in `VISION.md` §3 show the tools an agent calls; §5.1 gives the REST call underneath each.

### 1.1 Why MCP and Not Only REST

Kept's own code (the web UI, scripts, the messaging bot) can call a REST API directly. The assistants people already have on their phones can't, and those assistants are the main clients.

- **It's how assistants accept custom tools.** In Claude, Gemini, Grok and Perplexity, adding a custom connector means pasting an MCP server URL. None of them lets a user connect a REST API. ChatGPT's custom GPT Actions are the one exception that takes an OpenAPI spec, which is why the [OpenAPI spec](VISION.md#other-clients) is published. Without MCP, Kept would need a separate app or bot for each assistant.
- **It carries the playbook.** The product is the agent's behavior (see [§5.2](#52-teaching-the-agent)). MCP has places for it: tool descriptions written for the model, server instructions, prompts and resources. A REST API only has endpoints and developer documentation, so each user would have to paste a long system prompt into every assistant they use.
- **Each member signs in with their own account.** MCP defines how an assistant signs a user in with OAuth2, including registering itself with the server automatically. A member clicks "Connect" and signs in, and every tool call runs as that person, which [privacy](VISION.md#households-accounts-and-privacy) and `spent_by` depend on. A REST API would mean creating a key and pasting it into each assistant, where an assistant accepts one at all.
- **Assistants find the tools on their own.** When an assistant connects, it asks the server which tools exist and what each takes. No assistant needs integration code written for it.

MCP has costs. It is young and the spec changes. Assistants support it unevenly; most use only tools (see [§5.3](#53-uneven-client-support)). And it is one more layer to run. Keeping it a thin layer over REST limits all three: the business logic, matching and authorization live in the REST API, and the MCP server only describes and forwards.

## 2. Data Model

```mermaid
erDiagram
    HOUSEHOLDS ||--o{ USERS : has
    HOUSEHOLDS ||--o{ CATEGORIES : shares
    HOUSEHOLDS ||--o{ COST_CENTERS : shares
    HOUSEHOLDS ||--o{ INVITES : "invites to"
    USERS ||--o{ INVITES : "invited_by"
    USERS ||--o{ API_KEYS : holds
    USERS ||--o{ TRANSACTIONS : "spent_by"
    USERS ||--o{ SOURCES : brought
    USERS ||--o{ REPEATS : owns
    USERS ||--o{ UPDATES : sees
    USERS ||--o{ WATCHES : watches
    USERS ||--o{ CAPS : sets
    USERS ||--o{ NOTES : writes
    USERS ||--o{ SUMMARY_EMAILS : "was sent"
    TRANSACTIONS ||--|{ LINE_ITEMS : "split into"
    TRANSACTIONS ||--o{ SOURCES : "read from"
    REPEATS |o--o{ TRANSACTIONS : creates
    CATEGORIES |o--o{ TRANSACTIONS : "main_category_id"
    CATEGORIES ||--o{ LINE_ITEMS : files
    LINE_ITEMS ||--o{ LINE_ITEM_COST_CENTERS : "spent_for"
    COST_CENTERS ||--o{ LINE_ITEM_COST_CENTERS : "spent on"
    TRANSACTIONS |o--o{ UPDATES : "transaction_id, other_transaction_id"
    REPEATS |o--o{ UPDATES : "missing charge"
    CATEGORIES |o--o{ WATCHES : watched
    CATEGORIES |o--o{ CAPS : capped
    COST_CENTERS |o--o{ CAPS : capped

    HOUSEHOLDS {
        uuid id PK
    }
    USERS {
        uuid id PK
        uuid household_id FK
    }
    API_KEYS {
        uuid id PK
        uuid user_id FK
    }
    INVITES {
        uuid id PK
        uuid household_id FK
        uuid invited_by FK
    }
    CATEGORIES {
        uuid id PK
        string path UK
    }
    COST_CENTERS {
        uuid id PK
        string name UK
    }
    TRANSACTIONS {
        uuid id PK
        uuid spent_by FK
        uuid repeat_id FK
        uuid main_category_id FK
    }
    LINE_ITEMS {
        uuid id PK
        uuid transaction_id FK
        uuid category_id FK
    }
    LINE_ITEM_COST_CENTERS {
        uuid line_item_id PK, FK
        uuid cost_center_id PK, FK
    }
    SOURCES {
        uuid id PK
        uuid transaction_id FK
        uuid user_id FK
    }
    REPEATS {
        uuid id PK
        uuid user_id FK
    }
    UPDATES {
        uuid id PK
        uuid user_id FK
        uuid transaction_id FK
        uuid other_transaction_id FK
        uuid repeat_id FK
    }
    WATCHES {
        uuid id PK
        uuid user_id FK
        uuid category_id FK
    }
    CAPS {
        uuid id PK
        uuid user_id FK
        uuid category_id FK
        uuid cost_center_id FK
    }
    NOTES {
        uuid id PK
        uuid user_id FK
    }
    SUMMARY_EMAILS {
        uuid user_id PK
        string kind PK
        string period PK
    }
```

Every table also carries `household_id` for [row-level security](#4-security), left out above except where it is the only link. A subcategory belongs to its parent by `path` ("Groceries/Alcohol" under "Groceries"). The OAuth tables, `oauth_models`, `oauth_keys`, `sign_in_codes` and `sign_in_requests` ([§5.4](#54-connecting-an-assistant)), link to nothing.

**Households**

| Field  | Type   | Required | Example       |
| ------ | ------ | -------- | ------------- |
| `id`   | UUID   | Yes      |               |
| `name` | String | Yes      | The Smiths    |
| `currency` | String | Yes  | USD. Every amount in the ledger is in this currency. |
| `timezone` | String | Yes  | America/New_York. Sets "today" for logging and summaries; repeats are created on the date here. Owners change it. |
| `setup`    | JSON   | Yes  | State of each setup step ([`VISION.md` §3.6](VISION.md#36-first-conversation-setting-up)): `pending`, `done` or `later`, e.g. `{"basics": "done", "cost_centers": "done", "categories": "later", "watch": "pending", "invite": "pending"}`. |

**Users** (any number per household)

| Field          | Type   | Required | Notes                                                        |
| -------------- | ------ | -------- | ------------------------------------------------------------ |
| `id`           | UUID   | Yes      |                                                              |
| `household_id` | UUID   | Yes      | A user belongs to exactly one household.                     |
| `name`         | String | Yes      |                                                              |
| `email`        | String | Yes      | Sign-in for the web UI and OAuth2.                           |
| `role`         | String | Yes      | `owner` or `member`. Owners invite and remove members.       |
| `introduced_at` | Timestamp | No    | When the agent first introduced Kept to this member. Empty = run the introduction. |
| `language`     | String | No       | `en` or `ru`: at sign-up or when joining by invite, the one the browser names, if any; then changed in Settings → Profile. Empty = the browser's. |
| `weekly_summary`, `monthly_summary` | Boolean | Yes | The [summary emails](VISION.md#summary-emails) the member chose. Both false at first. |
| `yearly_review` | Boolean | Yes | Whether the [year in review](VISION.md#year-in-review) is emailed. True at first. |
| `unsubscribe_token` | UUID | Yes  | Random, in the unsubscribe link of every summary and year in review, which works signed out (§4). |

**API Keys** (any number per user)

| Field          | Type      | Required | Notes                                                       |
| -------------- | --------- | -------- | ----------------------------------------------------------- |
| `id`           | UUID      | Yes      |                                                             |
| `user_id`      | UUID      | Yes      |                                                             |
| `key_hash`     | String    | Yes      | SHA-256 of the key. The key itself, `kept_…`, is shown once. |
| `name`         | String    | Yes      | E.g. "Laptop script".                                       |
| `last_used_at` | Timestamp | No       |                                                             |
| `revoked_at`   | Timestamp | No       |                                                             |
| `kept_at`      | Timestamp | No       | When the member answered "keep" to an unused-key question; silences it for a year. |

Cost centers and categories are shared by every member. Transactions, notes and watched groups belong to their user (see [Households, Accounts and Privacy](VISION.md#households-accounts-and-privacy)).

**Categories** (shared by the household)

| Field          | Type   | Required | Example                              |
| -------------- | ------ | -------- | ------------------------------------ |
| `id`           | UUID   | Yes      |                                      |
| `household_id` | UUID   | Yes      |                                      |
| `path`         | String | Yes      | Groceries, Groceries/Alcohol, Car/Fuel |

Line items and watched groups store a link to the category's `id`, so renaming a category ("Car/Fuel" to "Car/Gas") doesn't break anything that uses it. The API and MCP tools accept and return the `path`, which is what the agent and the user see. The AI picks from this list and asks before adding a new one, so the household doesn't end up with "Car/Fuel", "Gas" and "Fuel" side by side. A write naming an unknown category or cost center fails with `unknown_category` or `unknown_cost_center`, listing the `known` names and the `similar` ones: a typo, swapped letters, a shorter form or another form of the word ([`VISION.md` §3.1](VISION.md#step-4-clarify-the-cost-center)).

Renaming a category or cost center keeps every link. Repeat templates and `checked_groups` hold paths and names as text, so a rename rewrites them, and a category's subcategories move with it. A delete fails with `409 in_use` while any purchase, subcategory, watched group, repeat or cap uses the name. The error names the kinds without counts, since the counts would include other members' private purchases. A new household starts with the fixed seed in [`VISION.md` §3.6](VISION.md#36-first-conversation-setting-up).

**Invites**

| Field          | Type      | Required | Notes                                                       |
| -------------- | --------- | -------- | ----------------------------------------------------------- |
| `id`           | UUID      | Yes      |                                                             |
| `household_id` | UUID      | Yes      |                                                             |
| `email`        | String    | Yes      |                                                             |
| `invited_by`   | UUID      | Yes      | An owner. Set from the authenticated identity.              |
| `token_hash`   | String    | Yes      | Hash of the emailed token, for `POST /api/v1/invites/accept`. |
| `expires_at`   | Timestamp | Yes      |                                                             |
| `accepted_at`  | Timestamp | No       | Set when the invitee joins as a `member`: by signing in from an assistant ([§5.4](#54-connecting-an-assistant)) or with the token. |

`invite_requests` records each invite sent, by household and time, for the limit in [§4](#4-security); cancelling an invite leaves its request.

**Transactions** (one row per payment)

| Field      | Type      | Required | Notes                                                              |
| ---------- | --------- | -------- | ------------------------------------------------------------------ |
| `id`       | UUID      | Yes      |                                                                    |
| `date`     | Date      | Yes      | Local date where the purchase happened. Reports group by this date, so a purchase at 11pm on Dec 31 in New York counts in December. |
| `occurred_at` | Timestamp (UTC) | No | Exact moment, when known (receipt, email, card statement). Always stored in UTC. |
| `timezone` | String    | Yes      | IANA name where the purchase happened, e.g. `Asia/Tokyo`. Defaults to the household's time zone. |
| `amount`   | Decimal   | Yes      | In the household currency, with at most its decimals (none for JPY): a finer amount is refused (`amount_too_precise`), not rounded. A purchase in another currency is converted at the time of purchase, and the original amount and rate go in `notes`, e.g. "¥4,800 at 148.15 JPY/USD". |
| `spent_by` | UUID      | Yes      | Owner of the transaction. Set from the authenticated identity.     |
| `private`  | Boolean   | Yes      | Default false. Private transactions are left out of household totals. |
| `merchant` | String    | No       |                                                                    |
| `notes`    | Text      | No       |                                                                    |
| `repeat_id` | UUID     | No       | Set when the transaction was created by a [repeat](VISION.md#35-repeating-spending-phone-rent-subscriptions). |
| `checked_groups` | List of strings | No | Watched groups the user answered about or a receipt covered, e.g. `["Groceries/Alcohol", "snacks"]`. A name the member doesn't watch is ignored. A checked group with no line item is a known $0. Groups with a line item are added on every write. Used for [coverage](VISION.md#coverage). |
| `main_category` | Category link | No | The category sent as the top-level `category`: the single line's, or the rest line's beside explicit line items. |
| `user_edited` | List of strings | No | Fields the user changed with `PATCH`: `amount`, `date`, `merchant`, `line_items`. A later source never changes them ([§3.2](#32-matching)). |
| `created_via` | String | No | The OAuth client ID of the assistant that wrote it, from the access token: `kept-web` for the web UI, empty for an API key or a repeat. Lets an investigation tell which assistant made a bad record ([§5.4](#54-connecting-an-assistant)); never sent to the agent, and only in the member's export. |

Time zones: every timestamp is stored in UTC, and each transaction also keeps the IANA time zone and the local date where it happened. The zone name (not an offset like `+09:00`) is kept so local time can always be rebuilt, including across daylight saving changes. The agent uses the user's time zone unless the conversation or the source says otherwise: "dinner in Tokyo", a foreign receipt, or a card charge with a foreign merchant location. When a purchase looks like it was made abroad, the agent includes the place and the converted amount in the confirmation: "Log ¥4,800 ($32.40) at Ichiran, Tokyo, yesterday?"

**Line Items** (what the payment was for; at least one per transaction, summing to the transaction amount)

| Field            | Type                      | Required | Notes                                               |
| ---------------- | ------------------------- | -------- | --------------------------------------------------- |
| `id`             | UUID                      | Yes      |                                                     |
| `transaction_id` | UUID                      | Yes      |                                                     |
| `amount`         | Decimal                   | Yes      |                                                     |
| `category`       | Category link             | Yes      | Sent and returned as the `path`, e.g. "Car/Fuel".   |
| `item`           | String                    | No       | Free text, e.g. "snacks", "shoes". Empty for the rest line. |
| `spent_for`      | List of cost center links | No       |                                                     |
| `notes`          | Text                      | No       | Details, e.g. "chips, cookies".                   |
| `is_rest`        | Boolean                   | Yes      | The rest line, which absorbs a change of total.     |
| `position`       | Integer                   | Yes      | Order within the transaction.                       |

**Cost Centers**

| Field        | Type            | Required | Example                    |
| ------------ | --------------- | -------- | -------------------------- |
| `id`         | UUID            | Yes      |                            |
| `household_id` | UUID          | Yes      |                            |
| `name`       | String          | Yes      | Kia, House, Zoe, Rex    |
| `kind`       | String          | Yes      | Car, Home, Child, Pet. Tells the agent which purchases it could be for. |

**Sources** (what was read behind a transaction; see [Sources](VISION.md#34-sources-anything-the-users-ai-can-read))

| Field                  | Type      | Required | Notes                                                                       |
| ---------------------- | --------- | -------- | --------------------------------------------------------------------------- |
| `id`                   | UUID      | Yes      |                                                                             |
| `transaction_id`       | UUID      | Yes      |                                                                             |
| `user_id`              | UUID      | Yes      | Who the source belongs to.                                                  |
| `kind`                 | String    | Yes      | `talk`, `photo`, `document`, `email`, `statement`, `other`                  |
| `received_at`          | Timestamp | Yes      |                                                                             |
| `extracted`            | JSON      | No       | What was read from it: amount, date, merchant, line detail, account number. Its `amount` keeps identifying the purchase after the user edits the transaction. |

**Repeats** (see [Repeating Spending](VISION.md#35-repeating-spending-phone-rent-subscriptions))

| Field             | Type    | Required | Notes                                                                       |
| ----------------- | ------- | -------- | --------------------------------------------------------------------------- |
| `id`              | UUID    | Yes      |                                                                             |
| `user_id`         | UUID    | Yes      | Owner; repeated transactions get this user as `spent_by`.                   |
| `template`        | JSON    | Yes      | The transaction to create: amount, merchant, line items, `spent_for`, `private`. The amount is updated to the most recent real amount. |
| `frequency`       | String  | Yes      | `weekly`, `monthly` or `yearly`.                                            |
| `interval`        | Integer | Yes      | Default 1. E.g. 2 with `weekly` = every two weeks.                          |
| `anchor`          | Date    | Yes      | First occurrence; sets the weekday, day of month or date of year.           |
| `next_date`       | Date    | Yes      |                                                                             |
| `ends_on`         | Date    | No       |                                                                             |
| `remaining`       | Integer | No       | Occurrences left. A repeat past its end or count is deleted.                |
| `paused`          | Boolean | Yes      | Default false.                                                              |

**Updates** (what the ledger did on its own, announced by the agent)

| Field            | Type      | Required | Notes                                                            |
| ---------------- | --------- | -------- | ---------------------------------------------------------------- |
| `id`             | UUID      | Yes      |                                                                  |
| `user_id`        | UUID      | Yes      | Only this user sees it.                                          |
| `kind`           | String    | Yes      | `repeat_registered`, `possible_duplicate`, `missing_charge`      |
| `text`           | Text      | Yes      | In the member's language, e.g. "Logged your recurring Verizon bill, $50.00." |
| `transaction_id` | UUID      | No       | The transaction created, or the new one of a possible duplicate. |
| `other_transaction_id` | UUID | No      | For `possible_duplicate`: the purchase it may duplicate.         |
| `repeat_id`      | UUID      | No       | For `missing_charge`: the repeat a statement lacked.             |
| `created_at`     | Timestamp | Yes      |                                                                  |
| `seen_at`        | Timestamp | No       | Set once the agent (`POST /api/v1/updates/take`) or web UI (`POST /api/v1/updates/seen`) has shown it. |
| `resolved_at`    | Timestamp | No       | Set when the member answers a `possible_duplicate` or `missing_charge` question. |

**Line Item Cost Centers** (join table behind `spent_for`)

| Field            | Type    | Required | Notes                                                              |
| ---------------- | ------- | -------- | ------------------------------------------------------------------ |
| `line_item_id`   | UUID    | Yes      |                                                                    |
| `cost_center_id` | UUID    | Yes      |                                                                    |
| `share`          | Decimal | No       | Fraction of the line item amount (0–1). Empty = even split of the remainder. |

**Watched Groups** (personal; see [`VISION.md` §3.3](VISION.md#33-watched-groups-alcohol-and-snacks))

| Field        | Type          | Required | Notes                                                    |
| ------------ | ------------- | -------- | -------------------------------------------------------- |
| `id`         | UUID          | Yes      |                                                          |
| `user_id`    | UUID          | Yes      | Set from the authenticated identity.                     |
| `category`   | Category link | No       | Exactly one of `category` and `item`.                    |
| `item`       | String        | No       | E.g. "snacks".                                           |

**Caps** (personal; see [Caps](VISION.md#caps))

| Field         | Type             | Required | Notes                                                      |
| ------------- | ---------------- | -------- | ---------------------------------------------------------- |
| `id`          | UUID             | Yes      |                                                            |
| `user_id`     | UUID             | Yes      | Set from the authenticated identity.                       |
| `category`    | Category link    | No       | Exactly one of `category` and `cost_center`. Subcategories count toward it. |
| `cost_center` | Cost center link | No       |                                                            |
| `amount`      | Decimal          | Yes      | In the household currency.                                 |
| `period`      | String           | Yes      | `month` or `year`, the calendar one in the household's time zone. |
| `kept_period` | String           | No       | The month (`2026-10`) or year a "keep it" answer silenced the cap-passed question for. |

**Notes** (personal; see [Notes](VISION.md#notes))

| Field        | Type      | Required | Notes                                                            |
| ------------ | --------- | -------- | ---------------------------------------------------------------- |
| `id`         | UUID      | Yes      |                                                                  |
| `user_id`    | UUID      | Yes      | Set from the authenticated identity.                             |
| `text`       | Text      | Yes      | In the user's words, e.g. "Costco is always groceries."          |
| `created_via` | String   | No       | As on a transaction.                                             |
| `created_at` | Timestamp | Yes      |                                                                  |

**Summary Emails** (one per member, kind and period the scheduler handled, the year in review included)

| Field        | Type      | Required | Notes                                                            |
| ------------ | --------- | -------- | ---------------------------------------------------------------- |
| `user_id`    | UUID      | Yes      |                                                                  |
| `kind`       | String    | Yes      | `week`, `month` or `year`.                                       |
| `period`     | String    | Yes      | The Monday the week starts on (`2026-11-23`), the month (`2026-11`) or the year (`2026`). |
| `status`     | String    | Yes      | `empty` (nothing to tell, no email), `sending`, `sent` or `failed`. |
| `attempts`   | Integer   | Yes      | Sends so far; a failed summary is tried again up to 4 times in all. |
| `claimed_at` | Timestamp | Yes      | The last claim; one `sending` for 10 minutes is claimed again.   |
| `payload`    | JSON      | No       | The email the first claim built, sent again as is by a retry.    |
| `created_at` | Timestamp | Yes      |                                                                  |

## 3. REST API

Every endpoint, with its parameters and its request and response bodies, is in `docs/openapi.json`, generated from the schemas in `src/api` (§6).

Errors have one shape, `{"error": {"code", "message", "details"?}}`: 400 for a malformed request, 401 without a valid key, 403 for an owner-only action, 404 for anything outside the caller's own data, 409 for a conflict, 410 for a used or expired invite, 429 past the invite limit (`invite_limited`), and 422 when the ledger's rules reject it. A category or cost center the household doesn't have is rejected (`unknown_category`, `unknown_cost_center`, with the known ones in `details`), so the agent asks before adding one. The spec gives every route this error body for 4xx and 5xx, and the server serves it at `/api/v1/openapi.json`.

The year in review (`/api/v1/reviews/<year>`; [`VISION.md` §4.C](VISION.md#year-in-review)) is built from the caller's purchases on each request (`src/domain/yearReview.ts`), so it reflects edits made after its email went out, and nothing is stored for it. Outside its ten days the endpoint answers 404, and `/api/v1/reviews` lists no year.

A member's export (`/api/v1/export` for JSON, `/api/v1/export/purchases.csv` for CSV; [`VISION.md` §4.C](VISION.md#c-web-ui)) is built and returned within one request. CSV cells that a spreadsheet would run as formulas get a `'` prefix, since merchants and notes come from receipts and emails, so a CSV value can differ from the JSON one.

### 3.1 Request Examples

**One line item.** A transaction with a single line item can use the top-level `category` and `spent_for` as a shorthand:

```http
POST /api/v1/transactions
Content-Type: application/json
Authorization: Bearer <api-key>

{
  "date": "2026-10-27",
  "timezone": "America/New_York",
  "amount": 60.00,
  "category": "Car/Fuel",
  "spent_for": [{ "cost_center": "Kia" }]
}
```

The response has `result` (`created`, `attached` or `possible_duplicate`, §3.2), the `transaction`, `warnings` when the date may be a slip ([`VISION.md` §3.1](VISION.md#step-7-feedback)), and `unchecked_groups` when the purchase could hold a watched group nobody asked about ([`VISION.md` §3.3](VISION.md#asking)).

**Several line items** ([`VISION.md` §3.2](VISION.md#32-mixed-purchase-several-things-in-one-payment)). The agent sends only the explicit line items; the ledger adds the rest line:

```json
{
  "date": "2026-10-27",
  "amount": 40.00,
  "merchant": "Target",
  "category": "Groceries",
  "line_items": [
    { "amount": 22.00, "category": "Clothing", "item": "shoes", "spent_for": [{ "cost_center": "Zoe" }] },
    { "amount": 12.00, "category": "Housing", "item": "bath curtains", "spent_for": [{ "cost_center": "House" }] }
  ]
}
```

The API rejects line items that add up to more than the transaction amount.

**Shared cost centers** ([`VISION.md` §4.A](VISION.md#splitting-shared-expenses)). Each `spent_for` entry may carry a `share`. Entries without one divide whatever is left evenly:

```json
"spent_for": [
  { "cost_center": "Hyundai", "share": 0.58 },
  { "cost_center": "Kia" }
]
```

The API rejects shares that add up to more than 1, shares that leave nothing for entries without one, and shares that add up to less than 1 when every entry has one.

### 3.2 Matching

Every write runs matching against the caller's transactions within 7 days of its date ([`VISION.md` §3.4](VISION.md#one-purchase-many-sources)). The rules are pure functions in `src/domain/matching.ts`.

| Candidate                                                     | Same merchant | Merchant unknown            |
| ------------------------------------------------------------- | ------------- | --------------------------- |
| Same amount, as the current amount or any source's            | Clear         | Clear within a day, else unclear |
| Within $1.50 or 3%                                            | Clear         | Unclear                     |
| Created by a repeat, within 50%                               | Clear         | —                           |
| Within 25%, e.g. a tip                                        | Unclear       | —                           |

- **Window:** 4 days apart, 7 for a transaction created by a repeat.
- **Same kind never matches.** A candidate that already has a source of the incoming kind is another purchase: two statement lines are two charges.
- **Merchants** are "same" when their normalized names match, contain one another or share a word of four letters or more. Two names that don't match are "different", so no match, unless one looks like a card descriptor (`*`, `#`, three digits in a row, or all capitals); then the relation is "unknown".
- **One clear candidate** is attached. Several clear ones, or only unclear ones, create a new transaction and a `possible_duplicate` update naming the closest candidate.

Attaching reconciles field by field. A source changes a field only when it is more trusted for it than every source already attached, and never a field in `user_edited`; the response lists each change and each field kept with its reason.

| Field                     | Most to least trusted                                    |
| ------------------------- | -------------------------------------------------------- |
| Amount and date           | Statement, then photo, document or email, then talk      |
| Merchant                  | Photo, document or email, then talk, then statement      |
| Line items, categories, cost centers | Photo, document or email, then talk, then statement |

A changed total resizes the rest line; if the explicit line items would exceed the new total, the amount is kept and reported. `private` only turns on from a new source. When the transaction came from a repeat, a changed amount also becomes the repeat's amount.

## 4. Security

Every request except sign-in and discovery carries a bearer token: a member's API key, or an OAuth2 access token issued to an assistant for the MCP address ([§5.4](#54-connecting-an-assistant)). The REST API and `/mcp` accept both. A request without a valid one gets 401 with `WWW-Authenticate: Bearer resource_metadata="…"`, which tells an MCP client where to sign in.

Each household member gets their own API key or OAuth2 login. The ledger sets `spent_by` from the authenticated identity on every write, so the AI never sends it and can't spoof it. A single key shared by the whole household would make every entry look like the same person, and break [privacy](VISION.md#households-accounts-and-privacy), so keys must be per user. Every read is filtered by the caller's identity on the server.

API keys look like `kept_…` and only their SHA-256 hash is stored. Members created by an invite get their first key when they accept it.

The unsubscribe link of a summary email or the year in review, `/unsubscribe/<token>/<week|month|year>`, works signed out: the member's random `unsubscribe_token` names them, and it can only turn those emails off. Opening it asks before turning anything off, since mail scanners open links on their own; the `List-Unsubscribe-Post` header lets a mail app post to it directly (RFC 8058).

Invites are emails from Kept carrying the household's and inviter's names, so a household may send at most 10 an hour and 30 a day (`src/domain/throttle.ts`). An email that already has an account is invited like any other and gets an email saying it can't join, so the answer never reveals who has an account.

Each IP address may make a limited number of requests to each group of endpoints (`src/domain/requestLimits.ts`). They are counted in memory before authentication, so a refused request costs no database query; it gets 429 with `Retry-After`. Assistants call the token, registration and MCP endpoints from their makers' servers, where many households share a few addresses, so those limits are wide; the sign-in pages open in one person's browser and get narrow ones. The counts start over when the server restarts.

PostgreSQL row-level security keeps every query to the caller's household; the code filters by member within it. Every household-scoped table has a policy that admits only rows whose `household_id` matches the `app.household_id` setting, and each request runs in a transaction that sets it from the authenticated identity with `set_config(..., true)`. The server connects as a role that doesn't own the tables and has no `BYPASSRLS`, so a query returns nothing from another household. The server refuses to start when `DATABASE_URL`'s role is a superuser, has `BYPASSRLS` or owns the tables. `SECURITY DEFINER` functions run as the table owner for lookups made before the household is known: loading the caller behind a key or an access token in one query, finding an invite by its token, checking whether an email has an account, listing repeats due and members who chose a summary email across households for the scheduler, and turning a summary off from its unsubscribe link. A key's `last_used_at` is written at most every five minutes, so most requests don't write.

## 5. MCP Server

The MCP server is stateless Streamable HTTP at `POST /mcp`, in the same process as the REST API. A request is authenticated like any REST call, by its bearer token, so every tool call runs as that member. Each tool forwards to its REST route in-process with the same `Authorization` header and returns the JSON response; a REST error comes back as a tool error with the same `{"error": …}` body, which tells the agent what to fix (an unknown category lists the known ones). Responses are plain JSON, with no session and no server-initiated stream, so `GET` and `DELETE /mcp` return 405.

### 5.1 Tools

| Tool                  | REST call underneath           | Purpose                                                                   |
| --------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| `log_transaction`     | `POST /api/v1/transactions`    | Write one or more transactions with optional line items, `spent_for` shares, `private` and a source. Returns whether each matched an existing purchase. |
| `list_transactions`   | `GET /api/v1/transactions`     | Recent history, used to infer category, merchant, cost center and items. Takes several categories or cost centers. |
| `edit_transaction`    | `PATCH /api/v1/transactions/{id}` | Change a purchase after the user confirmed, e.g. a return.             |
| `delete_transaction`  | `DELETE /api/v1/transactions/{id}` | Delete a purchase after the user confirmed.                           |
| `manage_watches`      | `POST /api/v1/watches`, `DELETE /api/v1/watches/{id}` | `start` watching a category or item after the user asked, or `stop`. |
| `answer_question`     | `POST /api/v1/questions/{id}/answer` | Record the user's answer to an open question.                       |
| `flag_missing_charge` | `POST /api/v1/repeats/{id}/missing` | Keep a missing recurring charge as an open question.                 |
| `manage_caps`         | `POST /api/v1/caps`, `PATCH`, `DELETE /api/v1/caps/{id}` | `set` a cap the user confirmed, `change` its amount or period, or `remove` it. |
| `manage_notes`        | `POST /api/v1/notes`, `PATCH`, `DELETE /api/v1/notes/{id}` | `save` something the user said after telling them, `update` a note's text, or `delete` it. |
| `add_source`          | `POST /api/v1/transactions/{id}/sources` | Attach what the agent read from a photo, document or email to an existing transaction, e.g. a receipt added later. |
| `merge_transactions`  | `POST /api/v1/transactions/{id}/merge` | Merge a duplicate after the user agrees they're the same purchase. |
| `manage_repeats`      | `POST`, `GET /api/v1/repeats`, `PATCH`, `DELETE /api/v1/repeats/{id}` | `set` a repeat after the user confirms the schedule, `list` the user's repeats with next date and amount, `update` (including pause and resume, a new merchant, or copying one of the repeat's own purchases into it with `transaction_id`), or `stop`. `set` and the copy fail with `422 merchant_required` when the purchase has no merchant, and a merchant can't be set empty. |
| `get_updates`         | `POST /api/v1/updates/take`    | What happened since the user last talked to the agent; called at the start of a conversation. Marks what it returns as seen. |
| `get_summary`         | `GET /api/v1/expenses/summary` | Totals by category, cost center or item for a period, with coverage for watched groups. |
| `manage_vocabulary`   | `POST`, `PATCH`, `DELETE /api/v1/categories` or `/api/v1/cost-centers` | `add`, `rename` or `delete` a category or cost center the user confirmed; `delete` only when nothing uses it. |
| `update_setup`        | `PATCH /api/v1/setup`          | Save confirmed setup answers and mark steps `done` or `later`.            |
| `invite_member`       | `POST /api/v1/invites`         | Invite a member by email, after the user confirms. Owners only.           |
| `get_playbook`        | `GET /api/v1/notes`, `/watches`, `/categories`, `/cost-centers`, `/members`, `/caps`, `/questions`, `/setup` | The question playbook plus the household's categories, cost centers and members' names, the user's current notes, watched groups, caps and open questions, setup state, the deployed version, and the web UI's addresses built from `PUBLIC_URL` in one call. Called before the first question; when setup is incomplete or the caller hasn't been introduced, the playbook tells the agent to run the first conversation. |

The `manage_*` tools group a family's writes under an `action`, since models choose less reliably among many tools. Hints are per tool, so each is marked destructive and some clients confirm every call, adds included. Which REST call an action makes, and the error naming a missing parameter, is `src/mcp/actions.ts`.

### 5.2 Teaching the Agent

Which MCP mechanism carries each part of the playbook in [`VISION.md` §4.B](VISION.md#how-kept-teaches-the-agent):

| What the agent learns       | MCP mechanism        |
| --------------------------- | -------------------- |
| The question playbook       | Server instructions  |
| When to call each tool      | Tool descriptions; e.g. `log_transaction` is only called after the user confirms the final record |
| The household's vocabulary  | Resource `kept://household` |
| Setting up                  | The setup state from `get_playbook`, which starts it in every assistant; prompt `setup_household` where supported |
| Logging an expense          | Prompt `log_expense` |
| Catching up                 | Prompt `catch_up`    |

The playbook text is one source, `src/mcp/playbook.ts`: the server instructions, and `get_playbook`'s `playbook` field. `get_playbook` also returns `start_with`, the text for the setup endpoint's `start`: the first-member or new-member path of [`VISION.md` §3.6](VISION.md#36-first-conversation-setting-up) while setup is unfinished or the caller hasn't been introduced, the remaining steps for an owner who left some pending, or nothing.

Server instructions, resources and prompts are the preferred mechanisms, but not every assistant supports them (see [§5.3](#53-uneven-client-support)). Each one has a tool equivalent: `get_playbook` returns the playbook and the vocabulary, and the tool descriptions say when to call it. That way an assistant that only calls tools still follows the playbook.

### 5.3 Uneven Client Support

Which assistants support what is in [`VISION.md` §4.B](VISION.md#supported-assistants). The server follows from it:

- **Everything works through tools.** Every client calls MCP tools, but support for server instructions, resources and prompts is uneven. Claude uses all of them; most others mostly call tools. So the playbook and the household vocabulary are also available from the `get_playbook` tool (see [§5.2](#52-teaching-the-agent)).
- **Tool descriptions carry the playbook.** Where server instructions are ignored, the description is the only guidance the model gets. "Call `get_playbook` before asking the user anything about an expense" has to be in the tool descriptions themselves.
- **Reads work everywhere, writes may not.** If an assistant's phone app blocks write tools (as reported for ChatGPT on iOS), the user can still ask about spending there but has to log from the web or another assistant. The [messaging bot](VISION.md#other-clients) is the fallback.

### 5.4 Connecting an Assistant

A member adds `<PUBLIC_URL>/mcp` as a custom connector in their assistant's web settings ([`VISION.md` §4.B](VISION.md#supported-assistants)). The assistant finds Kept's authorization server, registers itself or uses a client created ahead of time, and signs the member in:

```mermaid
sequenceDiagram
    participant A as Assistant
    participant K as Kept
    actor M as Member
    A->>K: POST /mcp
    K-->>A: 401, resource_metadata
    A->>K: GET /.well-known/oauth-protected-resource/mcp, /.well-known/oauth-authorization-server
    alt Registers itself (Claude)
        A->>K: POST /oauth/register (client name, redirect URI)
    else Client ID and secret entered by the member (Gemini)
        Note over A,K: created with create-client
    end
    A->>M: Opens /oauth/authorize (PKCE)
    M->>K: Email
    K-->>M: 6-digit code by email
    M->>K: Code
    opt Invited, no account yet
        M->>K: Name: joins the household
    end
    M->>K: Allow
    K-->>A: Redirect with authorization code
    A->>K: POST /oauth/token
    K-->>A: Access token (1 hour), refresh token (90 days)
    A->>K: POST /mcp, Bearer token
```

- **The code is typed, not clicked.** On a phone, the assistant's sign-in browser and the mail app's browser are different, so an emailed link would arrive without the sign-in session. The subject and first line read "Kept sign-in code: 123456", digits unspaced next to "code", so phones offer "Copy code" in the notification. A code expires after 10 minutes or 5 tries. Each try is counted in the statement that reads the code, before comparing it, so tries sent at once can't share a count. A verified email has 15 minutes to join or create a household.
- **Sign-in doesn't reveal accounts.** Every email gets the same "check your email" page and a code.
- **The address and the person are checked before the database.** The email page refuses an address without a host name and a top-level domain of letters (`src/domain/email.ts`). With `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` set, the email page carries Cloudflare Turnstile, which asks for a click only when Cloudflare doubts the browser, and a code is sent only after Cloudflare confirms the form's token. The code page's "Send a new code" skips the check for the address the sign-in already sent a code to (`src/domain/email.ts`), so it reaches no address that didn't pass. When Cloudflare can't be reached, the code is sent, under the limits below.
- **Codes are rate-limited.** An email gets at most 5 codes an hour, one IP address may request at most 30, and Kept sends at most 200 in all (`src/domain/throttle.ts`); each limit slides over the last hour, so a code frees up when the oldest counted one turns an hour old. Past any of them, the email page answers 429, sends nothing, and says when the next code is allowed. The total keeps a flood from many addresses from using up the mail account, at the cost of refusing everyone meanwhile. Every request is recorded in `sign_in_requests`, since resending replaces an interaction's row in `sign_in_codes`. Behind Caddy, `TRUST_PROXY=1` makes the client's address the one in `X-Forwarded-For`.
- **Invited people join by signing in.** Every email gets a code. A verified email with no account and no invite gets the create-household form and becomes its owner (`kept_create_household`). A verified email with an open invite and no account gets a page for their name, then joins as a `member`; their assistant then runs the new-member path of [`VISION.md` §3.6](VISION.md#36-first-conversation-setting-up).
- **The consent page leads with the redirect host.** Any app can register or be created under any name, so the page asks "Allow the app at claude.ai?", gives the name only as what the app calls itself, and says to allow it only when connecting from that host.
- **Tokens:** PKCE with S256 is required. Access tokens are opaque, bound to `<PUBLIC_URL>/mcp` and scope `kept`; a request with no scope gets `kept`. Refresh tokens rotate and don't end with the browser session, so the assistant stays connected.
- **Metadata:** `/.well-known/oauth-authorization-server` serves the OAuth part of the OpenID document at `/.well-known/openid-configuration`: the `code` flow only, scope `kept`, and `protected_resources` pointing back to `/mcp`.
- **The web UI** signs in as the built-in public client `kept-web` with PKCE, redirecting to `<PUBLIC_URL>/app/callback`. It skips the consent page, and asks with `prompt=login`, so every sign-in takes an emailed code and signing out on a shared computer holds. The refresh token stays in `localStorage` and the access token in memory. The PKCE verifier waits for the callback in `localStorage` too, under the sign-in's `state`: Firefox for Android can hand a tab's pages diverging copies of `sessionStorage`. Refreshes run under a Web Lock, because two tabs rotating one refresh token would revoke it.
- **Clients created ahead of time:** Gemini asks for a client ID and secret instead of registering. Its redirect URI, shown under "Copy redirect URI" in its dialog, contains the member's Google account and Kept's host name, so each member creates their own client in the web UI under Settings → Assistants & keys (`POST /api/v1/connections/clients`); `create-client` does the same from the command line.
- **Language:** the sign-in pages and the code email use the `kept_lang` cookie, else `Accept-Language`. The switch at the top of each page sets the cookie through `POST /language`; the web app sets it too, from the member's saved language. An invite email goes out in the inviter's language. Creating a household saves the page's language to the owner and seeds the starting categories in it.
- **Connections** are a member's grants grouped by client. Disconnecting deletes the grants and their tokens.
- **Clients are never deleted.** A purchase's or note's `created_via` names the client that wrote it ([§2](#2-data-model)), so its row stays for investigating that record: disconnecting keeps it, registered clients don't expire, and client registration management (RFC 7592) is off. A cleanup of unused clients would mark them deleted and refuse them at sign-in, keeping the row.
- **State** (clients, grants, sessions, codes, tokens) lives in `oauth_models`, sign-in codes in `sign_in_codes`, hashed, and code requests in `sign_in_requests`. None belongs to a household, so none has row-level security. The scheduler deletes expired rows, keeping a verified code until its 15 minutes to join are over, and requests older than an hour. `SECURITY DEFINER` functions find a user or an open invite by email and a user's household before the household is known.

### 5.5 Changing Tools

An assistant keeps the tool list it fetched when it connected, for as long as it chooses: Claude fetches it for each conversation, ChatGPT keeps it until the connector is refreshed. The server is stateless, so it can't announce a change. Tool names and parameters are a public API:
- **Safe:** a new tool, optional parameter or response field, and new wording in the playbook or a description. An old list doesn't use the new parts, and the playbook is fetched for each conversation.
- **Safe with a clear error:** tighter validation, when the error says what to send instead.
- **Breaking:** renaming or removing a tool, or renaming a parameter or making one required. The old name keeps working for a transition period, as an alias that forwards to the new tool and whose description names it, and the pull request says when the alias goes. Until a household outside testing uses Kept, a pull request may skip the alias and say so.

## 6. Stack and Deployment

- **Server:** TypeScript on Node with Fastify. Each request and response shape is one Zod schema in `src/api`. A request schema validates the request and is the input schema of the MCP tool that forwards to that route (§5.1). A response schema serializes the response, dropping any field it doesn't list. Both generate the OpenAPI spec (§3) and give the ledger and the web UI their types. The MCP server uses the official MCP TypeScript SDK.
- **Database:** PostgreSQL, one database for every household (§1).
- **Database access:** Kysely for typed queries and migrations.
- **Hosting:** one VPS running Docker Compose: PostgreSQL, the Kept server with its scheduler, and Caddy in front for HTTPS with automatic certificates. Assistants' connectors need the public HTTPS URL ([`VISION.md` §4.B](VISION.md#supported-assistants)). The server applies migrations on start. The host needs a domain name of its own: Gemini rejects wildcard IP names such as `sslip.io` before sign-in starts.
- **OAuth2:** Kept runs its own authorization server, with no identity vendor, built on `oidc-provider` ([§5.4](#54-connecting-an-assistant)). Its signing key and cookie secret are created on first start and kept in `oauth_keys`. Emails go through a `Mailer`: Resend's HTTP API when `RESEND_API_KEY` is set, sending from `MAIL_FROM` (by default `noreply@` the host), otherwise the server log. When a sign-in code can't be sent, the email page asks the member to try again.
- **`PUBLIC_URL`** is the address assistants reach. It is the OAuth2 issuer and, with `/mcp`, the resource every token is bound to, so it must match the deployed HTTPS address exactly.
- **Web UI:** React with React Router, built by Vite from `web/` into `dist/web` and served by the server at `/app/`, under a Content Security Policy that admits only its own files. It is a REST client like any other; what it decides (the purchase editor's form and validation, PKCE) lives in pure functions in `web/src/lib`.
- **Landing page:** server-rendered at `/` in the visitor's language (§5.4), like the sign-in pages, with a Content Security Policy that admits only its inline scripts: the redirect for a browser already signed in and the example chat. Its example of the per-month chart is inline SVG drawn on the server from sample spending ending in the current month (drawn as at least the 10th, so the running month is never a sliver; `src/domain/sampleMonths.ts`, which Reports draws before anything is logged), with the same layout function as Reports (`src/domain/monthChart.ts`); a phone gets the last 6 months, chosen by CSS. Its head carries a canonical link to `PUBLIC_URL` and Open Graph tags, so a link shared in a chat app shows a preview card (`docs/icons/README.md`). The tags and the card are English in both languages: preview bots send no language and cache one card per URL. It is the one page in `/sitemap.xml`; `/robots.txt` points to the sitemap and keeps crawlers out of the app, sign-in and API, letting them load the stylesheet and icons the landing page renders with (`src/domain/crawlers.ts`).
- **Privacy page:** server-rendered at `/privacy` from `src/http/privacy.ts` in the visitor's language, with no scripts, and linked from the landing and sign-in pages. A change to what Kept collects, its providers, log retention or backups changes that text in the same commit.
- **Logs and backups:** `deploy/deploy.sh` installs `deploy/kept-logs`, a cron job that clears the containers' Docker logs on the 1st and 16th of each month. DigitalOcean backs up the server's disk.
- **One look:** the web app, the landing page and the sign-in pages load `/app/site.css` (`web/public/site.css`): the palette in light and dark, base elements, the header bar and its menus, and the per-month chart. The server pages share one header (`src/http/siteHeader.ts`).
- **Scheduler:** every 15 minutes (`SCHEDULER_INTERVAL_MS`) the server creates due repeats, each on its owner's local date, sends the [summary emails](VISION.md#summary-emails) and [year in review](VISION.md#year-in-review) that are due, and deletes expired sign-in state (§5.4). The year in review goes through the same claims, retries and pacing as a summary, as kind `year`. A summary is due for 24 hours from 20:00 local time on its send day (`src/domain/summaryEmail.ts`), so a server down at 20:00 still sends it. Each period is claimed as `sending` in one statement and committed before the email goes out, so two runs at once can't both claim it and no transaction waits on Resend, which gets 10 seconds. Each summary carries an idempotency key for its member and period, so Resend delivers it once even when a send that timed out is tried again. Six go out at a time, spaced to 8 a second, under Resend's 10 a second per team, and a run still going when the next is due finishes before another starts. A retry sends the email the first claim built, so the key always meets the same body. A failed send is marked `failed` and tried again on the next run while still due, 4 sends in all, so an address Resend keeps refusing isn't retried all day; a send Resend turns away for going too fast doesn't count. One still `sending` 10 minutes after its claim was cut off by a crash and is claimed again. On shutdown the scheduler claims nothing more and waits for the sends in flight.
- **Health and version:** `GET /health` answers `{"ok": true, "version": "<commit>"}` without a key. The version is the deployed commit, passed into the image build by `deploy/deploy.sh` (`src/version.ts`; `dev` elsewhere); it is also the MCP server's version and shows at the bottom of Settings. A deploy waits until `/health` reports the new commit.
- **Indexes** follow the lookups by member and by cost center, checked with `EXPLAIN ANALYZE` against a household with five years of purchases. Row-level security hides how many rows a household has from the planner, so an index that looks harmless can pick a worse plan: `line_items(category_id)` made yearly reports several times slower and is left out.