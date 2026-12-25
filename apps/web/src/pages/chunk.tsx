import { Suspense, type ComponentType } from 'react';
import { LoadingState } from '../components/ui/States';

/**
 * A group of pages that is downloaded when the first of them is opened, so that a visitor of the public website does
 * not download the staff application. `preload` starts the download earlier (after sign-in) and is awaited by the tests.
 */
export function chunk<M extends Record<string, unknown>>(load: () => Promise<M>) {
  let pages: M | undefined;
  let failure: { reason: unknown } | undefined;
  let loading: Promise<unknown> | undefined;
  const preload = () =>
    (loading ??= load().then(
      (m) => (pages = m),
      (reason: unknown) => {
        failure = { reason };
      },
    ));
  return {
    preload,
    page(name: keyof M) {
      function Page() {
        if (failure) throw failure.reason;
        // Suspense shows "Loading" until the promise settles. Pages that are already here show at once.
        if (!pages) throw preload();
        const Content = pages[name] as ComponentType;
        return <Content />;
      }
      return (
        <Suspense fallback={<LoadingState label="Loading" rows={3} />}>
          <Page />
        </Suspense>
      );
    },
  };
}
