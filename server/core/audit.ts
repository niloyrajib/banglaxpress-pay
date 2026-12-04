import { db } from '../../src/db/index.ts';
import { auditLogs } from '../../src/db/schema.ts';
import { generateId, redactSensitiveFields } from './crypto.ts';

export interface AuditEntryInput {
  actorUserId?: number | null;
  actorRole: 'merchant' | 'admin' | 'api_key' | 'system';
  merchantId?: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  environment?: 'test' | 'live';
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(entry: AuditEntryInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      id: generateId('aud'),
      actorUserId: entry.actorUserId ?? null,
      actorRole: entry.actorRole,
      merchantId: entry.merchantId ?? null,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      environment: entry.environment ?? 'test',
      ipAddress: entry.ipAddress ?? null,
      metadata: redactSensitiveFields(entry.metadata ?? {}),
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}
