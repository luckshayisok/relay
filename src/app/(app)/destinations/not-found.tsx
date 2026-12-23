import { ButtonLink } from "@/ui/button";

export default function DestinationNotFound() {
  return (
    <div className="py-16">
      <h1 className="text-xl">There’s no destination here.</h1>
      <p className="mt-2 text-soft">The link may be incomplete.</p>
      <ButtonLink href="/destinations" className="mt-5">See all destinations</ButtonLink>
    </div>
  );
}
