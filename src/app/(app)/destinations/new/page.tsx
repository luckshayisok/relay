import type { Metadata } from "next";
import { RETRY_PRESETS } from "@/lib/retry";
import { PageHeading } from "@/ui/layout";
import { DestinationForm } from "../destination-form";
import { sourcesToChooseFrom } from "../form-sources";

export const metadata: Metadata = { title: "Add a destination" };

export default async function NewDestination() {
  return (
    <>
      <PageHeading title="Add a destination" />
      <DestinationForm
        sources={await sourcesToChooseFrom()}
        values={{ id: null, name: "", kind: "http", url: "", subscriptions: ["*"], timeoutSec: 10, maxInFlight: 5, ...RETRY_PRESETS.standard }}
      />
    </>
  );
}
