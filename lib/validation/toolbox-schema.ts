import { z } from './zod';
import { MAX_TOOLBOX_PARAM_LENGTH } from '../constants';
import {
  EXECUTION_WORLDS,
  getToolboxToolById,
  isWorldAllowedForTool,
  TOOLBOX_TOOL_IDS,
  type ToolboxExecutionRequest,
} from '../domain/toolbox';
import type { ValidationResult } from './config-schema';

function formatIssues(error: z.ZodError): {
  error: string;
  fieldErrors: Record<string, string>;
} {
  const fieldErrors: Record<string, string> = {};
  const parts: string[] = [];
  for (const issue of error.issues) {
    const key = issue.path.join('.') || 'root';
    fieldErrors[key] ??= issue.message;
    parts.push(`${key}: ${issue.message}`);
  }
  return { error: parts.join('; '), fieldErrors };
}

export const toolboxExecutionWorldSchema = z.enum(EXECUTION_WORLDS);
export const toolboxToolIdSchema = z.enum(TOOLBOX_TOOL_IDS);

export const toolboxExecutionRequestSchema = z
  .object({
    tabId: z.number().int().nonnegative(),
    toolId: toolboxToolIdSchema,
    world: toolboxExecutionWorldSchema,
    allFrames: z.boolean(),
    params: z.record(
      z.string().min(1).max(64),
      z.union([z.string().max(MAX_TOOLBOX_PARAM_LENGTH), z.boolean()]),
    ),
    confirmed: z.boolean(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.confirmed) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmed'],
        message: 'Explicit user confirmation is required before executing a toolbox action.',
      });
    }

    const tool = getToolboxToolById(value.toolId);
    if (!isWorldAllowedForTool(tool, value.world)) {
      ctx.addIssue({
        code: 'custom',
        path: ['world'],
        message: `Tool "${tool.name}" only supports: ${tool.allowedWorlds.join(', ')}.`,
      });
    }

    if (value.toolId === 'selector-query') {
      const selector = value.params.selector;
      if (typeof selector !== 'string' || selector.trim().length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['params', 'selector'],
          message: 'A non-empty CSS selector is required.',
        });
      }
    }

    if (value.toolId === 'send-postmessage') {
      const targetOrigin = value.params.targetOrigin;
      if (typeof targetOrigin !== 'string' || targetOrigin.trim().length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['params', 'targetOrigin'],
          message: 'Target origin is required (exact origin or "*").',
        });
      } else if (targetOrigin.trim() !== '*') {
        try {
          const parsed = new URL(targetOrigin.trim());
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            ctx.addIssue({
              code: 'custom',
              path: ['params', 'targetOrigin'],
              message: 'Target origin must use http:// or https://, or be "*".',
            });
          }
        } catch {
          ctx.addIssue({
            code: 'custom',
            path: ['params', 'targetOrigin'],
            message: 'Enter a valid origin URL (e.g. https://example.com) or "*".',
          });
        }
      }

      const payloadJson = value.params.payloadJson;
      if (typeof payloadJson !== 'string' || payloadJson.trim().length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['params', 'payloadJson'],
          message: 'JSON payload is required.',
        });
      } else {
        try {
          JSON.parse(payloadJson);
        } catch {
          ctx.addIssue({
            code: 'custom',
            path: ['params', 'payloadJson'],
            message: 'Payload must be valid JSON.',
          });
        }
      }
    }
  });

export function validateToolboxExecutionRequest(
  input: unknown,
): ValidationResult<ToolboxExecutionRequest> {
  const result = toolboxExecutionRequestSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  return { ok: true, data: result.data };
}
