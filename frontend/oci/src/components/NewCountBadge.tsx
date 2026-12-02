import "./NewCountBadge.css";

/** A count of New Feedback beside an Admin's entry (#620); nothing at zero.
 * Screen readers hear "2 new" after the entry's name. */
export function NewCountBadge({ count }: { count: number }): React.JSX.Element | null {
  if (count <= 0) {
    return null;
  }
  return (
    <>
      {" "}
      <span className="new-count-badge" role="img" aria-label={`${count} new`}>
        {count}
      </span>
    </>
  );
}
