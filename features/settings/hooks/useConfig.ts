import { useCallback, useEffect, useState } from 'preact/hooks';
import {
  applyThemeToDocument,
  getSystemTheme,
  subscribeSystemTheme,
  type ResolvedTheme,
} from '../../../lib/browser/theme';
import type { BurpHeaderConfig } from '../../../lib/domain/burp';
import type { ConfigLoadStatus, PwnTabConfig, ThemeMode } from '../../../lib/domain/config';
import type { GlobalSecurityHeadersConfig } from '../../../lib/domain/security-headers';
import { getErrorMessage } from '../../../lib/errors';
import { getConfigService } from '../../../lib/services/config-service';

export type UseConfigState = {
  readonly config: PwnTabConfig | null;
  readonly status: ConfigLoadStatus | 'loading';
  readonly warning: string | null;
  readonly error: string | null;
  readonly saving: boolean;
  readonly systemTheme: ResolvedTheme;
  readonly setTheme: (theme: ThemeMode) => Promise<void>;
  readonly updateBurpConfig: (burp: BurpHeaderConfig) => Promise<void>;
  readonly updateSecurityHeaders: (securityHeaders: GlobalSecurityHeadersConfig) => Promise<void>;
  readonly resetConfig: () => Promise<void>;
};

export function useConfig(): UseConfigState {
  const [config, setConfig] = useState<PwnTabConfig | null>(null);
  const [status, setStatus] = useState<ConfigLoadStatus | 'loading'>('loading');
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());

  useEffect(() => {
    let active = true;
    const service = getConfigService();

    void service
      .load()
      .then((result) => {
        if (!active) {
          return;
        }
        setConfig(result.config);
        setStatus(result.status);
        setWarning(result.warning ?? null);
        setError(null);
        applyThemeToDocument(result.config.preferences.theme);
      })
      .catch((loadError: unknown) => {
        if (!active) {
          return;
        }
        setError(getErrorMessage(loadError));
        setStatus('recovered_corrupt');
      });

    const unsubscribeConfig = service.subscribe((nextConfig) => {
      if (!active) {
        return;
      }
      setConfig(nextConfig);
      setStatus('loaded');
      setWarning(null);
      setError(null);
      applyThemeToDocument(nextConfig.preferences.theme);
    });

    const unsubscribeSystemTheme = subscribeSystemTheme((nextTheme) => {
      if (active) {
        setSystemTheme(nextTheme);
      }
    });

    return () => {
      active = false;
      unsubscribeConfig();
      unsubscribeSystemTheme();
    };
  }, []);

  const setTheme = useCallback(async (theme: ThemeMode): Promise<void> => {
    setSaving(true);
    setError(null);
    applyThemeToDocument(theme);
    try {
      const updated = await getConfigService().updateTheme(theme);
      setConfig(updated);
      setStatus('loaded');
      setWarning(null);
    } catch (updateError: unknown) {
      setError(getErrorMessage(updateError));
    } finally {
      setSaving(false);
    }
  }, []);

  const updateBurpConfig = useCallback(async (burp: BurpHeaderConfig): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const updated = await getConfigService().updateBurpConfig(burp);
      setConfig(updated);
      setStatus('loaded');
      setWarning(null);
    } catch (updateError: unknown) {
      setError(getErrorMessage(updateError));
      throw updateError;
    } finally {
      setSaving(false);
    }
  }, []);

  const updateSecurityHeaders = useCallback(
    async (securityHeaders: GlobalSecurityHeadersConfig): Promise<void> => {
      setSaving(true);
      setError(null);
      try {
        const updated = await getConfigService().updateSecurityHeaders(securityHeaders);
        setConfig(updated);
        setStatus('loaded');
        setWarning(null);
      } catch (updateError: unknown) {
        setError(getErrorMessage(updateError));
        throw updateError;
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const resetConfig = useCallback(async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const defaults = await getConfigService().resetPreferences();
      setConfig(defaults);
      setStatus('loaded');
      setWarning(null);
      applyThemeToDocument(defaults.preferences.theme);
    } catch (resetError: unknown) {
      setError(getErrorMessage(resetError));
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    config,
    status,
    warning,
    error,
    saving,
    systemTheme,
    setTheme,
    updateBurpConfig,
    updateSecurityHeaders,
    resetConfig,
  };
}
