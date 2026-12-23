import { env } from "@/server/env";
import { ButtonLink } from "@/ui/button";

export default function EventNotFound() {
  return (
    <div className="py-16">
      <h1 className="text-xl">There’s no event with this id.</h1>
      <p className="mt-2 max-w-prose text-soft">
        Relay removes events {env().RETENTION_DAYS} days after they arrive, unless they still need someone. If the link is newer
        than that, part of the id may be missing.
      </p>
      <ButtonLink href="/events" className="mt-5">Search all events</ButtonLink>
    </div>
  );
}
