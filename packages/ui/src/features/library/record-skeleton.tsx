import { Skeleton } from '../../skeleton';

const SKELETON_ROWS = [0, 1, 2, 3] as const;

/** RV-01 Loading: the header's actions and the definition rows as skeletons. */
export function RecordSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-4">
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-5 w-2/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
      <div aria-hidden className="flex flex-col gap-3">
        {SKELETON_ROWS.map((row) => (
          <div key={row} className="flex flex-col gap-1.5">
            <Skeleton className="h-3 w-1/5" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        ))}
      </div>
    </div>
  );
}
