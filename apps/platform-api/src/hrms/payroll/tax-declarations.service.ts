import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import { hasExplicitPermission, hasOwnRecordPermission } from "../../security/user-permissions.js";
import type { CoreUser } from "../core/core.service.js";
import { EmployeeDocumentStorage } from "../core/employee-document-storage.js";
import type { EmployeeDocumentUpload } from "../core/employee-document-validation.js";
import { createEmployeeNotification } from "../notifications/notification-events.js";
import {
  decryptTaxDeclaration,
  encryptTaxDeclaration,
  type EncryptedTaxDeclaration,
  type TaxDeclarationPayload,
} from "./tax-declaration-crypto.js";
import { currentFinancialYear, declarationAccess, loadPortalRules } from "./portal-rules.js";
import type {
  TaxDeclarationReviewInput,
  TaxDeclarationSaveInput,
} from "./tax-declarations.schema.js";

type TenantClient = {
  query: (sql: string, params?: unknown[]) => Promise<{
    rows: Record<string, unknown>[];
    rowCount?: number | null;
  }>;
};

type DeclarationRow = Record<string, unknown> & EncryptedTaxDeclaration & {
  id: string;
  employee_id: string;
  financial_year: string;
  regime: "old" | "new";
  status: string;
};

const reviewPermission = "hrms.payroll.setup";

@Injectable()
export class TaxDeclarationsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
    @Inject(EmployeeDocumentStorage) private readonly documentStorage: EmployeeDocumentStorage,
  ) {}

  async myDeclarations(user: CoreUser) {
    this.requireSelfService(user);
    const tenantId = this.tenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const employee = await this.linkedEmployee(client, tenantId, user);
      const sections = await this.sections(client, tenantId);
      const result = await client.query(
        `SELECT id,employee_id,financial_year,regime,encrypted_payload,encryption_nonce,
                encryption_tag,key_id,status,reviewer_note,submitted_at,reviewed_at,
                created_at,updated_at
         FROM core_employee_tax_declarations
         WHERE tenant_id=$1 AND employee_id=$2
         ORDER BY financial_year DESC,updated_at DESC`,
        [tenantId, employee.id],
      );
      const documents = await this.documentsByDeclaration(client,tenantId,result.rows.map((row)=>String(row.id)));
      const rules = await loadPortalRules(client, tenantId);
      const status = new Map(result.rows.map((row) => [String(row.financial_year), String(row.status)]));
      const years = [...new Set([currentFinancialYear(), ...status.keys()])].sort().reverse();
      return {
        sections,
        default_regime: rules.default_regime,
        ask_rent_proof: rules.ask_rent_proof,
        years: years.map((year) => declarationAccess(rules, year, status.get(year) ?? null)),
        declarations: result.rows.map((row) => ({
          ...this.declarationResponse(tenantId, row as DeclarationRow),
          documents:documents.get(String(row.id))??[],
        })),
      };
    });
  }

  async saveMyDeclaration(user: CoreUser, input: TaxDeclarationSaveInput, ip: string) {
    this.requireSelfService(user);
    const tenantId = this.tenant(user);
    const declaration = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const employee = await this.linkedEmployee(client, tenantId, user);
      const allowed = await this.sections(client, tenantId);
      const allowedCodes = new Set(allowed.map((item) => item.code));
      if (input.sections.some((section) => !allowedCodes.has(section.code))) {
        throw new BadRequestException("Use only active sections configured by payroll.");
      }
      const existing = await client.query(
        `SELECT id,status,regime FROM core_employee_tax_declarations
         WHERE tenant_id=$1 AND employee_id=$2 AND financial_year=$3
         FOR UPDATE`,
        [tenantId, employee.id, input.financial_year],
      );
      const current = existing.rows[0];
      if (current && !["draft", "needs_changes"].includes(String(current.status))) {
        throw new ConflictException("This declaration has already been submitted and cannot be edited.");
      }
      const rules = await loadPortalRules(client, tenantId);
      const access = declarationAccess(rules, input.financial_year, current ? String(current.status) : null);
      if (!access.can_declare) throw new ConflictException(`${access.reason} Contact payroll if you need a change.`);
      if (access.regime_locked && input.regime !== (current?.regime ?? rules.default_regime)) {
        throw new ConflictException("The last day to change your tax regime has passed. Contact payroll if you need a change.");
      }
      const id = current ? String(current.id) : randomUUID();
      const payload: TaxDeclarationPayload = {
        sections: input.sections,
        employee_note: input.employee_note ?? null,
      };
      const encrypted = encryptTaxDeclaration(tenantId, id, payload);
      const status = input.submit ? "submitted" : "draft";
      let saved;
      if (current) {
        const update = await client.query(
          `UPDATE core_employee_tax_declarations
           SET regime=$4,encrypted_payload=$5,encryption_nonce=$6,encryption_tag=$7,key_id=$8,
               employee_note=NULL,status=$9,reviewer_note=NULL,
               submitted_by=CASE WHEN $9='submitted' THEN $10::uuid ELSE NULL END,
               submitted_at=CASE WHEN $9='submitted' THEN now() ELSE NULL END,
               reviewed_by=NULL,reviewed_at=NULL,updated_at=now()
           WHERE tenant_id=$1 AND employee_id=$2 AND financial_year=$3
           RETURNING id,employee_id,financial_year,regime,encrypted_payload,encryption_nonce,
                     encryption_tag,key_id,status,reviewer_note,submitted_at,reviewed_at,
                     created_at,updated_at`,
          [tenantId,employee.id,input.financial_year,input.regime,
            encrypted.encrypted_payload,encrypted.encryption_nonce,encrypted.encryption_tag,
            encrypted.key_id,status,user.id],
        );
        saved = update.rows[0];
      } else {
        const insert = await client.query(
          `INSERT INTO core_employee_tax_declarations
             (tenant_id,id,employee_id,financial_year,regime,encrypted_payload,
              encryption_nonce,encryption_tag,key_id,status,submitted_by,submitted_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
             CASE WHEN $10='submitted' THEN $11::uuid ELSE NULL END,
             CASE WHEN $10='submitted' THEN now() ELSE NULL END)
           RETURNING id,employee_id,financial_year,regime,encrypted_payload,encryption_nonce,
                     encryption_tag,key_id,status,reviewer_note,submitted_at,reviewed_at,
                     created_at,updated_at`,
          [tenantId,id,employee.id,input.financial_year,input.regime,
            encrypted.encrypted_payload,encrypted.encryption_nonce,encrypted.encryption_tag,
            encrypted.key_id,status,user.id],
        );
        saved = insert.rows[0];
      }
      return { row: saved as DeclarationRow, employee };
    });
    await this.audit(user, tenantId, "hrms.payroll.tax_declaration.saved",
      "tax_declaration", declaration.row.id, {
        financial_year: input.financial_year,
        status: declaration.row.status,
        section_count: input.sections.length,
      }, ip);
    return this.declarationResponse(tenantId, declaration.row);
  }

  async uploadMyDocument(
    user: CoreUser,
    declarationId: string,
    upload: EmployeeDocumentUpload,
    ip: string,
  ) {
    this.requireSelfService(user);
    const tenantId = this.tenant(user);
    const employee = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const linked = await this.linkedEmployee(client, tenantId, user);
      const declaration = await client.query(
        `SELECT status,financial_year FROM core_employee_tax_declarations
         WHERE tenant_id=$1 AND id=$2 AND employee_id=$3 FOR UPDATE`,
        [tenantId,declarationId,linked.id],
      );
      if (!declaration.rows[0]) throw new NotFoundException("Tax declaration not found.");
      await this.requireProofWindow(client,tenantId,declaration.rows[0]);
      return linked;
    });

    let objectKey = `hrms/${tenantId}/employees/${employee.id}/tax-declarations/${declarationId}/${randomUUID()}`;
    objectKey = await this.documentStorage.upload(objectKey, upload.bytes, upload.mediaType) || objectKey;
    try {
      const document = await this.tenantDb.withTenantTransaction(async (client) => {
        await this.requireSchema(client);
        const declaration = await client.query(
          `SELECT status,financial_year FROM core_employee_tax_declarations
           WHERE tenant_id=$1 AND id=$2 AND employee_id=$3 FOR UPDATE`,
          [tenantId,declarationId,employee.id],
        );
        if (!declaration.rows[0]) throw new ConflictException("This declaration no longer accepts supporting documents.");
        await this.requireProofWindow(client,tenantId,declaration.rows[0]);
        // Proofs usually follow months after the review, so new ones go back to payroll.
        if (declaration.rows[0].status === "approved") {
          await client.query(
            `UPDATE core_employee_tax_declarations
             SET status='submitted',submitted_at=now(),reviewed_by=NULL,reviewed_at=NULL,updated_at=now()
             WHERE tenant_id=$1 AND id=$2 AND employee_id=$3`,
            [tenantId,declarationId,employee.id],
          );
        }
        const result = await client.query(
          `INSERT INTO core_employee_documents
             (tenant_id,employee_id,document_type_id,tax_declaration_id,object_key,
              file_name,media_type,byte_size,uploaded_by)
           VALUES($1,$2,NULL,$3,$4,$5,$6,$7,$8)
           RETURNING id,file_name,media_type,byte_size,created_at`,
          [tenantId,employee.id,declarationId,objectKey,upload.fileName,
            upload.mediaType,upload.bytes.length,user.id],
        );
        return result.rows[0];
      });
      await this.audit(user,tenantId,"hrms.payroll.tax_declaration.document_uploaded",
        "employee_document",String(document.id),{declaration_id:declarationId},ip);
      return document;
    } catch (error) {
      await this.documentStorage.remove(objectKey).catch(() => undefined);
      throw error;
    }
  }

  async removeMyDocument(user: CoreUser, declarationId: string, documentId: string, ip: string) {
    this.requireSelfService(user);
    const tenantId = this.tenant(user);
    const document = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const employee = await this.linkedEmployee(client,tenantId,user);
      const result = await client.query(
        `SELECT d.id,d.object_key,d.file_name
         FROM core_employee_documents d
         JOIN core_employee_tax_declarations x
           ON x.tenant_id=d.tenant_id AND x.id=d.tax_declaration_id
             AND x.employee_id=d.employee_id
         WHERE d.tenant_id=$1 AND d.id=$2 AND d.tax_declaration_id=$3
           AND d.employee_id=$4 AND x.status IN ('draft','needs_changes')
         FOR UPDATE OF d,x`,
        [tenantId,documentId,declarationId,employee.id],
      );
      if (!result.rows[0]) throw new NotFoundException("Supporting document not found.");
      const stored=result.rows[0] as {id:string;object_key:string;file_name:string};
      await this.documentStorage.remove(stored.object_key);
      const deleted=await client.query(
        `DELETE FROM core_employee_documents
         WHERE tenant_id=$1 AND id=$2 AND tax_declaration_id=$3
         RETURNING id`,
        [tenantId,documentId,declarationId],
      );
      if(!deleted.rowCount)throw new NotFoundException("Supporting document not found.");
      return stored;
    });
    await this.audit(user,tenantId,"hrms.payroll.tax_declaration.document_removed",
      "employee_document",document.id,{declaration_id:declarationId},ip);
    return {deleted:true};
  }

  async myDocumentContent(user: CoreUser, declarationId: string, documentId: string, ip: string) {
    this.requireSelfService(user);
    const tenantId = this.tenant(user);
    const document = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const employee = await this.linkedEmployee(client,tenantId,user);
      const result = await client.query(
        `SELECT d.id,d.object_key,d.file_name,d.media_type,d.byte_size
         FROM core_employee_documents d
         WHERE d.tenant_id=$1 AND d.employee_id=$2 AND d.id=$3
           AND d.tax_declaration_id=$4`,
        [tenantId,employee.id,documentId,declarationId],
      );
      if (!result.rows[0]) throw new NotFoundException("Supporting document not found.");
      return result.rows[0] as {id:string;object_key:string;file_name:string;media_type:string;byte_size:number};
    });
    const bytes = await this.documentStorage.download(document.object_key);
    if (bytes.length !== Number(document.byte_size)) {
      throw new ConflictException("The stored document failed its integrity check.");
    }
    await this.audit(user,tenantId,"hrms.payroll.tax_declaration.document_viewed",
      "employee_document",document.id,{declaration_id:declarationId},ip);
    return {...document,bytes};
  }

  async reviewQueue(user: CoreUser) {
    this.requireReviewer(user);
    const tenantId = this.tenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const result = await client.query(
        `SELECT x.id,x.employee_id,x.financial_year,x.regime,x.encrypted_payload,
                x.encryption_nonce,x.encryption_tag,x.key_id,x.status,x.reviewer_note,
                x.submitted_at,x.reviewed_at,x.created_at,x.updated_at,
                e.full_name,e.employee_code,e.work_email
         FROM core_employee_tax_declarations x
         JOIN core_employees e ON e.tenant_id=x.tenant_id AND e.id=x.employee_id
         WHERE x.tenant_id=$1 AND x.status='submitted'
         ORDER BY x.submitted_at DESC NULLS LAST,x.updated_at DESC
         LIMIT 200`,
        [tenantId],
      );
      const documents = await this.documentsByDeclaration(client,tenantId,result.rows.map((row)=>String(row.id)));
      return {items:result.rows.map((row) => ({
        ...this.declarationResponse(tenantId,row as DeclarationRow),
        documents:documents.get(String(row.id))??[],
        employee: {
          full_name:row.full_name,
          employee_code:row.employee_code,
          work_email:row.work_email,
        },
      }))};
    });
  }

  async review(user: CoreUser, id: string, input: TaxDeclarationReviewInput, ip: string) {
    this.requireReviewer(user);
    const tenantId = this.tenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const current = await client.query(
        `SELECT id,employee_id,status FROM core_employee_tax_declarations
         WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId,id],
      );
      if (!current.rows[0]) throw new NotFoundException("Tax declaration not found.");
      if (current.rows[0].status !== "submitted") {
        throw new ConflictException("Only submitted declarations can be reviewed.");
      }
      const updated = await client.query(
        `UPDATE core_employee_tax_declarations
         SET status=$3,reviewer_note=$4,reviewed_by=$5,reviewed_at=now(),updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,status,reviewed_at`,
        [tenantId,id,input.status,input.reviewer_note ?? null,user.id],
      );
      await createEmployeeNotification(client,{
        tenantId,employeeId:String(current.rows[0].employee_id),
        // A declaration can be reviewed again after new proofs, and each decision is told.
        eventKey:`tax-declaration-review:${id}:${input.status}:${new Date(String(updated.rows[0]!.reviewed_at)).getTime()}`,
        category:"tax_declaration",
        title:input.status==="approved"?"Your tax declaration was reviewed":"Your tax declaration needs an update",
        message:input.status==="approved"
          ?"Payroll has completed the review of your tax declaration."
          :"Payroll left feedback on your tax declaration.",
        href:"/my-tax-declarations",
      });
      return updated.rows[0];
    });
    await this.audit(user,tenantId,"hrms.payroll.tax_declaration.reviewed",
      "tax_declaration",id,{status:input.status,has_note:Boolean(input.reviewer_note)},ip);
    return result;
  }

  async reviewDocumentContent(user: CoreUser, declarationId: string, documentId: string, ip: string) {
    this.requireReviewer(user);
    const tenantId = this.tenant(user);
    const document = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const result = await client.query(
        `SELECT d.id,d.object_key,d.file_name,d.media_type,d.byte_size
         FROM core_employee_documents d
         JOIN core_employee_tax_declarations x
           ON x.tenant_id=d.tenant_id AND x.id=d.tax_declaration_id
             AND x.employee_id=d.employee_id
         WHERE d.tenant_id=$1 AND d.id=$2 AND d.tax_declaration_id=$3`,
        [tenantId,documentId,declarationId],
      );
      if (!result.rows[0]) throw new NotFoundException("Supporting document not found.");
      return result.rows[0] as {id:string;object_key:string;file_name:string;media_type:string;byte_size:number};
    });
    const bytes = await this.documentStorage.download(document.object_key);
    if (bytes.length !== Number(document.byte_size)) {
      throw new ConflictException("The stored document failed its integrity check.");
    }
    await this.audit(user,tenantId,"hrms.payroll.tax_declaration.document_viewed",
      "employee_document",document.id,{declaration_id:declarationId},ip);
    return {...document,bytes};
  }

  private async requireProofWindow(client: TenantClient, tenantId: string, declaration: Record<string, unknown>) {
    const access = declarationAccess(await loadPortalRules(client, tenantId), String(declaration.financial_year), String(declaration.status));
    if (!access.can_add_proof) throw new ConflictException(`${access.reason} Contact payroll if you need a change.`);
  }

  private async sections(client: TenantClient, tenantId: string) {
    const ready = await client.query(
      "SELECT to_regclass('public.core_payroll_configuration_masters') IS NOT NULL AS ready",
    );
    if (!ready.rows[0]?.ready) return [];
    const result = await client.query(
      `SELECT code,name,description,annual_limit
       FROM core_payroll_configuration_masters
       WHERE tenant_id=$1 AND master_type='tax_declaration' AND status='active'
         AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
         AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)
       ORDER BY name,code`,
      [tenantId],
    );
    return result.rows;
  }

  private async documentsByDeclaration(client: TenantClient, tenantId: string, declarationIds: string[]) {
    const documents = new Map<string,Record<string,unknown>[]>();
    if(!declarationIds.length)return documents;
    const result=await client.query(
      `SELECT id,tax_declaration_id,file_name,media_type,byte_size,created_at
       FROM core_employee_documents
       WHERE tenant_id=$1 AND tax_declaration_id=ANY($2::uuid[])
       ORDER BY created_at DESC,id DESC`,
      [tenantId,declarationIds],
    );
    for(const document of result.rows) {
      const declarationId=String(document.tax_declaration_id);
      const items=documents.get(declarationId)??[];
      items.push(document);
      documents.set(declarationId,items);
    }
    return documents;
  }

  private declarationResponse(tenantId: string, row: DeclarationRow) {
    const decrypted = decryptTaxDeclaration(tenantId,row.id,row);
    return {
      id:row.id,
      employee_id:row.employee_id,
      financial_year:row.financial_year,
      regime:row.regime,
      sections:decrypted.sections,
      employee_note:decrypted.employee_note ?? null,
      status:row.status,
      reviewer_note:row.reviewer_note ?? null,
      submitted_at:row.submitted_at ?? null,
      reviewed_at:row.reviewed_at ?? null,
      created_at:row.created_at,
      updated_at:row.updated_at,
    };
  }

  private async linkedEmployee(client: TenantClient, tenantId: string, user: CoreUser) {
    if (!user.email) throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const result = await client.query(
      `SELECT id,full_name,employee_code FROM core_employees
       WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
       ORDER BY id LIMIT 2`,
      [tenantId,user.email.trim()],
    );
    if (result.rows.length !== 1) {
      throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    }
    return result.rows[0] as {id:string;full_name:string;employee_code:string};
  }

  private async requireSchema(client: TenantClient) {
    const result = await client.query(
      "SELECT to_regclass('public.core_employee_tax_declarations') IS NOT NULL AS ready",
    );
    if (!result.rows[0]?.ready) {
      throw new ServiceUnavailableException({
        code:"SELF_SERVICE_SCHEMA_PENDING",
        message:"Tax declarations are waiting for the workspace schema update.",
      });
    }
  }

  private requireSelfService(user: CoreUser) {
    if (!hasOwnRecordPermission(user,["hrms.payroll.self_view"])) {
      throw new ForbiddenException("Employee tax self-service is not available for this account.");
    }
  }

  private requireReviewer(user: CoreUser) {
    if (!hasExplicitPermission(user,reviewPermission)) {
      throw new ForbiddenException("Payroll setup permission is required to review tax declarations.");
    }
  }

  private tenant(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
  }

  private async audit(
    user: CoreUser,
    tenantId: string,
    action: string,
    entity: string,
    entityId: string,
    afterValue: Record<string, unknown>,
    ip: string,
  ) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,entity,entityId,JSON.stringify(afterValue),ip],
    );
  }
}
