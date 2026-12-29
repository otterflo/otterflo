import { useEffect, useState, type ComponentType } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { cn } from "@otterflo/ui/lib/utils";
import { tryAgain } from "@/shell/no-page";
import { ItemBody } from "./item-page";
import type { InboxRow, InboxViewProps } from "./rows";

/*
 * A kind's page, loaded when its first item opens: the count in the left menu and the side panel need
 * none of it. One that doesn't come says so and is asked for again, by itself once there is a connection,
 * and after that the whole app is: a newer version may have been put in place, and what this one asks for
 * is gone.
 */

type View<T extends InboxRow> = ComponentType<InboxViewProps<T>>;
/** `preload`: someone is about to open one. */
type LazyView<T extends InboxRow> = View<T> & { preload?: () => Promise<void> };

export function lazyView<T extends InboxRow>(load: () => Promise<View<T>>, reload: () => void = tryAgain): LazyView<T> {
  let loaded: View<T> | null = null;
  let failures = 0;
  const preload = async () => {
    loaded ??= await load();
  };
  function Lazy(props: InboxViewProps<T>) {
    const [Loaded, setLoaded] = useState<View<T> | null>(() => loaded);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Loaded || failed) return;
      let here = true;
      preload().then(
        () => {
          if (here) setLoaded(() => loaded);
        },
        () => {
          failures += 1;
          if (here) setFailed(true);
        },
      );
      return () => {
        here = false;
      };
    }, [Loaded, failed]);
    useEffect(() => {
      if (!failed) return;
      const again = () => setFailed(false);
      window.addEventListener("online", again);
      return () => window.removeEventListener("online", again);
    }, [failed]);
    if (Loaded) return <Loaded {...props} />;
    if (!failed) return <ItemLoading title={props.line.title} />;
    return (
      <ItemBody title={props.line.title} detail="This didn't load.">
        <div>
          <Button size="page" variant="outline" onClick={() => (failures > 1 ? reload() : setFailed(false))}>
            Try again
          </Button>
        </div>
      </ItemBody>
    );
  }
  return Object.assign(Lazy, { preload });
}

/** What an item says is on its way. Its question may be known already. The shape comes late, so one that is there in a moment shows none. */
export function ItemLoading({ title }: { title?: string }) {
  return (
    <ItemBody title={title ?? <Skeleton className={cn("h-8 w-3/5", LATE)} />} detail={<Skeleton className={cn("h-3.5 w-44", LATE)} />}>
      <Skeleton role="status" aria-label="Loading" className={cn("h-56 w-full rounded-xl", LATE)} />
    </ItemBody>
  );
}

const LATE = "opacity-100 transition-opacity delay-300 duration-200 motion-reduce:duration-0 starting:opacity-0";
