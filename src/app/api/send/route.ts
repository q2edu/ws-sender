import { NextResponse } from 'next/server';
import { queueMessages, getWAStatus } from '@/lib/whatsapp';

const MAX_TARGETS = 200;
const MAX_MESSAGE_LENGTH = 5000;
const MAX_FILES = 10;
const MAX_FILE_SIZE_BYTES = 16 * 1024 * 1024;
const CHAT_ID_PATTERN = /^[\w.-]{3,64}@(c\.us|g\.us|lid)$/;

class ValidationError extends Error {}

type DelayConfig = {
  mode: 'random' | 'fixed';
  min: number;
  max: number;
  fixed: number;
};

const isSameOriginRequest = (request: Request) => {
  const origin = request.headers.get('origin');
  if (!origin) return true;

  return new URL(origin).host === new URL(request.url).host;
};

const parseJsonField = (value: FormDataEntryValue | null): unknown => {
  if (typeof value !== 'string') return undefined;
  return JSON.parse(value);
};

const parseTargets = (value: FormDataEntryValue | null): string[] => {
  const parsed = parseJsonField(value);
  if (!Array.isArray(parsed)) {
    throw new ValidationError('Targets must be an array');
  }

  const uniqueTargets = [...new Set(parsed)];
  if (uniqueTargets.length === 0 || uniqueTargets.length > MAX_TARGETS) {
    throw new ValidationError(`Targets must contain 1-${MAX_TARGETS} recipients`);
  }

  const invalidTarget = uniqueTargets.find((target) => typeof target !== 'string' || !CHAT_ID_PATTERN.test(target));
  if (invalidTarget) {
    throw new ValidationError(`Invalid WhatsApp chat ID: ${String(invalidTarget)}`);
  }

  return uniqueTargets as string[];
};

const parseDelayConfig = (value: FormDataEntryValue | null): DelayConfig => {
  const fallback: DelayConfig = { mode: 'random', min: 5, max: 10, fixed: 5 };
  if (!value) return fallback;

  const parsed = parseJsonField(value);
  if (!parsed || typeof parsed !== 'object') return fallback;

  const candidate = parsed as Partial<DelayConfig>;
  const mode = candidate.mode === 'fixed' ? 'fixed' : 'random';
  const min = Number(candidate.min);
  const max = Number(candidate.max);
  const fixed = Number(candidate.fixed);

  return {
    mode,
    min: Number.isFinite(min) ? Math.max(1, Math.min(3600, Math.floor(min))) : fallback.min,
    max: Number.isFinite(max) ? Math.max(1, Math.min(3600, Math.floor(max))) : fallback.max,
    fixed: Number.isFinite(fixed) ? Math.max(1, Math.min(3600, Math.floor(fixed))) : fallback.fixed,
  };
};

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Cross-origin requests are not allowed' }, { status: 403 });
  }

  if (getWAStatus() !== 'READY') {
    return NextResponse.json({ error: 'WhatsApp client is not ready' }, { status: 400 });
  }

  try {
    const formData = await request.formData();
    const message = String(formData.get('message') || '').trim();
    const files = formData.getAll('files').filter((entry): entry is File => entry instanceof File && entry.size > 0);

    if (!message && files.length === 0) {
      return NextResponse.json({ error: 'Targets and either message or files are required' }, { status: 400 });
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      return NextResponse.json({ error: `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer` }, { status: 400 });
    }

    if (files.length > MAX_FILES) {
      return NextResponse.json({ error: `You can upload at most ${MAX_FILES} files` }, { status: 400 });
    }

    const targets = parseTargets(formData.get('targets'));
    const delayConfig = parseDelayConfig(formData.get('delayConfig'));
    const mediaFiles: { data: string; mimetype: string; filename: string }[] = [];

    for (const file of files) {
      if (file.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json({ error: `${file.name || 'File'} is larger than 16 MB` }, { status: 400 });
      }

      const buffer = await file.arrayBuffer();
      const base64Data = Buffer.from(buffer).toString('base64');
      mediaFiles.push({
        data: base64Data,
        mimetype: file.type || 'application/octet-stream',
        filename: file.name || 'document'
      });
    }

    queueMessages(targets, message, mediaFiles, delayConfig);

    return NextResponse.json({ success: true, queued: targets.length });
  } catch (error) {
    console.error('Send error:', error);
    if (error instanceof ValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ error: 'Failed to queue messages' }, { status: 500 });
  }
}
