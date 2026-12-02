import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { EQUIPMENT_KINDS } from '@ohrganize/shared';
import { getDb, inTransaction } from '../../db/db.js';
import { audit } from '../../core/audit.js';
import { badRequest, notFound, parse } from '../../core/errors.js';
import { assertExecutiveAccess, mayAccessExecutive } from '../../core/executiveGate.js';
import { assertMayLinkFiles, detachUnreferencedFile, removeDetachedBlob } from '../../core/files.js';
import { isoDateString } from '../../core/validation.js';

/**
 * Qualifikationen (Führerschein, Ersthelfer ...) und Arbeitsmittel
 * (Firmenhandy, Laptop, Dienstwagen ...) einer Person: Tabs der Personalakte
 * (Migrationen 122 und 123, shared/qualifications.ts). Bereich `personal`
 * über den Präfix /api/employees; beides sind Stammdaten, also gilt das Gate
 * der Leitungsebene wie bei Verträgen und Dokumenten (lesen und ändern nur
 * mit `leitung`). Die Personalliste liest die gültigen Qualifikationen selbst
 * (employeeRoutes.ts), das Dashboard die Fristen (core/dashboardRoutes.ts),
 * das Portal lesend (GET /api/me/profile).
 */

/**
 * Qualifikation `q`, die am Tag des Abrufs gilt (ohne Ablauf oder bis heute
 * einschliesslich). Spalte und Filter der Personalliste (employeeRoutes.ts)
 * und die Anzahl je Name lesen dieselbe Bedingung.
 */
export const VALID_QUALIFICATION_SQL = "(q.valid_until IS NULL OR q.valid_until >= date('now', 'localtime'))";

const text = (max: number) => z.string().trim().max(max).nullish();
const date = isoDateString.nullish();

const qualificationSchema = z.object({
  // Kein Komma: Der Filter der Personalliste uebergibt Namen kommagetrennt.
  name: z
    .string()
    .trim()
    .min(1, 'Die Art der Qualifikation fehlt')
    .max(100)
    .refine((v) => !v.includes(','), 'Die Art darf kein Komma enthalten (Klassen gehören ins Feld daneben)'),
  detail: text(200),
  acquired_on: date,
  valid_until: date,
  file_id: z.number().int().positive().nullish(),
  note: text(2000),
});
const qualificationPatchSchema = qualificationSchema.partial();

const equipmentSchema = z.object({
  kind: z.enum(EQUIPMENT_KINDS),
  label: z.string().trim().min(1, 'Die Bezeichnung fehlt').max(200),
  identifier: text(200),
  issued_on: date,
  returned_on: date,
  note: text(2000),
});
const equipmentPatchSchema = equipmentSchema.partial();

const QUALIFICATION_COLUMNS = ['name', 'detail', 'acquired_on', 'valid_until', 'file_id', 'note'] as const;
const EQUIPMENT_COLUMNS = ['kind', 'label', 'identifier', 'issued_on', 'returned_on', 'note'] as const;

/** Leere Texte als NULL speichern (das Formular schickt "" für ein leeres Feld). */
function stored(value: unknown): unknown {
  return typeof value === 'string' && value === '' ? null : (value ?? null);
}

function personOr404(req: FastifyRequest, employeeId: number, needed: 'lesen' | 'bearbeiten'): void {
  if (!Number.isInteger(employeeId) || employeeId <= 0) throw notFound('Mitarbeiter:in nicht gefunden');
  if (!getDb().prepare('SELECT 1 FROM employees WHERE id = ?').get(employeeId)) {
    throw notFound('Mitarbeiter:in nicht gefunden');
  }
  assertExecutiveAccess(req, employeeId, needed);
}

function assertOrder(from: unknown, to: unknown, message: string): void {
  if (typeof from === 'string' && typeof to === 'string' && to < from) throw badRequest(message);
}

const QUALIFICATION_SELECT = `
  SELECT q.*, f.original_name AS file_name
  FROM employee_qualifications q
  LEFT JOIN files f ON f.id = q.file_id`;

function qualificationRow(id: number): Record<string, unknown> {
  return getDb().prepare(`${QUALIFICATION_SELECT} WHERE q.id = ?`).get(id) as Record<string, unknown>;
}

function equipmentRow(id: number): Record<string, unknown> {
  return getDb().prepare('SELECT * FROM employee_equipment WHERE id = ?').get(id) as Record<string, unknown>;
}

export async function recordRoutes(app: FastifyInstance): Promise<void> {
  // ------------------------------------------------------ Qualifikationen ---

  // Schon vergebene Arten, damit dieselbe Qualifikation überall gleich heißt
  // (Vorschläge im Formular, Filter der Personalliste). Nur Namen und Anzahl,
  // ohne Personenbezug. `count` zählt die Personen, für die die Art heute gilt,
  // wie der Filter der Liste (0 = nur abgelaufene, dann bietet der Filter sie
  // nicht an). Ohne `leitung: lesen` zählen Leitungspersonen nicht mit, auch
  // nicht ihre Namen: Der Filter trifft sie dann nie, und der Unterschied
  // zwischen Anzahl und Treffern verriete ihre Qualifikationen.
  app.get('/api/employees/qualification-names', async (req) => {
    const executiveSql = mayAccessExecutive(req, 'lesen')
      ? ''
      : 'WHERE q.employee_id IN (SELECT id FROM employees WHERE executive = 0)';
    const rows = getDb()
      .prepare(
        `SELECT q.name, COUNT(DISTINCT CASE WHEN ${VALID_QUALIFICATION_SQL} THEN q.employee_id END) AS count
         FROM employee_qualifications q ${executiveSql}
         GROUP BY q.name ORDER BY q.name COLLATE NOCASE`,
      )
      .all() as { name: string; count: number }[];
    return { names: rows };
  });

  app.get('/api/employees/:id/qualifications', async (req) => {
    const employeeId = Number((req.params as { id: string }).id);
    personOr404(req, employeeId, 'lesen');
    return {
      qualifications: getDb()
        .prepare(`${QUALIFICATION_SELECT} WHERE q.employee_id = ? ORDER BY q.name COLLATE NOCASE, q.valid_until`)
        .all(employeeId),
    };
  });

  app.post('/api/employees/:id/qualifications', async (req, reply) => {
    const employeeId = Number((req.params as { id: string }).id);
    personOr404(req, employeeId, 'bearbeiten');
    const body = parse(qualificationSchema, req.body);
    assertOrder(body.acquired_on, body.valid_until, 'Gültig bis liegt vor dem Erwerb');
    assertMayLinkFiles(req, [body.file_id]);
    const id = inTransaction(() => {
      const values = QUALIFICATION_COLUMNS.map((c) => stored(body[c]));
      const result = getDb()
        .prepare(
          `INSERT INTO employee_qualifications (employee_id, ${QUALIFICATION_COLUMNS.join(', ')})
           VALUES (?, ${QUALIFICATION_COLUMNS.map(() => '?').join(', ')})`,
        )
        .run([employeeId, ...values]);
      const newId = Number(result.lastInsertRowid);
      audit(req, 'create', 'employee_qualification', newId, { employee_id: employeeId, ...body });
      return newId;
    });
    reply.status(201);
    return { qualification: qualificationRow(id) };
  });

  app.patch('/api/employees/:id/qualifications/:qid', async (req) => {
    const { id, qid } = req.params as { id: string; qid: string };
    const employeeId = Number(id);
    personOr404(req, employeeId, 'bearbeiten');
    const existing = getDb()
      .prepare('SELECT * FROM employee_qualifications WHERE id = ? AND employee_id = ?')
      .get([Number(qid), employeeId]) as Record<string, unknown> | undefined;
    if (!existing) throw notFound('Qualifikation nicht gefunden');
    const patch = parse(qualificationPatchSchema, req.body);
    const merged = { ...existing, ...patch };
    assertOrder(merged.acquired_on, merged.valid_until, 'Gültig bis liegt vor dem Erwerb');
    assertMayLinkFiles(req, [patch.file_id]);
    const columns = QUALIFICATION_COLUMNS.filter((c) => patch[c] !== undefined);
    const oldFile = existing.file_id as number | null;
    const replacedFile =
      patch.file_id !== undefined && oldFile !== null && oldFile !== (patch.file_id ?? null) ? oldFile : null;
    // Änderung, Lösen der alten Datei und Audit in EINER Transaktion; den
    // Blob auf der Platte erst nach dem Commit (kein Rollback nimmt ihn zurück).
    const detached = inTransaction(() => {
      if (columns.length === 0) return null;
      getDb()
        .prepare(
          `UPDATE employee_qualifications SET ${columns.map((c) => `${c} = ?`).join(', ')},
           updated_at = datetime('now') WHERE id = ?`,
        )
        .run([...columns.map((c) => stored(patch[c])), Number(qid)]);
      const removed = replacedFile ? detachUnreferencedFile(replacedFile) : null;
      audit(req, 'update', 'employee_qualification', Number(qid), {
        employee_id: employeeId,
        changed: Object.fromEntries(columns.map((c) => [c, { from: existing[c] ?? null, to: stored(patch[c]) }])),
        ...(removed ? { removed_file: { id: removed.id, sha256: removed.sha256 } } : {}),
      });
      return removed;
    });
    removeDetachedBlob(detached);
    return { qualification: qualificationRow(Number(qid)) };
  });

  app.delete('/api/employees/:id/qualifications/:qid', async (req, reply) => {
    const { id, qid } = req.params as { id: string; qid: string };
    const employeeId = Number(id);
    personOr404(req, employeeId, 'bearbeiten');
    const existing = getDb()
      .prepare('SELECT * FROM employee_qualifications WHERE id = ? AND employee_id = ?')
      .get([Number(qid), employeeId]) as Record<string, unknown> | undefined;
    if (!existing) throw notFound('Qualifikation nicht gefunden');
    const detached = inTransaction(() => {
      getDb().prepare('DELETE FROM employee_qualifications WHERE id = ?').run(Number(qid));
      // Erst nach dem DELETE: Vorher hielte die Referenzprüfung die Datei
      // noch für gebraucht.
      const removed = existing.file_id ? detachUnreferencedFile(existing.file_id as number) : null;
      audit(req, 'delete', 'employee_qualification', Number(qid), {
        employee_id: employeeId,
        name: existing.name,
        file_id: existing.file_id ?? null,
        file_deleted: removed !== null,
      });
      return removed;
    });
    removeDetachedBlob(detached);
    reply.status(204);
  });

  // ---------------------------------------------------------- Arbeitsmittel ---

  app.get('/api/employees/:id/equipment', async (req) => {
    const employeeId = Number((req.params as { id: string }).id);
    personOr404(req, employeeId, 'lesen');
    return {
      // Noch bei der Person zuerst, darin die zuletzt ausgegebenen oben.
      equipment: getDb()
        .prepare(
          `SELECT * FROM employee_equipment WHERE employee_id = ?
           ORDER BY (returned_on IS NOT NULL AND returned_on <= date('now', 'localtime')),
                    issued_on IS NULL, issued_on DESC, id DESC`,
        )
        .all(employeeId),
    };
  });

  app.post('/api/employees/:id/equipment', async (req, reply) => {
    const employeeId = Number((req.params as { id: string }).id);
    personOr404(req, employeeId, 'bearbeiten');
    const body = parse(equipmentSchema, req.body);
    assertOrder(body.issued_on, body.returned_on, 'Die Rückgabe liegt vor der Ausgabe');
    const id = inTransaction(() => {
      const result = getDb()
        .prepare(
          `INSERT INTO employee_equipment (employee_id, ${EQUIPMENT_COLUMNS.join(', ')})
           VALUES (?, ${EQUIPMENT_COLUMNS.map(() => '?').join(', ')})`,
        )
        .run([employeeId, ...EQUIPMENT_COLUMNS.map((c) => stored(body[c]))]);
      const newId = Number(result.lastInsertRowid);
      audit(req, 'create', 'employee_equipment', newId, { employee_id: employeeId, ...body });
      return newId;
    });
    reply.status(201);
    return { equipment: equipmentRow(id) };
  });

  app.patch('/api/employees/:id/equipment/:eid', async (req) => {
    const { id, eid } = req.params as { id: string; eid: string };
    const employeeId = Number(id);
    personOr404(req, employeeId, 'bearbeiten');
    const existing = getDb()
      .prepare('SELECT * FROM employee_equipment WHERE id = ? AND employee_id = ?')
      .get([Number(eid), employeeId]) as Record<string, unknown> | undefined;
    if (!existing) throw notFound('Arbeitsmittel nicht gefunden');
    const patch = parse(equipmentPatchSchema, req.body);
    const merged = { ...existing, ...patch };
    assertOrder(merged.issued_on, merged.returned_on, 'Die Rückgabe liegt vor der Ausgabe');
    const columns = EQUIPMENT_COLUMNS.filter((c) => patch[c] !== undefined);
    inTransaction(() => {
      if (columns.length === 0) return;
      getDb()
        .prepare(
          `UPDATE employee_equipment SET ${columns.map((c) => `${c} = ?`).join(', ')},
           updated_at = datetime('now') WHERE id = ?`,
        )
        .run([...columns.map((c) => stored(patch[c])), Number(eid)]);
      audit(req, 'update', 'employee_equipment', Number(eid), {
        employee_id: employeeId,
        changed: Object.fromEntries(columns.map((c) => [c, { from: existing[c] ?? null, to: stored(patch[c]) }])),
      });
    });
    return { equipment: equipmentRow(Number(eid)) };
  });

  app.delete('/api/employees/:id/equipment/:eid', async (req, reply) => {
    const { id, eid } = req.params as { id: string; eid: string };
    const employeeId = Number(id);
    personOr404(req, employeeId, 'bearbeiten');
    const existing = getDb()
      .prepare('SELECT * FROM employee_equipment WHERE id = ? AND employee_id = ?')
      .get([Number(eid), employeeId]) as Record<string, unknown> | undefined;
    if (!existing) throw notFound('Arbeitsmittel nicht gefunden');
    inTransaction(() => {
      getDb().prepare('DELETE FROM employee_equipment WHERE id = ?').run(Number(eid));
      audit(req, 'delete', 'employee_equipment', Number(eid), {
        employee_id: employeeId,
        kind: existing.kind,
        label: existing.label,
        identifier: existing.identifier ?? null,
      });
    });
    reply.status(204);
  });
}
