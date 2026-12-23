import { appUrl, env } from "@/server/env";
import { PROVIDERS } from "@/server/sources";
import { CopyButton } from "@/ui/copy";
import { Sheet } from "@/ui/layout";

/** Where each service should send its webhooks, and whether Relay checks who sent them. */
export function IngestAddresses() {
  const settings = env();
  return (
    <Sheet>
      <ul className="divide-y divide-rule">
        {Object.entries(PROVIDERS).map(([source, { label, secretName }]) => (
          <Address key={source} name={label} url={`${appUrl()}/ingest/${source}`}>
            {settings[secretName] ? "Signatures are checked." : `Signatures aren’t checked yet. Set ${secretName} to turn that on.`}
          </Address>
        ))}
        <Address name="Anything else" url={`${appUrl()}/ingest/your-service`}>
          Pick any name. Send a webhook-id header so Relay can recognise repeats.
        </Address>
      </ul>
    </Sheet>
  );
}

function Address({ name, url, children }: { name: string; url: string; children: string }) {
  return (
    <li className="grid grid-cols-1 gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
      <span>{name}</span>
      <div className="min-w-0">
        <p className="flex items-start gap-2">
          <code className="min-w-0 font-mono text-sm leading-6 [overflow-wrap:anywhere]">{url}</code>
          <CopyButton text={url} label={`Copy the ${name} address`} />
        </p>
        <p className="text-sm text-soft">{children}</p>
      </div>
    </li>
  );
}
