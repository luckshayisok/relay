import dns from "node:dns";
import net from "node:net";
import { Agent, type Dispatcher } from "undici";
import { env } from "./env";

/**
 * Relay sends requests to addresses people type in, so without a check anyone who
 * can add a destination could use it to reach our own network or the cloud
 * provider's metadata service.
 */
const privateRanges = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], // includes 169.254.169.254, the metadata service
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  privateRanges.addSubnet(address, prefix, "ipv4");
}

/** Public IPv6 is all inside 2000::/3, so it is shorter to list what is allowed. */
const publicIpv6 = new net.BlockList();
publicIpv6.addSubnet("2000::", 3, "ipv6");
const reservedIpv6 = new net.BlockList();
for (const [address, prefix] of [
  ["2001::", 23], // protocol assignments, including Teredo tunnels
  ["2001:db8::", 32],
  ["2002::", 16], // 6to4, which can wrap a private IPv4 address
] as const) {
  reservedIpv6.addSubnet(address, prefix, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  switch (net.isIP(address)) {
    case 4:
      return !privateRanges.check(address, "ipv4");
    case 6:
      return publicIpv6.check(address, "ipv6") && !reservedIpv6.check(address, "ipv6");
    default:
      return false;
  }
}

export class BlockedAddress extends Error {
  readonly code = "BLOCKED_ADDRESS";
}

/** The host of a URL, without the brackets an IPv6 address has. */
const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");

/** What's wrong with an endpoint URL, or null. Used when a destination is saved. */
export function urlProblem(value: string): string | null {
  const url = URL.parse(value);
  if (!url) return "Enter a full URL, such as https://shop.example.com/webhooks.";
  if (url.username || url.password) return "Remove the user name and password from the URL.";
  if (env().ALLOW_PRIVATE_DESTINATIONS) {
    return ["http:", "https:"].includes(url.protocol) ? null : "The URL has to start with https:// or http://.";
  }
  if (url.protocol !== "https:") return "The URL has to start with https://, because events contain customer details.";
  const host = hostOf(url);
  if (net.isIP(host) ? !isPublicAddress(host) : host === "localhost" || host.endsWith(".localhost")) {
    return "That address is inside a private network. Relay can only send to public addresses.";
  }
  return null;
}

/**
 * Checks the address that is actually about to be connected to. Checking the name
 * beforehand isn't enough, because it can resolve to something else a moment later.
 */
const publicOnlyLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    const blocked = addresses.find(({ address }) => !isPublicAddress(address));
    if (blocked) return callback(new BlockedAddress(`${hostname} resolves to ${blocked.address}`), "", 0);
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

const openAgent = new Agent();
const publicOnlyAgent = new Agent({ connect: { lookup: publicOnlyLookup } });

/** How to connect to a URL. `trusted` is for addresses Relay made itself. */
export function agentFor(url: string, trusted: boolean): Dispatcher {
  if (trusted || env().ALLOW_PRIVATE_DESTINATIONS) return openAgent;
  // Node skips the lookup when the host is already an address.
  const host = hostOf(new URL(url));
  if (net.isIP(host) && !isPublicAddress(host)) throw new BlockedAddress(`${host} is not a public address`);
  return publicOnlyAgent;
}
