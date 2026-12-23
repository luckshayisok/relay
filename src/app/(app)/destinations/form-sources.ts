import { RELAY_SOURCE } from "@/lib/subscriptions";
import { listSources } from "@/server/queries/events";
import { PROVIDERS, sourceLabel } from "@/server/sources";

/** Every service a destination can choose from: the known ones, and any other that has sent something. */
export async function sourcesToChooseFrom(alreadyChosen: string[] = []) {
  const chosen = alreadyChosen.filter((rule) => rule !== "*").map((rule) => rule.slice(0, rule.indexOf(":")));
  const services = new Set([...Object.keys(PROVIDERS), ...(await listSources()), ...chosen]);
  // Relay's own alerts are a different kind of thing, so they go last.
  services.delete(RELAY_SOURCE);
  return [...services, RELAY_SOURCE].map((value) => ({ value, label: sourceLabel(value) }));
}
