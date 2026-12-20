import type { IncomingMessage } from 'node:http';
import {
  ValidationError,
  type NdviAnalyzeInput,
} from './ndviAnalyze.js';

export interface NdviGeoTiffInput extends NdviAnalyzeInput {
  format: 'ndvi' | 's2' | 'diff';
}

export interface JsonRequest extends IncomingMessage {
  body?: unknown;
}

const MAX_BODY_BYTES = 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseOptionalNumber(
  raw: unknown,
  defaultValue: number | null,
  field: string
): number | null {
  if (raw === undefined || raw === null || raw === '') return defaultValue;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new ValidationError(`Invalid ${field} parameter.`);
}

function parseBbox(raw: unknown): NdviAnalyzeInput['bbox'] {
  if (
    !Array.isArray(raw) ||
    raw.length !== 4 ||
    !raw.every((value) => typeof value === 'number' && Number.isFinite(value))
  ) {
    throw new ValidationError('Invalid bbox parameter.');
  }
  return raw as NdviAnalyzeInput['bbox'];
}

function parsePolygon(raw: unknown): NdviAnalyzeInput['polygon'] {
  if (raw === undefined) return undefined;
  if (
    !Array.isArray(raw) ||
    !raw.every(
      (point) =>
        Array.isArray(point) &&
        point.length === 2 &&
        point.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
    )
  ) {
    throw new ValidationError('Invalid polygon parameter.');
  }
  return raw as NdviAnalyzeInput['polygon'];
}

export function parseNdviRequest(raw: unknown): NdviAnalyzeInput {
  if (!isRecord(raw)) {
    throw new ValidationError('Invalid JSON payload.');
  }

  if (raw.startDate !== undefined && typeof raw.startDate !== 'string') {
    throw new ValidationError('Invalid startDate parameter.');
  }
  if (raw.endDate !== undefined && typeof raw.endDate !== 'string') {
    throw new ValidationError('Invalid endDate parameter.');
  }

  return {
    polygon: parsePolygon(raw.polygon),
    bbox: parseBbox(raw.bbox),
    startDate: raw.startDate,
    endDate: raw.endDate,
    maxCloud: parseOptionalNumber(raw.maxCloud, 20, 'maxCloud') ?? 20,
    baselineYear: parseOptionalNumber(raw.baselineYear, null, 'baselineYear'),
  };
}

export function parseNdviGeoTiffRequest(raw: unknown): NdviGeoTiffInput {
  if (!isRecord(raw)) {
    throw new ValidationError('Invalid JSON payload.');
  }
  if (
    raw.format !== undefined &&
    raw.format !== 'ndvi' &&
    raw.format !== 's2' &&
    raw.format !== 'diff'
  ) {
    throw new ValidationError('Invalid format parameter: must be ndvi, s2, or diff.');
  }
  return {
    ...parseNdviRequest(raw),
    format: raw.format === 's2' || raw.format === 'diff' ? raw.format : 'ndvi',
  };
}

export async function readJsonBody(req: JsonRequest): Promise<Record<string, unknown>> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        throw new ValidationError('Invalid request payload: exceeds 1MB limit.');
      }
      let parsed: unknown;
      try {
        parsed = req.body.trim() ? JSON.parse(req.body) : {};
      } catch {
        throw new ValidationError('Invalid JSON payload.');
      }
      if (!isRecord(parsed)) throw new ValidationError('Invalid JSON payload.');
      return parsed;
    }
    if (isRecord(req.body)) return req.body;
    throw new ValidationError('Invalid JSON payload.');
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new ValidationError('Invalid request payload: exceeds 1MB limit.');
    }
    chunks.push(buffer);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError('Invalid JSON payload.');
  }
  if (!isRecord(parsed)) throw new ValidationError('Invalid JSON payload.');
  return parsed;
}
