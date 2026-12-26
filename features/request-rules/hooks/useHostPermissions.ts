import { useCallback, useEffect, useState } from 'preact/hooks';
import { createFirefoxHostPermissionsAdapter } from '../../../lib/browser/permissions';
import { getErrorMessage } from '../../../lib/errors';

const hostPermissionsAdapter = createFirefoxHostPermissionsAdapter();

export type UseHostPermissionsState = {
  readonly granted: boolean | null;
  readonly requesting: boolean;
  readonly error: string | null;
  readonly requestAccess: () => Promise<boolean>;
};

export function useHostPermissions(): UseHostPermissionsState {
  const [granted, setGranted] = useState<boolean | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const refresh = (): void => {
      void hostPermissionsAdapter
        .check()
        .then((isGranted) => {
          if (active) {
            setGranted(isGranted);
          }
        })
        .catch((checkError: unknown) => {
          if (active) {
            setError(getErrorMessage(checkError));
            setGranted(false);
          }
        });
    };

    refresh();
    const unsubscribe = hostPermissionsAdapter.subscribe(() => {
      refresh();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const requestAccess = useCallback(async (): Promise<boolean> => {
    setRequesting(true);
    setError(null);
    try {
      const ok = await hostPermissionsAdapter.request();
      setGranted(ok);
      return ok;
    } catch (requestError: unknown) {
      setError(getErrorMessage(requestError));
      return false;
    } finally {
      setRequesting(false);
    }
  }, []);

  return {
    granted,
    requesting,
    error,
    requestAccess,
  };
}
