import { NextResponse } from 'next/server';
import { getWAClient, getWAStatus } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

type WhatsAppId = {
  _serialized: string;
  user: string;
};

type WhatsAppMessage = {
  body?: string;
  caption?: string;
  _data?: { caption?: string };
};

type WhatsAppChat = {
  id: WhatsAppId;
  name?: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessage?: WhatsAppMessage;
  isCommunity?: boolean;
  isCommunityAnnounce?: boolean;
  _data?: { isCommunity?: boolean; isCommunityAnnounce?: boolean };
  groupMetadata?: { isParentGroup?: boolean };
};

type WhatsAppContact = {
  id: WhatsAppId;
  isWAContact?: boolean;
  isGroup?: boolean;
  isMyContact?: boolean;
  name?: string;
  pushname?: string;
  number?: string;
};

type DirectoryEntry = {
  id: string;
  phone: string;
  name: string;
  isGroup: boolean;
  isCommunity?: boolean;
  unreadCount: number;
  lastMessage: string;
  aliasPhones?: string[];
};

const normalizeDigits = (value: string | undefined) => (value || '').replace(/\D/g, '');

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

const isTransientPuppeteerError = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('detached Frame') || message.includes('Execution context was destroyed');
};

const withOneRetry = async <T,>(operation: () => Promise<T>): Promise<T> => {
  try {
    return await operation();
  } catch (error) {
    if (!isTransientPuppeteerError(error)) {
      throw error;
    }

    console.warn('Transient Puppeteer frame error detected, retrying once...');
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return operation();
  }
};

const getContactPhone = (contact: WhatsAppContact) => {
  if (contact.id._serialized.endsWith('@c.us')) {
    return contact.id.user;
  }

  return contact.number || contact.id.user;
};

const getPhoneKeys = (entry: DirectoryEntry) => {
  const phones = unique([entry.phone, ...(entry.aliasPhones || [])]);
  return phones
    .map(normalizeDigits)
    .filter((phone) => phone.length >= 6)
    .map((phone) => `phone:${phone}`);
};

const prefersIncomingId = (existing: DirectoryEntry, incoming: DirectoryEntry) => {
  return incoming.id.endsWith('@c.us') && !existing.id.endsWith('@c.us');
};

export async function GET() {
  const status = getWAStatus();
  if (status !== 'READY') {
    return NextResponse.json({ error: 'WhatsApp client is not ready' }, { status: 400 });
  }

  try {
    const client = getWAClient();

    let contacts: WhatsAppContact[];
    if (Array.isArray(global.waRawContactsCache)) {
      contacts = global.waRawContactsCache as WhatsAppContact[];
    } else {
      contacts = await withOneRetry(async () => await client.getContacts() as WhatsAppContact[]);
      global.waRawContactsCache = contacts;
    }

    const chats = await withOneRetry(async () => await client.getChats() as WhatsAppChat[]);
    const mappedChats = new Map<string, DirectoryEntry>();
    const contactIndex = new Map<string, string>();

    const indexEntry = (entry: DirectoryEntry) => {
      getPhoneKeys(entry).forEach((key) => contactIndex.set(key, entry.id));
    };

    const addOrMergeEntry = (incoming: DirectoryEntry) => {
      if (incoming.isGroup) {
        mappedChats.set(incoming.id, incoming);
        return;
      }

      const existingId = getPhoneKeys(incoming)
        .map((key) => contactIndex.get(key))
        .find((id): id is string => Boolean(id));

      if (!existingId) {
        mappedChats.set(incoming.id, incoming);
        indexEntry(incoming);
        return;
      }

      const existing = mappedChats.get(existingId);
      if (!existing) {
        mappedChats.set(incoming.id, incoming);
        indexEntry(incoming);
        return;
      }

      const mergedId = prefersIncomingId(existing, incoming) ? incoming.id : existing.id;
      const merged: DirectoryEntry = {
        ...existing,
        id: mergedId,
        phone: incoming.id.endsWith('@c.us') ? incoming.phone : existing.phone,
        name: existing.name || incoming.name,
        unreadCount: Math.max(existing.unreadCount || 0, incoming.unreadCount || 0),
        lastMessage: existing.lastMessage || incoming.lastMessage,
        aliasPhones: unique([existing.phone, incoming.phone, ...(existing.aliasPhones || []), ...(incoming.aliasPhones || [])]),
      };

      mappedChats.delete(existingId);
      mappedChats.set(mergedId, merged);
      indexEntry(merged);
    };

    chats.forEach((chat) => {
      const lastMsgBody = chat.lastMessage?.body || chat.lastMessage?.caption || chat.lastMessage?._data?.caption || '';

      addOrMergeEntry({
        id: chat.id._serialized,
        phone: chat.id.user,
        name: chat.name || chat.id.user,
        isGroup: chat.isGroup,
        isCommunity: !!chat.isCommunity || !!chat.isCommunityAnnounce || !!chat._data?.isCommunity || !!chat._data?.isCommunityAnnounce || !!chat.groupMetadata?.isParentGroup,
        unreadCount: chat.unreadCount,
        lastMessage: lastMsgBody,
        aliasPhones: [chat.id.user],
      });
    });

    contacts.forEach((contact) => {
      if (contact.isWAContact && !contact.isGroup) {
        if (contact.isMyContact || contact.name) {
          addOrMergeEntry({
            id: contact.id._serialized,
            phone: getContactPhone(contact),
            name: contact.name || contact.pushname || getContactPhone(contact),
            isGroup: false,
            unreadCount: 0,
            lastMessage: '',
            aliasPhones: [contact.id.user, contact.number || ''],
          });
        }
      }
    });

    const result = Array.from(mappedChats.values()).map((entry) => ({
      id: entry.id,
      phone: entry.phone,
      name: entry.name,
      isGroup: entry.isGroup,
      isCommunity: entry.isCommunity,
      unreadCount: entry.unreadCount,
      lastMessage: entry.lastMessage,
    }));
    result.sort((a, b) => {
      if (a.isGroup === b.isGroup) return a.name.localeCompare(b.name);
      return a.isGroup ? -1 : 1;
    });

    return NextResponse.json({ chats: result });
  } catch (error) {
    console.error('Error fetching chats', error);
    return NextResponse.json({ error: 'Failed to fetch chats' }, { status: 500 });
  }
}

