import { z } from './zod';
import {
  CONFIG_EXPORT_FORMAT,
  CONFIG_EXPORT_VERSION,
  MAX_CONFIG_IMPORT_BYTES,
  type ConfigExportBundle,
} from '../domain/config-export';
import { migrateConfig } from '../storage/migrations';
import { validateContainerProxyStore, validateGlobalProxyConfig } from './proxy-schema';

export type ConfigImportValidationResult =
  | { readonly ok: true; readonly bundle: ConfigExportBundle }
  | { readonly ok: false; readonly error: string };

const envelopeSchema = z
  .object({
    format: z.literal(CONFIG_EXPORT_FORMAT),
    exportVersion: z.literal(CONFIG_EXPORT_VERSION),
    exportedAt: z.number().int().nonnegative(),
    config: z.unknown(),
    globalProxy: z.unknown(),
    containerProxies: z.unknown(),
  })
  .strict();

export function parseAndValidateConfigImport(rawText: string): ConfigImportValidationResult {
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength === 0) {
    return { ok: false, error: 'The selected file is empty.' };
  }
  if (byteLength > MAX_CONFIG_IMPORT_BYTES) {
    return {
      ok: false,
      error: `Import file exceeds the ${String(Math.round(MAX_CONFIG_IMPORT_BYTES / (1024 * 1024)))} MB safety limit.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Invalid JSON file. Could not parse configuration.' };
  }

  const envelope = envelopeSchema.safeParse(parsed);
  if (!envelope.success) {
    return {
      ok: false,
      error:
        'Unrecognized PwnTab export format. Select a JSON file exported from PwnTab (format "pwntab-config-export", version 1).',
    };
  }

  const configMigration = migrateConfig(envelope.data.config);
  if (!configMigration.ok) {
    return {
      ok: false,
      error: `Invalid PwnTab config section: ${configMigration.reason}`,
    };
  }

  const globalProxyResult = validateGlobalProxyConfig(envelope.data.globalProxy);
  if (!globalProxyResult.ok) {
    return {
      ok: false,
      error: `Invalid global proxy section: ${globalProxyResult.error}`,
    };
  }

  const containerProxiesResult = validateContainerProxyStore(envelope.data.containerProxies);
  if (!containerProxiesResult.ok) {
    return {
      ok: false,
      error: `Invalid container proxies section: ${containerProxiesResult.error}`,
    };
  }

  return {
    ok: true,
    bundle: {
      format: CONFIG_EXPORT_FORMAT,
      exportVersion: CONFIG_EXPORT_VERSION,
      exportedAt: envelope.data.exportedAt,
      config: configMigration.config,
      globalProxy: globalProxyResult.data,
      containerProxies: containerProxiesResult.data,
    },
  };
}
