import { NextResponse } from 'next/server';
import { logoutClient } from '@/lib/whatsapp';

const isSameOriginRequest = (request: Request) => {
  const origin = request.headers.get('origin');
  if (!origin) return true;

  return new URL(origin).host === new URL(request.url).host;
};

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Cross-origin requests are not allowed' }, { status: 403 });
  }

  await logoutClient();
  return NextResponse.json({ success: true });
}
