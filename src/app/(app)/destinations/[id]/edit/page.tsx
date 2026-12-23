import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { PageHeading } from "@/ui/layout";
import { DestinationForm } from "../../destination-form";
import { sourcesToChooseFrom } from "../../form-sources";

export const metadata: Metadata = { title: "Edit destination" };

export default async function EditDestination({ params }: PageProps<"/destinations/[id]/edit">) {
  const destination = await db.destination.findUnique({ where: { id: (await params).id } });
  if (!destination) notFound();
  const { id, name, kind, url, subscriptions, timeoutMs, maxInFlight, maxAttempts, baseDelaySec, maxDelaySec } = destination;

  return (
    <>
      <PageHeading title={`Edit ${name}`} />
      <DestinationForm
        sources={await sourcesToChooseFrom(subscriptions)}
        values={{ id, name, kind, url: url ?? "", subscriptions, timeoutSec: timeoutMs / 1000, maxInFlight, maxAttempts, baseDelaySec, maxDelaySec }}
      />
      <p className="mt-10 max-w-2xl border-t border-rule pt-5 text-sm text-soft">
        Retiring this app? Choose nothing for every service. It gets no new events, and the record of what it was sent stays. That
        record is why there’s no delete button.
      </p>
    </>
  );
}
