import {
  buildConfigExportBundle,
  buildConfigExportFilename,
  serializeConfigExport,
  summarizeConfigImport,
  type ConfigExportBundle,
  type ConfigImportSummary,
} from '../domain/config-export';
import {
  getConfigRepository,
  getContainerProxyRepository,
  getGlobalProxyRepository,
} from './config-service';
import type { ConfigRepository } from '../storage/config-repository';
import type { ContainerProxyRepository, GlobalProxyRepository } from '../storage/proxy-repository';

export type ConfigExportPayload = {
  readonly bundle: ConfigExportBundle;
  readonly json: string;
  readonly filename: string;
  readonly summary: ConfigImportSummary;
};

export type ConfigExportService = {
  exportConfig(options?: { readonly includeProxyCredentials?: boolean }): Promise<ConfigExportPayload>;
  importConfig(bundle: ConfigExportBundle): Promise<ConfigImportSummary>;
};

export function createConfigExportService(
  deps: {
    readonly configRepository: ConfigRepository;
    readonly globalProxyRepository: GlobalProxyRepository;
    readonly containerProxyRepository: ContainerProxyRepository;
  },
  now: () => number = () => Date.now(),
): ConfigExportService {
  return {
    async exportConfig(options = {}): Promise<ConfigExportPayload> {
      const [configRes, globalProxyRes, containerProxiesRes] = await Promise.all([
        deps.configRepository.load(),
        deps.globalProxyRepository.load(),
        deps.containerProxyRepository.load(),
      ]);

      const exportedAt = now();
      const bundle = buildConfigExportBundle(
        {
          config: configRes.config,
          globalProxy: globalProxyRes.data,
          containerProxies: containerProxiesRes.data,
        },
        {
          includeProxyCredentials: options.includeProxyCredentials === true,
          now: exportedAt,
        },
      );

      return {
        bundle,
        json: serializeConfigExport(bundle),
        filename: buildConfigExportFilename(exportedAt),
        summary: summarizeConfigImport(bundle),
      };
    },

    async importConfig(bundle: ConfigExportBundle): Promise<ConfigImportSummary> {
      await deps.configRepository.save(bundle.config);
      await deps.globalProxyRepository.save(bundle.globalProxy);
      await deps.containerProxyRepository.save(bundle.containerProxies);
      return summarizeConfigImport(bundle);
    },
  };
}

let defaultExportService: ConfigExportService | null = null;

export function getConfigExportService(): ConfigExportService {
  defaultExportService ??= createConfigExportService({
    configRepository: getConfigRepository(),
    globalProxyRepository: getGlobalProxyRepository(),
    containerProxyRepository: getContainerProxyRepository(),
  });
  return defaultExportService;
}
