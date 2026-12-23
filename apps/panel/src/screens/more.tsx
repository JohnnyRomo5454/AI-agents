import { useEffect, useRef } from "react";
import { useT } from "../i18n/index.tsx";
import { Button } from "../ui/ui.tsx";

/** Loads the next page when it comes into view, and is also a button for the keyboard. */
export function LoadMore({ onMore }: { onMore: () => void }) {
  const { t } = useT();
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) more.current();
    }, { rootMargin: "400px" });
    if (ref.current !== null) observer.observe(ref.current);
    return () => observer.disconnect();
  });
  return (
    <div ref={ref} className="load-more">
      <Button variant="ghost" onClick={onMore}>
        {t.common.loadMore}
      </Button>
    </div>
  );
}
