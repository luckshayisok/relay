/**
 * Turns what came back from an app into something a person can act on.
 *
 * Every message says what happened first, then the most likely place to look.
 * Nothing here guesses at a cause it can't see from the response.
 */

export type Outcome =
  | "delivered"
  | "http_error"
  | "timeout"
  | "network_error"
  | "blocked"
  | "abandoned";

export type AttemptFacts = {
  outcome: Outcome | null;
  responseStatus: number | null;
  errorCode: string | null;
  durationMs: number | null;
};

export type Explanation = { what: string; look: string };

const STATUS_NAMES: Record<number, string> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  301: "Moved Permanently",
  302: "Found",
  307: "Temporary Redirect",
  308: "Permanent Redirect",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Content",
  425: "Too Early",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

export function statusName(status: number): string {
  return STATUS_NAMES[status] ?? (status >= 500 ? "Server Error" : "Unknown Status");
}

/** The short label used in tables and on timeline rows. */
export function resultLabel(attempt: AttemptFacts): string {
  if (attempt.responseStatus) return `${attempt.responseStatus} ${statusName(attempt.responseStatus)}`;
  switch (attempt.outcome) {
    case null:
      return "Waiting for an answer";
    case "timeout":
      return "No answer in time";
    case "abandoned":
      return "Interrupted";
    case "blocked":
      return "Not sent";
    default:
      return NETWORK_LABELS[attempt.errorCode ?? ""] ?? "Couldn't connect";
  }
}

const NETWORK_LABELS: Record<string, string> = {
  ECONNREFUSED: "Connection refused",
  ECONNRESET: "Connection dropped",
  UND_ERR_SOCKET: "Connection dropped",
  EPIPE: "Connection dropped",
  ENOTFOUND: "Address not found",
  EAI_AGAIN: "Address lookup failed",
  EHOSTUNREACH: "Host unreachable",
  ENETUNREACH: "Host unreachable",
  CERT_HAS_EXPIRED: "Certificate expired",
  DEPTH_ZERO_SELF_SIGNED_CERT: "Certificate not trusted",
  SELF_SIGNED_CERT_IN_CHAIN: "Certificate not trusted",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "Certificate not trusted",
  ERR_TLS_CERT_ALTNAME_INVALID: "Certificate doesn't match",
};

export function explain(attempt: AttemptFacts, app: string): Explanation {
  const { outcome, responseStatus: status, errorCode, durationMs } = attempt;
  const seconds = durationMs === null ? null : (durationMs / 1000).toFixed(durationMs < 10_000 ? 1 : 0);

  if (outcome === null) {
    return { what: `Waiting for ${app} to answer.`, look: "" };
  }
  if (outcome === "delivered") {
    return { what: `${app} accepted the event.`, look: "" };
  }
  if (outcome === "timeout") {
    return {
      what: `${app} didn't answer within ${seconds ?? "the allowed"} seconds.`,
      look: "It may still have processed the event, so the next try could arrive twice. If the work is slow, answer first and do it afterwards, or raise the time limit.",
    };
  }
  if (outcome === "abandoned") {
    return {
      what: "Relay was restarted during this try.",
      look: `There's no way to know whether ${app} received it, so Relay sent it again.`,
    };
  }
  if (outcome === "blocked") {
    return {
      what: "Relay refused to send to this address because it's inside a private network.",
      look: "Change the destination to a public address.",
    };
  }
  if (outcome === "network_error") return explainNetwork(errorCode, app);
  return explainStatus(status ?? 0, app);
}

function explainNetwork(code: string | null, app: string): Explanation {
  switch (code) {
    case "ECONNREFUSED":
      return {
        what: `Nothing is listening at ${app}'s address.`,
        look: "The server is down, or the port in the endpoint URL is wrong.",
      };
    case "ENOTFOUND":
      return {
        what: "The host name in the endpoint URL doesn't exist.",
        look: "Check the URL for a typo, or whether the domain expired.",
      };
    case "EAI_AGAIN":
      return { what: "Looking up the host name failed.", look: "This is usually a brief DNS problem." };
    case "ECONNRESET":
    case "UND_ERR_SOCKET":
    case "EPIPE":
      return {
        what: `${app} dropped the connection before answering.`,
        look: "That usually means it crashed or restarted while handling the event. It may have done part of the work.",
      };
    case "CERT_HAS_EXPIRED":
      return { what: `${app}'s TLS certificate has expired.`, look: "Renew the certificate, then replay." };
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
      return {
        what: `${app}'s TLS certificate isn't signed by a trusted authority.`,
        look: "Install a certificate from a public authority.",
      };
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return {
        what: `${app}'s TLS certificate is for a different host name.`,
        look: "Check the host name in the endpoint URL.",
      };
    default:
      return {
        what: `Relay couldn't reach ${app}${code ? ` (${code})` : ""}.`,
        look: "Check that the server is up and reachable from the internet.",
      };
  }
}

function explainStatus(status: number, app: string): Explanation {
  if (status >= 300 && status < 400) {
    return {
      what: `${app} redirected the request instead of handling it.`,
      look: "Relay doesn't follow redirects. Put the final address in the endpoint URL.",
    };
  }
  switch (status) {
    case 400:
    case 422:
      return {
        what: `${app} read the event and rejected it.`,
        look: "Sending the same event again gets the same answer. The response below should say what it objected to.",
      };
    case 401:
    case 403:
      return {
        what: `${app} refused the request.`,
        look: "A webhook secret or access rule probably changed.",
      };
    case 404:
      return {
        what: `${app} has nothing at this address.`,
        look: "The route may have moved in a deploy. Check the endpoint URL.",
      };
    case 405:
      return {
        what: `${app} doesn't accept POST requests at this address.`,
        look: "Check the endpoint URL. It may point at a page instead of the webhook route.",
      };
    case 410:
      return { what: `${app} says this address is permanently gone.`, look: "Update the endpoint URL." };
    case 413:
      return { what: `The event is larger than ${app} accepts.`, look: "Raise its request size limit, then replay." };
    case 415:
      return { what: `${app} doesn't accept JSON at this address.`, look: "Check the endpoint URL." };
    case 429:
      return { what: `${app} is getting more requests than it allows.`, look: "Relay will wait longer before the next try." };
    case 502:
    case 504:
      return {
        what: `The proxy in front of ${app} couldn't get an answer from it.`,
        look: "The app itself is probably down or still starting.",
      };
    case 503:
      return {
        what: `${app} said it isn't available right now.`,
        look: "This is common during a restart, a deploy or an overload.",
      };
    default:
      return status >= 500
        ? { what: `${app} received the event and failed while handling it.`, look: "Its own error log at this time will have the reason." }
        : { what: `${app} answered with an unexpected status.`, look: "Relay treats anything outside 200 to 299 as not delivered." };
  }
}

export type StopReason = "out_of_tries" | "rejected" | "blocked";

/** Why Relay stopped trying by itself. */
export function explainStop(reason: StopReason | null, attempts: number, app: string): string {
  switch (reason) {
    case "rejected":
      return `${app} turned this event down, and trying again would get the same answer.`;
    case "blocked":
      return "The address isn't one Relay is allowed to send to.";
    default:
      return `All ${attempts} tries failed.`;
  }
}
