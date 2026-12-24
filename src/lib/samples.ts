/**
 * Made-up events shaped like the real ones, for the sandbox and the demo data.
 *
 * The store, its customers and its orders don't exist. Every address uses
 * example.com, which is reserved and can't receive mail.
 */

export type SampleSource = "stripe" | "shopify" | "github";
export type Random = () => number;

export type Sample = {
  source: SampleSource;
  type: string;
  body: Record<string, unknown>;
  /** The headers that provider sends along, minus the signature. */
  headers: Record<string, string>;
};

export const SAMPLE_TYPES: Record<SampleSource, string[]> = {
  stripe: [
    "payment_intent.succeeded",
    "checkout.session.completed",
    "charge.refunded",
    "invoice.payment_failed",
  ],
  shopify: ["orders/create", "orders/paid", "orders/cancelled", "products/update"],
  github: ["push", "pull_request.closed", "release.published", "workflow_run.completed"],
};

const PEOPLE = [
  ["Ananya", "Iyer"], ["Tomás", "Herrera"], ["Grace", "Okonkwo"], ["Lukas", "Brandt"],
  ["Mei", "Tanaka"], ["Farid", "Rahimi"], ["Siobhán", "Kelly"], ["Priya", "Nair"],
  ["Mateus", "Carvalho"], ["Hanna", "Lindqvist"], ["Omar", "Haddad"], ["Chloe", "Dubois"],
  ["Arjun", "Mehta"], ["Zofia", "Nowak"], ["Daniel", "Reyes"], ["Ngozi", "Eze"],
  ["Emil", "Sørensen"], ["Leila", "Karimi"], ["Jack", "Whitlock"], ["Yuki", "Mori"],
  ["Isabela", "Rocha"], ["Noor", "Aziz"], ["Pavel", "Dvořák"], ["Ruth", "Adeyemi"],
  ["Kavya", "Reddy"], ["Finn", "Gallagher"], ["Amira", "Saleh"], ["Joon", "Park"],
  ["Elena", "Popescu"], ["Theo", "Marchetti"], ["Divya", "Menon"], ["Sam", "Whitaker"],
] as const;

const PRODUCTS = [
  ["Assam second flush, 250 g", 1450], ["Cast-iron kettle, 0.9 L", 8900],
  ["Darjeeling first flush, 100 g", 2200], ["Glass teapot with infuser", 3950],
  ["Hojicha, 200 g", 1650], ["Bamboo whisk", 1900], ["Stoneware cup, pair", 2800],
  ["Nilgiri frost tea, 100 g", 1800], ["Travel infuser flask", 3200], ["Kashmiri kahwa tin", 1550],
] as const;

const BRANCHES = ["main", "fix/cart-rounding", "checkout-retry", "warehouse-labels"];
const COMMITS = [
  "Round cart totals before sending them to checkout",
  "Show delivery estimate on the order page",
  "Retry label printing when the printer is busy",
  "Fix tax for orders with two shipping addresses",
];

const pick = <T,>(random: Random, list: readonly T[]): T => list[Math.floor(random() * list.length)];
const between = (random: Random, low: number, high: number) => low + Math.floor(random() * (high - low + 1));
const money = (cents: number) => (cents / 100).toFixed(2);

function token(random: Random, length: number, alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789") {
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[Math.floor(random() * alphabet.length)];
  return out;
}
const hex = (random: Random, length: number) => token(random, length, "0123456789abcdef");
const uuid = (random: Random) =>
  [8, 4, 4, 4, 12].map((length) => hex(random, length)).join("-");

/** For addresses and logins: "Dvořák" becomes "dvorak". An "ø" doesn't come apart like that. */
const plain = (name: string) => name.normalize("NFD").replaceAll("ø", "o").replace(/[^a-zA-Z]/g, "").toLowerCase();

function person(random: Random) {
  const [first, last] = pick(random, PEOPLE);
  return { first, last, name: `${first} ${last}`, email: `${plain(first)}.${plain(last)}@example.com` };
}

/** One order by one customer. Stripe and Shopify each tell their side of it. */
export type Purchase = ReturnType<typeof makePurchase>;

export function makePurchase(random: Random = Math.random) {
  const items = Array.from({ length: between(random, 1, 4) }, () => {
    const [title, cents] = pick(random, PRODUCTS);
    return { title, cents, quantity: between(random, 1, 2) };
  });
  return {
    who: person(random),
    orderNumber: between(random, 1040, 9860),
    items,
    totalCents: items.reduce((sum, item) => sum + item.cents * item.quantity, 0),
  };
}

export function makeSample(
  source: SampleSource,
  type: string,
  random: Random = Math.random,
  at: Date = new Date(),
  purchase: Purchase = makePurchase(random),
): Sample {
  switch (source) {
    case "stripe":
      return stripe(type, random, at, purchase);
    case "shopify":
      return shopify(type, random, at, purchase);
    case "github":
      return github(type, random, at);
  }
}

function stripe(type: string, random: Random, at: Date, purchase: Purchase): Sample {
  const { who, totalCents: amount } = purchase;
  const order = `#${purchase.orderNumber}`;
  const created = Math.floor(at.getTime() / 1000);
  const customer = `cus_${token(random, 14)}`;

  const objects: Record<string, Record<string, unknown>> = {
    "payment_intent.succeeded": {
      id: `pi_3${token(random, 23)}`,
      object: "payment_intent",
      amount,
      amount_received: amount,
      currency: "usd",
      customer,
      description: `Order ${order}`,
      latest_charge: `ch_3${token(random, 23)}`,
      metadata: { order },
      payment_method_types: ["card"],
      receipt_email: who.email,
      status: "succeeded",
    },
    "checkout.session.completed": {
      id: `cs_test_${token(random, 32)}`,
      object: "checkout.session",
      amount_subtotal: amount,
      amount_total: amount,
      currency: "usd",
      customer,
      customer_details: { email: who.email, name: who.name, phone: null, tax_exempt: "none" },
      metadata: { order },
      mode: "payment",
      payment_intent: `pi_3${token(random, 23)}`,
      payment_status: "paid",
      status: "complete",
    },
    "charge.refunded": {
      id: `ch_3${token(random, 23)}`,
      object: "charge",
      amount,
      amount_refunded: amount,
      billing_details: { email: who.email, name: who.name },
      currency: "usd",
      customer,
      metadata: { order },
      refunded: true,
      status: "succeeded",
    },
    "invoice.payment_failed": {
      id: `in_1${token(random, 23)}`,
      object: "invoice",
      amount_due: amount,
      amount_paid: 0,
      attempt_count: between(random, 1, 3),
      currency: "usd",
      customer,
      customer_email: who.email,
      customer_name: who.name,
      metadata: { order },
      status: "open",
    },
  };

  return {
    source: "stripe",
    type,
    headers: {},
    body: {
      id: `evt_1${token(random, 23)}`,
      object: "event",
      api_version: "2026-06-30",
      created,
      data: { object: objects[type] ?? objects["payment_intent.succeeded"] },
      livemode: false,
      pending_webhooks: 1,
      request: { id: `req_${token(random, 14)}`, idempotency_key: uuid(random) },
      type,
    },
  };
}

function shopify(type: string, random: Random, at: Date, purchase: Purchase): Sample {
  const headers = {
    "x-shopify-topic": type,
    "x-shopify-webhook-id": uuid(random),
    "x-shopify-event-id": uuid(random),
    "x-shopify-shop-domain": "fernwood-tea.example.com",
    "x-shopify-api-version": "2026-10",
    "x-shopify-triggered-at": at.toISOString(),
  };

  if (type.startsWith("products/")) {
    return { source: "shopify", type, headers, body: product(random, at) };
  }

  const { who, orderNumber: number } = purchase;
  const address = {
    first_name: who.first,
    last_name: who.last,
    address1: `${between(random, 2, 240)} ${pick(random, ["Mill Lane", "Harbour Street", "Station Road", "Orchard Row"])}`,
    address2: null,
    city: pick(random, ["Pune", "Porto", "Leeds", "Austin", "Malmö"]),
    zip: String(between(random, 10000, 98999)),
    phone: null,
  };
  const total = money(purchase.totalCents);

  return {
    source: "shopify",
    type,
    headers,
    body: {
      id: between(random, 5e12, 6e12),
      name: `#${number}`,
      order_number: number,
      email: who.email,
      created_at: at.toISOString(),
      updated_at: at.toISOString(),
      cancelled_at: type === "orders/cancelled" ? at.toISOString() : null,
      currency: "USD",
      subtotal_price: total,
      total_price: total,
      total_tax: "0.00",
      financial_status: type === "orders/create" ? "pending" : "paid",
      fulfillment_status: null,
      customer: { id: between(random, 7e12, 8e12), email: who.email, first_name: who.first, last_name: who.last },
      line_items: purchase.items.map((item) => ({
        id: between(random, 1e12, 9e12),
        title: item.title,
        quantity: item.quantity,
        price: money(item.cents),
        sku: `FT-${between(random, 100, 999)}`,
        requires_shipping: true,
        taxable: true,
        fulfillment_status: null,
      })),
      shipping_address: address,
      billing_address: address,
      note: null,
      tags: "",
      test: true,
    },
  };
}

/** Deliberately long. Real product updates carry every variant, and the payload viewer has to cope. */
function product(random: Random, at: Date): Record<string, unknown> {
  const [title, price] = pick(random, PRODUCTS);
  const sizes = ["50 g", "100 g", "250 g", "500 g"];
  const finishes = ["Loose leaf", "Pyramid bags", "Gift tin", "Refill pouch", "Sampler"];
  return {
    id: between(random, 8e12, 9e12),
    title,
    handle: title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    status: "active",
    vendor: "Fernwood Tea",
    updated_at: at.toISOString(),
    variants: sizes.flatMap((size, s) =>
      finishes.map((finish, f) => ({
        id: between(random, 4e13, 5e13),
        title: `${size} / ${finish}`,
        option1: size,
        option2: finish,
        price: money(Math.round(price * (0.6 + s * 0.5) + f * 150)),
        sku: `FT-${s}${f}-${between(random, 100, 999)}`,
        inventory_quantity: between(random, 0, 240),
        inventory_policy: "deny",
        requires_shipping: true,
        taxable: true,
      })),
    ),
    options: [
      { name: "Size", position: 1, values: sizes },
      { name: "Format", position: 2, values: finishes },
    ],
  };
}

function github(type: string, random: Random, at: Date): Sample {
  const [event, action] = type.split(".");
  const who = person(random);
  const login = plain(`${who.first}${who.last[0]}`);
  const repository = {
    id: 48211907,
    name: "storefront",
    full_name: "fernwood-tea/storefront",
    private: true,
    default_branch: "main",
  };
  const sender = { login, id: between(random, 1e6, 9e6), type: "User" };
  const branch = pick(random, BRANCHES);
  const commit = {
    id: hex(random, 40),
    message: pick(random, COMMITS),
    timestamp: at.toISOString(),
    author: { name: who.name, email: who.email, username: login },
  };

  const bodies: Record<string, Record<string, unknown>> = {
    push: {
      ref: `refs/heads/${branch}`,
      before: hex(random, 40),
      after: commit.id,
      forced: false,
      commits: [{ ...commit, added: [], removed: [], modified: ["app/checkout/totals.ts"] }],
      head_commit: commit,
      pusher: { name: login, email: who.email },
    },
    pull_request: {
      action,
      number: between(random, 180, 940),
      pull_request: { title: commit.message, state: "closed", merged: true, head: { ref: branch }, base: { ref: "main" }, user: sender },
    },
    release: {
      action,
      release: { tag_name: `v${between(random, 2, 4)}.${between(random, 0, 18)}.0`, draft: false, prerelease: false, published_at: at.toISOString() },
    },
    workflow_run: {
      action,
      workflow_run: { id: between(random, 1e10, 2e10), name: "Deploy storefront", head_branch: branch, head_sha: commit.id, status: "completed", conclusion: "success", run_number: between(random, 300, 2400) },
    },
  };

  return {
    source: "github",
    type,
    headers: {
      "x-github-event": event,
      "x-github-delivery": uuid(random),
      "x-github-hook-id": "418822035",
    },
    body: { ...(bodies[event] ?? bodies.push), repository, sender },
  };
}
