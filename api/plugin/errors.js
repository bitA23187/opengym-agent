import { z } from 'zod';
import { failureKind } from './audit.js';
export const SCHEMA_VERSION='2026-10-28';

export class ConfirmationMismatchError extends Error {
  constructor(expected, received) {
    super('The confirmation summary must match the exact preview; preview again if it is unavailable.');
    this.expectedLength = expected.length;
    this.receivedLength = typeof received === 'string' ? received.length : null;
    if (this.receivedLength == null) return;

    const end = Math.min(this.expectedLength, this.receivedLength);
    let offset = 0;
    while (offset < end && expected[offset] === received[offset]) offset++;
    this.firstMismatchOffset = offset;
  }
}

function formatIssuePath(path) {
  if (!Array.isArray(path) || !path.length) return '$';
  let out = '';
  for (const seg of path) {
    if (typeof seg === 'number') out += `[${seg}]`;
    else {
      const safe = String(seg).replace(/[^A-Za-z0-9_$-]/g, '_').slice(0, 64);
      out += out ? `.${safe}` : safe;
    }
  }
  return out || '$';
}

function sanitizeIssueMessage(issue) {
  if (issue?.code === 'unrecognized_keys' && Array.isArray(issue.keys)) {
    const keys = issue.keys.slice(0, 5).map(k => JSON.stringify(String(k).slice(0, 40))).join(', ');
    return `Unrecognized key(s): ${keys}`;
  }
  return String(issue?.message || 'Invalid value').replace(/[\r\n]+/g, ' ').slice(0, 160);
}

export function validationIssues(error, limit = 8) {
  if (!(error instanceof z.ZodError) || !Array.isArray(error.issues)) return [];
  const seen = new Set();
  const out = [];
  for (const issue of error.issues) {
    const item = { path: formatIssuePath(issue.path), message: sanitizeIssueMessage(issue) };
    const key = `${item.path}:${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

export function validationPaths(error, limit = 8) {
  return [...new Set(validationIssues(error, limit).map(i => i.path))];
}

export function toolError(error,request_id,stage=null) {
  const error_code=stage==='authorization'||error?.requiredScopes?'authorization_required':stage==='tool_validation'||error instanceof z.ZodError?'invalid_arguments':failureKind(error);
  const retryable=error_code==='storage_error';
  const message=error_code==='storage_error'?'Storage unavailable; no changes confirmed.':error_code==='invalid_arguments'?'Invalid tool arguments':error?.message||'Tool failed';
  const issues=error_code==='invalid_arguments'?validationIssues(error):[];
  let details = {};
  if (error_code === 'invalid_arguments') {
    details = { action: 'Read tools/list and correct the supplied arguments.', ...(issues.length ? { issues } : {}) };
  } else if (error_code === 'revision_conflict' || error_code === 'preview_unavailable') {
    details = { action: 'Read current data and create a new preview.' };
  } else if (error_code === 'confirmation_mismatch' && error instanceof ConfirmationMismatchError) {
    details = {
      expected_length: error.expectedLength,
      received_length: error.receivedLength,
      first_mismatch_offset: error.firstMismatchOffset ?? null,
    };
  }
  return {error_code,request_id,retryable,schema_version:SCHEMA_VERSION,
    stage:stage||(error_code==='storage_error'?'storage':error?.requiredScopes?'authorization':'business'),
    message,details};
}
export function errorResult(error,request_id,stage=null) {
  return {isError:true,content:[{type:'text',text:JSON.stringify(toolError(error,request_id,stage))}]};
}
