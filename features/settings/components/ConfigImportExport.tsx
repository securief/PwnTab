import { useRef, useState } from 'preact/hooks';
import { Button } from '../../../components/ui/Button';
import { Notice } from '../../../components/ui/Notice';
import {
  summarizeConfigImport,
  type ConfigExportBundle,
  type ConfigImportSummary,
} from '../../../lib/domain/config-export';
import { getErrorMessage } from '../../../lib/errors';
import { getConfigExportService } from '../../../lib/services/config-export-service';
import { parseAndValidateConfigImport } from '../../../lib/validation/config-export-schema';
import styles from './ConfigImportExport.module.css';

type PendingImport = {
  readonly filename: string;
  readonly bundle: ConfigExportBundle;
  readonly summary: ConfigImportSummary;
};

function downloadJsonFile(filename: string, jsonContent: string): void {
  const blob = new Blob([jsonContent], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function ConfigImportExport() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [includeProxyCredentials, setIncludeProxyCredentials] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resetFileInput = (): void => {
    if (fileInputRef.current !== null) {
      fileInputRef.current.value = '';
    }
  };

  const handleExport = (): void => {
    setError(null);
    setFeedback(null);
    setExporting(true);
    void getConfigExportService()
      .exportConfig({ includeProxyCredentials })
      .then((payload) => {
        downloadJsonFile(payload.filename, payload.json);
        setFeedback(
          includeProxyCredentials
            ? `Exported ${payload.filename} (including proxy credentials).`
            : `Exported ${payload.filename} (proxy credentials excluded).`,
        );
      })
      .catch((err: unknown) => {
        setError(`Export failed: ${getErrorMessage(err)}`);
      })
      .finally(() => {
        setExporting(false);
      });
  };

  const handleFileChange = (event: Event): void => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    setError(null);
    setFeedback(null);
    setPendingImport(null);

    if (file === undefined) {
      return;
    }

    void file
      .text()
      .then((text) => {
        const validation = parseAndValidateConfigImport(text);
        if (!validation.ok) {
          setError(validation.error);
          resetFileInput();
          return;
        }
        setPendingImport({
          filename: file.name,
          bundle: validation.bundle,
          summary: summarizeConfigImport(validation.bundle),
        });
      })
      .catch((err: unknown) => {
        setError(`Could not read selected file: ${getErrorMessage(err)}`);
        resetFileInput();
      });
  };

  const handleConfirmImport = (): void => {
    if (pendingImport === null) {
      return;
    }
    setError(null);
    setFeedback(null);
    setImporting(true);

    const { filename, bundle } = pendingImport;
    void getConfigExportService()
      .importConfig(bundle)
      .then((summary) => {
        setPendingImport(null);
        resetFileInput();
        setFeedback(
          `Imported ${filename}: ${String(summary.containerCount)} container record(s), ${String(summary.headerRuleCount)} header rule(s), ${String(summary.matchReplaceRuleCount)} match & replace rule(s).`,
        );
      })
      .catch((err: unknown) => {
        setError(`Import failed: ${getErrorMessage(err)}`);
      })
      .finally(() => {
        setImporting(false);
      });
  };

  const handleCancelImport = (): void => {
    setPendingImport(null);
    setError(null);
    resetFileInput();
  };

  return (
    <div class={styles.stack}>
      <Notice tone="warning">
        Exported JSON files contain PwnTab configuration only and may include sensitive custom
        header values or container notes. Store backup files securely and only import files you
        trust.
      </Notice>

      <div class={styles.section}>
        <h3 class={styles.sectionHeading}>Export</h3>
        <p class={styles.helper}>
          Saves preferences, Burp header settings, security header rules, container rules, and
          global/per-container proxy configurations to a local JSON file.
        </p>

        <label class={styles.toggleRow}>
          <input
            type="checkbox"
            class={styles.checkbox}
            checked={includeProxyCredentials}
            disabled={exporting || importing}
            onChange={(event) => {
              setIncludeProxyCredentials(event.currentTarget.checked);
            }}
          />
          <span>Include proxy authentication credentials (excluded by default)</span>
        </label>

        <div class={styles.actions}>
          <Button variant="primary" disabled={exporting || importing} onClick={handleExport}>
            {exporting ? 'Exporting...' : 'Export configuration (.json)'}
          </Button>
        </div>
      </div>

      <div class={styles.section}>
        <h3 class={styles.sectionHeading}>Import</h3>
        <p class={styles.helper}>
          Importing validates the file schema before applying. Native Firefox containers are not
          deleted; imported container rules match by Firefox cookie store ID.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          aria-label="Select PwnTab configuration JSON file"
          class={styles.fileInput}
          disabled={exporting || importing}
          onChange={handleFileChange}
        />

        {pendingImport !== null ? (
          <div class={styles.previewBox}>
            <p class={styles.previewTitle}>Ready to import: {pendingImport.filename}</p>
            <dl class={styles.previewGrid}>
              <div class={styles.previewRow}>
                <dt class={styles.previewLabel}>Exported</dt>
                <dd class={styles.previewValue}>
                  {new Date(pendingImport.summary.exportedAt).toLocaleString()}
                </dd>
              </div>
              <div class={styles.previewRow}>
                <dt class={styles.previewLabel}>Container records</dt>
                <dd class={styles.previewValue}>{pendingImport.summary.containerCount}</dd>
              </div>
              <div class={styles.previewRow}>
                <dt class={styles.previewLabel}>Header rules</dt>
                <dd class={styles.previewValue}>{pendingImport.summary.headerRuleCount}</dd>
              </div>
              <div class={styles.previewRow}>
                <dt class={styles.previewLabel}>Match &amp; Replace rules</dt>
                <dd class={styles.previewValue}>{pendingImport.summary.matchReplaceRuleCount}</dd>
              </div>
              <div class={styles.previewRow}>
                <dt class={styles.previewLabel}>Global proxy</dt>
                <dd class={styles.previewValue}>
                  {pendingImport.summary.globalProxyEnabled ? 'Enabled' : 'Disabled'}
                </dd>
              </div>
              <div class={styles.previewRow}>
                <dt class={styles.previewLabel}>Container proxy overrides</dt>
                <dd class={styles.previewValue}>
                  {pendingImport.summary.containerProxyOverrideCount}
                </dd>
              </div>
            </dl>
            <p class={styles.helper}>
              Applying this import replaces your current PwnTab configuration and proxy settings.
              {pendingImport.summary.containsProxyCredentials
                ? ' This file includes proxy authentication credentials.'
                : ''}
            </p>
            <div class={styles.actions}>
              <Button variant="primary" disabled={importing} onClick={handleConfirmImport}>
                {importing ? 'Importing...' : 'Apply import'}
              </Button>
              <Button variant="secondary" disabled={importing} onClick={handleCancelImport}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {error !== null ? <Notice tone="danger">{error}</Notice> : null}
      {feedback !== null ? (
        <p role="status" class={styles.statusText}>
          {feedback}
        </p>
      ) : null}
    </div>
  );
}
