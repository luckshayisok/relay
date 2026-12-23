import { type JsonObject, text } from "./sources";

export type Description = {
  customer: string | null;
  reference: string | null;
  amount: string | null;
  currency: string | null;
};

const NOTHING: Description = { customer: null, reference: null, amount: null, currency: null };

/**
 * Pulls out what a person would recognise an event by: who, which order, how much.
 *
 * "A customer says they paid" starts with an email address, so that has to be
 * searchable. This is only a label, though. Whatever goes wrong here must not stop
 * the event from being recorded.
 */
export function describeEvent(source: string, body: JsonObject): Description {
  try {
    if (source === "stripe") return describeStripe(body);
    if (source === "shopify") return describeShopify(body);
    if (source === "github") return describeGithub(body);
    return { ...NOTHING, customer: str(body.email) ?? str(at(body, "customer", "email")) };
  } catch {
    return NOTHING;
  }
}

/** Follows a path into unknown JSON. Anything missing along the way is undefined. */
function at(value: unknown, ...path: string[]): unknown {
  for (const key of path) {
    if (typeof value !== "object" || value === null) return undefined;
    value = (value as JsonObject)[key];
  }
  return value;
}

const str = (value: unknown) => text(value)?.slice(0, 200) ?? null;
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

function describeStripe(body: JsonObject): Description {
  const object = at(body, "data", "object");
  const cents =
    num(at(object, "amount_refunded")) || num(at(object, "amount_total")) || num(at(object, "amount_due")) || num(at(object, "amount"));
  const currency = str(at(object, "currency"))?.toUpperCase() ?? null;
  return {
    customer:
      str(at(object, "receipt_email")) ??
      str(at(object, "customer_details", "email")) ??
      str(at(object, "customer_email")) ??
      str(at(object, "billing_details", "email")) ??
      str(at(object, "customer")),
    reference: str(at(object, "metadata", "order")) ?? str(at(object, "metadata", "order_id")) ?? str(at(object, "id")),
    amount: cents && currency ? fromMinorUnits(cents, currency) : null,
    currency: cents ? currency : null,
  };
}

/** Stripe counts in the smallest unit, which is a cent for dollars but a whole yen for yen. */
function fromMinorUnits(amount: number, currency: string): string {
  const digits =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return (amount / 10 ** digits).toFixed(digits);
}

function describeShopify(body: JsonObject): Description {
  const total = str(body.total_price);
  return {
    customer: str(body.email) ?? str(at(body, "customer", "email")),
    reference: str(body.name) ?? str(body.title),
    amount: total,
    currency: total ? str(body.currency) : null,
  };
}

function describeGithub(body: JsonObject): Description {
  const repo = str(at(body, "repository", "full_name"));
  const detail =
    str(body.ref)?.replace(/^refs\/(heads|tags)\//, "") ??
    str(at(body, "release", "tag_name")) ??
    str(at(body, "workflow_run", "head_branch")) ??
    (num(body.number) ? `#${body.number}` : null);
  return { ...NOTHING, reference: [repo, detail].filter(Boolean).join(" ") || null };
}
