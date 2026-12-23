/** Shown while a screen reads from the database. The shapes match what's coming, so nothing jumps. */
export default function Loading() {
  return (
    <div role="status" className="pt-10">
      <span className="sr-only">Loading</span>
      <div aria-hidden className="animate-loading space-y-10">
        <div className="space-y-4">
          <div className="h-9 w-3/4 max-w-md rounded-sm bg-rule" />
          <div className="h-5 w-full max-w-xl rounded-sm bg-rule/60" />
        </div>
        <div className="space-y-px">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-14 border-t border-rule bg-sheet/60" />
          ))}
        </div>
      </div>
    </div>
  );
}
