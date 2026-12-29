import { type ComponentProps, type ComponentType, createElement, type FunctionComponent, lazy } from "react";

/**
 * React's `lazy`, for a part of the app whose code is fetched the first time it shows. `lazy` keeps a failure
 * for good: a part first opened while the connection was gone would stay broken until the app is loaded again.
 * This one asks for the code again once there is a connection.
 */
export function lazyPart<Part extends ComponentType<any>>(load: () => Promise<{ default: Part }>): FunctionComponent<ComponentProps<Part>> {
  const ask = () =>
    lazy(() =>
      load().catch((error: unknown) => {
        window.addEventListener("online", () => (part = ask()), { once: true });
        throw error;
      }),
    );
  let part = ask();
  return (props) => createElement(part, props);
}
