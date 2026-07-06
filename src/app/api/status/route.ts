import { NextResponse } from 'next/server';
import { initClient, getWAStatus, getWAQR, getWALogs, getWAQueueLength } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

export async function GET() {
  initClient();
  const status = getWAStatus();
  const qr = getWAQR();
  const logs = getWALogs();
  const queueLength = getWAQueueLength();

  return NextResponse.json(
    {
      status,
      qr,
      logs,
      queueLength
    },
    {
      headers: {
        'Cache-Control': 'no-store, max-age=0'
      }
    }
  );
}
