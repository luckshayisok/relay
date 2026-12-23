import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-20 sm:px-6">
      <h1 className="text-verdict">There’s nothing at this address.</h1>
      <p className="mt-4 text-lg text-soft">
        Check the link, or{" "}
        <Link href="/" className="text-action underline underline-offset-4">
          go to the overview
        </Link>
        .
      </p>
    </main>
  );
}
