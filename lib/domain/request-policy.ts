import { buildBurpIdentificationHeaders, type BurpHeaderConfig } from './burp';

export const HEADER_RULE_ACTIONS = ['set', 'remove'] as const;

export type HeaderRuleAction = (typeof HEADER_RULE_ACTIONS)[number];

/**
 * Firefox-supported HTTP resource types exposed for per-rule scoping in `onBeforeSendHeaders`.
 * Omitting `resourceTypes` (or leaving it empty) applies the rule to all intercepted HTTP/HTTPS requests.
 */
export const HEADER_RULE_RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'xmlhttprequest',
  'script',
  'stylesheet',
  'image',
  'font',
  'media',
  'object',
  'ping',
  'beacon',
  'csp_report',
  'web_manifest',
  'other',
] as const;

export type HeaderRuleResourceType = (typeof HEADER_RULE_RESOURCE_TYPES)[number];

export const HEADER_RULE_RESOURCE_TYPE_LABELS: Readonly<Record<HeaderRuleResourceType, string>> = {
  main_frame: 'Document (main_frame)',
  sub_frame: 'Iframe (sub_frame)',
  xmlhttprequest: 'Fetch / XHR',
  script: 'Script',
  stylesheet: 'Stylesheet',
  image: 'Image',
  font: 'Font',
  media: 'Media',
  object: 'Object',
  ping: 'Ping',
  beacon: 'Beacon',
  csp_report: 'CSP Report',
  web_manifest: 'Web Manifest',
  other: 'Other',
};

/**
 * Allowed regex flags for Match & Replace rules.
 * `y` (sticky) is stateful and error-prone across headers; `d` and `v` are unnecessary here.
 */
export const MATCH_REPLACE_ALLOWED_FLAGS = ['g', 'i', 'm', 's', 'u'] as const;

export type MatchReplaceFlag = (typeof MATCH_REPLACE_ALLOWED_FLAGS)[number];

export const MATCH_REPLACE_FLAG_LABELS: Readonly<Record<MatchReplaceFlag, string>> = {
  g: 'Global (replace all matches)',
  i: 'Case-insensitive',
  m: 'Multiline',
  s: 'Dot matches newline',
  u: 'Unicode',
};

export const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
export const MAX_HEADER_NAME_LENGTH = 128;
export const MAX_HEADER_VALUE_LENGTH = 8192;
export const MAX_MATCH_PATTERN_LENGTH = 512;
export const MAX_MATCH_REPLACEMENT_LENGTH = 2048;

const CONTROL_CHAR_PATTERN = /[\r\n\0]/;

const SENSITIVE_HEADER_NAMES: ReadonlySet<string> = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
]);

export type HeaderRule = {
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly enabled: boolean;
  readonly action: HeaderRuleAction;
  readonly resourceTypes?: readonly HeaderRuleResourceType[];
};

export type MatchReplaceRule = {
  readonly id: string;
  readonly pattern: string;
  readonly replacement: string;
  readonly flags: string;
  readonly enabled: boolean;
  readonly order: number;
  readonly target: 'request-header-value';
};

/**
 * Minimal browser-independent HTTP header shape matching Firefox `webRequest._HttpHeaders`.
 */
export type HttpHeaderEntry = {
  readonly name: string;
  readonly value?: string | undefined;
  readonly binaryValue?: readonly number[] | undefined;
};

export type RequestContext = {
  readonly cookieStoreId?: string | undefined;
  readonly resourceType: string;
  readonly headers: readonly HttpHeaderEntry[];
};

export type CompiledHeaderRule = {
  readonly id: string;
  readonly name: string;
  readonly normalizedName: string;
  readonly value: string;
  readonly action: HeaderRuleAction;
  readonly resourceTypes: ReadonlySet<string> | null;
};

export type CompiledMatchReplaceRule = {
  readonly id: string;
  readonly regex: RegExp;
  readonly replacement: string;
  readonly order: number;
  readonly originalIndex: number;
};

export type RuleDiagnostic = {
  readonly containerId: string;
  readonly ruleKind: 'header' | 'match-replace';
  readonly ruleId: string;
  readonly reason: string;
};

export type CompiledContainerPolicy = {
  readonly containerId: string;
  readonly firefoxCookieStoreId: string;
  readonly enabled: boolean;
  readonly headers: readonly CompiledHeaderRule[];
  readonly matchReplaceRules: readonly CompiledMatchReplaceRule[];
  readonly burpHeaders: readonly CompiledHeaderRule[];
};

export type CompiledPolicySnapshot = {
  readonly byCookieStoreId: ReadonlyMap<string, CompiledContainerPolicy>;
  readonly diagnostics: readonly RuleDiagnostic[];
};

export type RequestTransformResult = {
  readonly changed: boolean;
  readonly headers: readonly HttpHeaderEntry[];
  readonly failedRuleIds: readonly string[];
};

export function normalizeHeaderName(name: string): string {
  return name.trim().toLowerCase();
}

export function isValidHeaderName(name: string): boolean {
  if (hasControlCharacters(name)) {
    return false;
  }
  const trimmed = name.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_HEADER_NAME_LENGTH &&
    HEADER_NAME_PATTERN.test(trimmed)
  );
}

export function hasControlCharacters(value: string): boolean {
  return CONTROL_CHAR_PATTERN.test(value);
}

export function isSensitiveHeaderName(name: string): boolean {
  return SENSITIVE_HEADER_NAMES.has(normalizeHeaderName(name));
}

export function validateRegexFlags(
  flags: string,
):
  | { readonly ok: true; readonly canonical: string }
  | { readonly ok: false; readonly reason: string } {
  const seen = new Set<string>();
  for (const ch of flags) {
    if (!(MATCH_REPLACE_ALLOWED_FLAGS as readonly string[]).includes(ch)) {
      return {
        ok: false,
        reason: `Unsupported regex flag "${ch}". Allowed flags: ${MATCH_REPLACE_ALLOWED_FLAGS.join(', ')}.`,
      };
    }
    if (seen.has(ch)) {
      return {
        ok: false,
        reason: `Duplicate regex flag "${ch}".`,
      };
    }
    seen.add(ch);
  }
  const canonical = MATCH_REPLACE_ALLOWED_FLAGS.filter((flag) => seen.has(flag)).join('');
  return { ok: true, canonical };
}

export function compileRegex(
  pattern: string,
  flags: string,
): { readonly ok: true; readonly regex: RegExp } | { readonly ok: false; readonly reason: string } {
  if (pattern.length === 0) {
    return { ok: false, reason: 'Regex pattern is required.' };
  }
  if (pattern.length > MAX_MATCH_PATTERN_LENGTH) {
    return {
      ok: false,
      reason: `Regex pattern must be ${String(MAX_MATCH_PATTERN_LENGTH)} characters or fewer.`,
    };
  }
  const flagResult = validateRegexFlags(flags);
  if (!flagResult.ok) {
    return flagResult;
  }
  try {
    return { ok: true, regex: new RegExp(pattern, flagResult.canonical) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `Invalid regular expression: ${message}` };
  }
}

export function sortMatchReplaceRules(
  rules: readonly MatchReplaceRule[],
): readonly MatchReplaceRule[] {
  return [...rules]
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => {
      if (a.rule.order !== b.rule.order) {
        return a.rule.order - b.rule.order;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.rule);
}

/**
 * Normalizes rule order numbers to sequential 0..N-1 integers while preserving relative order.
 */
export function reindexMatchReplaceRules(
  rules: readonly MatchReplaceRule[],
): readonly MatchReplaceRule[] {
  return rules.map((rule, index) => ({
    ...rule,
    order: index,
  }));
}

/**
 * Compiles all container request policies into an immutable hot-path snapshot.
 * Invalid rules are isolated into `diagnostics` and skipped without affecting valid rules.
 */
export function compileContainerPolicies(
  containers: readonly {
    readonly id: string;
    readonly firefoxCookieStoreId: string;
    readonly name?: string;
    readonly color?: string;
    readonly note?: string;
    readonly sendBurpHeaders?: boolean;
    readonly enabled: boolean;
    readonly headers: readonly HeaderRule[];
    readonly matchReplaceRules: readonly MatchReplaceRule[];
  }[],
  burpConfig?: BurpHeaderConfig,
): CompiledPolicySnapshot {
  const byCookieStoreId = new Map<string, CompiledContainerPolicy>();
  const diagnostics: RuleDiagnostic[] = [];

  for (const container of containers) {
    if (!container.enabled) {
      byCookieStoreId.set(container.firefoxCookieStoreId, {
        containerId: container.id,
        firefoxCookieStoreId: container.firefoxCookieStoreId,
        enabled: false,
        headers: [],
        matchReplaceRules: [],
        burpHeaders: [],
      });
      continue;
    }

    const compiledHeaders: CompiledHeaderRule[] = [];
    for (const rule of container.headers) {
      if (!rule.enabled) {
        continue;
      }
      const trimmedName = rule.name.trim();
      if (!isValidHeaderName(trimmedName)) {
        diagnostics.push({
          containerId: container.id,
          ruleKind: 'header',
          ruleId: rule.id,
          reason: `Invalid HTTP header name (rule skipped).`,
        });
        continue;
      }
      if (rule.action === 'set' && hasControlCharacters(rule.value)) {
        diagnostics.push({
          containerId: container.id,
          ruleKind: 'header',
          ruleId: rule.id,
          reason: `Header value contains forbidden control characters (rule skipped).`,
        });
        continue;
      }
      if (rule.action === 'set' && rule.value.length > MAX_HEADER_VALUE_LENGTH) {
        diagnostics.push({
          containerId: container.id,
          ruleKind: 'header',
          ruleId: rule.id,
          reason: `Header value exceeds ${String(MAX_HEADER_VALUE_LENGTH)} characters (rule skipped).`,
        });
        continue;
      }

      const resourceTypes =
        rule.resourceTypes !== undefined && rule.resourceTypes.length > 0
          ? new Set<string>(rule.resourceTypes)
          : null;

      compiledHeaders.push({
        id: rule.id,
        name: trimmedName,
        normalizedName: normalizeHeaderName(trimmedName),
        value: rule.action === 'remove' ? '' : rule.value,
        action: rule.action,
        resourceTypes,
      });
    }

    const compiledMatchReplace: CompiledMatchReplaceRule[] = [];
    container.matchReplaceRules.forEach((rule, originalIndex) => {
      if (!rule.enabled) {
        return;
      }
      if (hasControlCharacters(rule.replacement)) {
        diagnostics.push({
          containerId: container.id,
          ruleKind: 'match-replace',
          ruleId: rule.id,
          reason: 'Replacement value contains forbidden control characters (rule skipped).',
        });
        return;
      }
      if (rule.replacement.length > MAX_MATCH_REPLACEMENT_LENGTH) {
        diagnostics.push({
          containerId: container.id,
          ruleKind: 'match-replace',
          ruleId: rule.id,
          reason: `Replacement value exceeds ${String(MAX_MATCH_REPLACEMENT_LENGTH)} characters (rule skipped).`,
        });
        return;
      }
      const regexResult = compileRegex(rule.pattern, rule.flags);
      if (!regexResult.ok) {
        diagnostics.push({
          containerId: container.id,
          ruleKind: 'match-replace',
          ruleId: rule.id,
          reason: regexResult.reason,
        });
        return;
      }

      compiledMatchReplace.push({
        id: rule.id,
        regex: regexResult.regex,
        replacement: rule.replacement,
        order: rule.order,
        originalIndex,
      });
    });

    compiledMatchReplace.sort((a, b) => {
      if (a.order !== b.order) {
        return a.order - b.order;
      }
      return a.originalIndex - b.originalIndex;
    });

    const compiledBurpHeaders: CompiledHeaderRule[] =
      burpConfig !== undefined
        ? buildBurpIdentificationHeaders(burpConfig, {
            name: container.name ?? '',
            color: container.color ?? '',
            note: container.note ?? '',
            sendBurpHeaders: container.sendBurpHeaders ?? true,
          }).map((entry, idx) => ({
            id: `burp-${container.id}-${String(idx)}`,
            name: entry.name,
            normalizedName: normalizeHeaderName(entry.name),
            value: entry.value,
            action: 'set' as const,
            resourceTypes: null,
          }))
        : [];

    byCookieStoreId.set(container.firefoxCookieStoreId, {
      containerId: container.id,
      firefoxCookieStoreId: container.firefoxCookieStoreId,
      enabled: true,
      headers: compiledHeaders,
      matchReplaceRules: compiledMatchReplace,
      burpHeaders: compiledBurpHeaders,
    });
  }

  return { byCookieStoreId, diagnostics };
}

function cloneHeader(header: HttpHeaderEntry): HttpHeaderEntry {
  if (header.binaryValue !== undefined) {
    return {
      name: header.name,
      ...(header.value !== undefined ? { value: header.value } : {}),
      binaryValue: [...header.binaryValue],
    };
  }
  return {
    name: header.name,
    ...(header.value !== undefined ? { value: header.value } : {}),
  };
}

function applySetHeaderRule(
  headers: HttpHeaderEntry[],
  rule: CompiledHeaderRule,
): { readonly headers: HttpHeaderEntry[]; readonly changed: boolean } {
  let replacedFirst = false;
  let ruleChanged = false;
  const deduped: HttpHeaderEntry[] = [];

  for (const header of headers) {
    if (normalizeHeaderName(header.name) !== rule.normalizedName) {
      deduped.push(header);
      continue;
    }
    if (!replacedFirst) {
      replacedFirst = true;
      if (
        header.name !== rule.name ||
        header.value !== rule.value ||
        header.binaryValue !== undefined
      ) {
        ruleChanged = true;
        deduped.push({ name: rule.name, value: rule.value });
      } else {
        deduped.push(header);
      }
    } else {
      // Subsequent duplicate removed deterministically.
      ruleChanged = true;
    }
  }

  if (!replacedFirst) {
    deduped.push({ name: rule.name, value: rule.value });
    ruleChanged = true;
  }

  return { headers: ruleChanged ? deduped : headers, changed: ruleChanged };
}

/**
 * Deterministic request header transformation pipeline (pure, never mutates input arrays or entries).
 *
 * Execution order:
 * 1. Resolve container policy strictly from `context.cookieStoreId`.
 * 2. Skip missing, untracked, or disabled containers.
 * 3. Apply enabled Match & Replace rules to UTF-8 request-header values in ascending `order`.
 *    - Binary headers without a UTF-8 `value` are preserved untouched.
 *    - Replacement outputs containing CR/LF/NUL are rejected so a single rule cannot inject headers.
 * 4. Apply enabled Header rules scoped to `context.resourceType`:
 *    - `remove`: removes ALL case-insensitive matches.
 *    - `set`: replaces the FIRST case-insensitive match in place (using the rule's configured name)
 *      and removes any subsequent duplicate occurrences. If absent, appends the header.
 */
export function applyRequestPolicy(
  snapshot: CompiledPolicySnapshot,
  context: RequestContext,
): RequestTransformResult {
  if (context.cookieStoreId === undefined || context.cookieStoreId.length === 0) {
    return { changed: false, headers: context.headers, failedRuleIds: [] };
  }

  const policy = snapshot.byCookieStoreId.get(context.cookieStoreId);
  if (!policy?.enabled) {
    return { changed: false, headers: context.headers, failedRuleIds: [] };
  }

  if (
    policy.matchReplaceRules.length === 0 &&
    policy.headers.length === 0 &&
    policy.burpHeaders.length === 0
  ) {
    return { changed: false, headers: context.headers, failedRuleIds: [] };
  }

  let nextHeaders: HttpHeaderEntry[] = context.headers.map(cloneHeader);
  let changed = false;
  const failedRuleIds: string[] = [];

  for (const rule of policy.matchReplaceRules) {
    try {
      let ruleChanged = false;
      const updatedHeaders: HttpHeaderEntry[] = [];
      for (const header of nextHeaders) {
        if (header.value === undefined) {
          updatedHeaders.push(header);
          continue;
        }
        rule.regex.lastIndex = 0;
        const replaced = header.value.replace(rule.regex, rule.replacement);
        if (replaced === header.value) {
          updatedHeaders.push(header);
          continue;
        }
        if (hasControlCharacters(replaced) || replaced.length > MAX_HEADER_VALUE_LENGTH) {
          throw new Error('Replacement produced an invalid header value.');
        }
        ruleChanged = true;
        updatedHeaders.push({
          name: header.name,
          value: replaced,
        });
      }
      if (ruleChanged) {
        nextHeaders = updatedHeaders;
        changed = true;
      }
    } catch {
      failedRuleIds.push(rule.id);
    }
  }

  for (const rule of policy.headers) {
    if (rule.resourceTypes !== null && !rule.resourceTypes.has(context.resourceType)) {
      continue;
    }

    if (rule.action === 'remove') {
      const filtered = nextHeaders.filter(
        (header) => normalizeHeaderName(header.name) !== rule.normalizedName,
      );
      if (filtered.length !== nextHeaders.length) {
        nextHeaders = filtered;
        changed = true;
      }
      continue;
    }

    const setResult = applySetHeaderRule(nextHeaders, rule);
    if (setResult.changed) {
      nextHeaders = setResult.headers;
      changed = true;
    }
  }

  // Step 6: optional Burp identification headers (opt-in, applied after custom header rules).
  for (const rule of policy.burpHeaders) {
    const setResult = applySetHeaderRule(nextHeaders, rule);
    if (setResult.changed) {
      nextHeaders = setResult.headers;
      changed = true;
    }
  }

  return {
    changed,
    headers: changed ? nextHeaders : context.headers,
    failedRuleIds,
  };
}
