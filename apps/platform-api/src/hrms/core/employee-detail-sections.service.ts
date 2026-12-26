import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "./core.service.js";
import type { EmployeeDetailSection, EmployeeDetailSectionData } from "./employee-detail-sections.schema.js";
import { decryptEmployeeSection, encryptEmployeeSection } from "./employee-detail-sections.crypto.js";
import { hasExplicitPermission } from "../../security/user-permissions.js";

const storageKey=(section:EmployeeDetailSection):Exclude<EmployeeDetailSection,"additional_details">=>section==="additional_details"?"pf_tax_location":section;
const hrRoles=new Set(["owner","admin","hr_admin"]);
const sensitiveSections=new Set<EmployeeDetailSection>(["bank_details","pf_tax_location"]);
const secretFields=["passport_number","licence_number","voter_number","visa_number","frro_number","coc_number"];
const hint=(value:unknown)=>typeof value==="string"&&value?`•••• ${value.slice(-4)}`:value;
/** Government numbers are never sent back in full. */
export function maskAdditionalDetails(input:Record<string,unknown>) {
  const data={...input};
  for(const key of secretFields)if(key in data)data[key]=hint(data[key]);
  if(Array.isArray(data.family))data.family=data.family.map((row:Record<string,unknown>)=>({...row,aadhaar:hint(row.aadhaar)}));
  return data;
}
const blankData:Partial<Record<EmployeeDetailSection,Record<string,unknown>>> = {
  family_details:{members:[]},
  nominee_details:{nominees:[]},
  previous_details:{employments:[]},
  qualification_details:{qualifications:[]},
  bank_details:{account_holder:null,bank_name:null,branch:null,ifsc:null},
  pf_tax_location:{},
};

@Injectable()
export class EmployeeDetailSectionsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb:TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb:PlatformDatabase,
  ) {}

  async get(user:CoreUser,employeeId:string,section:EmployeeDetailSection) {
    const tenantId=this.authorize(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const employee=await client.query("SELECT tax_location_id FROM core_employees WHERE tenant_id=$1 AND id=$2",[tenantId,employeeId]);
      if(!employee.rowCount)throw new NotFoundException("Employee not found.");
      const result=await client.query(
        `SELECT s.data,s.encrypted_data,s.encryption_nonce,s.encryption_tag,s.encryption_key_id
         FROM core_employee_detail_sections s
         JOIN core_employees e ON e.tenant_id=s.tenant_id AND e.id=s.employee_id
         WHERE s.tenant_id=$1 AND s.employee_id=$2 AND s.section_key=$3`,
        [tenantId,employeeId,storageKey(section)],
      );
      const row=result.rows[0];
      if(section==="additional_details"){
        const stored=row?decryptEmployeeSection(tenantId,employeeId,"pf_tax_location",row).additional as Record<string,unknown>|undefined:undefined;
        return {section_key:section,saved:Boolean(stored),data:maskAdditionalDetails(stored??{})};
      }
      if(!row){
        const data={...(blankData[section]??{})};
        if(section==="pf_tax_location")data.tax_location_id=employee.rows[0].tax_location_id??null;
        return {section_key:section,saved:false,data};
      }
      const data=sensitiveSections.has(section)
        ? decryptEmployeeSection(tenantId,employeeId,section,row)
        : row.data as Record<string,unknown>;
      if(section==="bank_details"){
        const account=typeof data.account_number==="string"?data.account_number:"";
        return {section_key:section,saved:true,data:{
          account_holder:data.account_holder??null,bank_name:data.bank_name??null,
          branch:data.branch??null,ifsc:data.ifsc??null,
          account_number_saved:Boolean(account),
          account_number_hint:account?`•••• ${account.slice(-4)}`:"",
        }};
      }
      if(section==="pf_tax_location"){
        return {section_key:section,saved:true,data:{
          tax_location_id:employee.rows[0].tax_location_id??data.tax_location_id??null,
          uan_saved:Boolean(data.uan),pf_number_saved:Boolean(data.pf_number),esi_number_saved:Boolean(data.esi_number),
        }};
      }
      return {section_key:section,saved:true,data};
    });
  }

  async update(user:CoreUser,employeeId:string,section:EmployeeDetailSection,input:EmployeeDetailSectionData,ip:string) {
    const tenantId=this.authorize(user);
    const saved=await this.tenantDb.withTenantTransaction(async(client)=>{
      const employee=await client.query("SELECT company_id FROM core_employees WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[tenantId,employeeId]);
      if(!employee.rowCount)throw new NotFoundException("Employee not found.");
      const submitted=input as unknown as Record<string,unknown>;
      if(section==="pf_tax_location"&&submitted.tax_location_id){
        const location=await client.query(
          `SELECT 1 FROM core_locations WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL
             AND (($3::uuid IS NULL AND company_id IS NULL) OR company_id=$3)`,
          [tenantId,submitted.tax_location_id,employee.rows[0].company_id],
        );
        if(!location.rowCount)throw new NotFoundException("Choose an active tax location assigned to this employee’s company.");
      }
      const existing=await client.query(
        `SELECT data,encrypted_data,encryption_nonce,encryption_tag,encryption_key_id
         FROM core_employee_detail_sections WHERE tenant_id=$1 AND employee_id=$2 AND section_key=$3 FOR UPDATE`,
        [tenantId,employeeId,storageKey(section)],
      );
      const currentRow=existing.rows[0];
      let data=input as unknown as Record<string,unknown>;
      if(section==="additional_details"){
        // Lives beside the PF numbers in the same encrypted record and leaves them untouched.
        const previous=currentRow?decryptEmployeeSection(tenantId,employeeId,"pf_tax_location",currentRow):{};
        data={...previous,additional:{...(previous.additional as Record<string,unknown>|undefined),...data}};
      } else if(sensitiveSections.has(section)){
        const previous=currentRow
          ?decryptEmployeeSection(tenantId,employeeId,section,currentRow)
          :{};
        data={...previous,...data};
        if(section==="bank_details"){
          const bank=data as Record<string,unknown>;
          const raw=input as unknown as Record<string,unknown>;
          const clear=raw.clear_account_number===true;
          if(clear)bank.account_number=null;
          else if(typeof raw.account_number!=="string"||!raw.account_number.trim())bank.account_number=previous.account_number??null;
          delete bank.clear_account_number;
        } else {
          const raw=input as unknown as Record<string,unknown>;
          for(const [key,clearKey] of [["uan","clear_uan"],["pf_number","clear_pf_number"],["esi_number","clear_esi_number"]]){
            if(raw[clearKey]===true)data[key]=null;
            else if(typeof raw[key]!=="string"||!(raw[key] as string).trim())data[key]=previous[key]??null;
          }
          for(const key of ["clear_uan","clear_pf_number","clear_esi_number"])delete data[key];
        }
      }
      if(section==="pf_tax_location"){
        await client.query(
          "UPDATE core_employees SET tax_location_id=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2",
          [tenantId,employeeId,submitted.tax_location_id??null],
        );
      }
      const key=storageKey(section);
      const secret=sensitiveSections.has(key);
      const encrypted=secret?encryptEmployeeSection(tenantId,employeeId,key,data):null;
      const plain=secret?{}:data;
      await client.query(
        `INSERT INTO core_employee_detail_sections
           (tenant_id,employee_id,section_key,data,encrypted_data,encryption_nonce,encryption_tag,encryption_key_id,created_by,updated_by)
         VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$9)
         ON CONFLICT(tenant_id,employee_id,section_key) DO UPDATE SET
           data=EXCLUDED.data,encrypted_data=EXCLUDED.encrypted_data,
           encryption_nonce=EXCLUDED.encryption_nonce,encryption_tag=EXCLUDED.encryption_tag,
           encryption_key_id=EXCLUDED.encryption_key_id,updated_by=EXCLUDED.updated_by,updated_at=now()`,
        [tenantId,employeeId,key,JSON.stringify(plain),encrypted?.ciphertext??null,
          encrypted?.nonce??null,encrypted?.tag??null,encrypted?.key_id??null,user.id],
      );
      return {section_key:section,saved:true};
    });
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,'employee_detail_section',$4,$5::jsonb,NULLIF($6,'')::inet)`,
      [user.id,tenantId,"hrms.employee.details.updated",employeeId,
        JSON.stringify({section_key:section,fields:Object.keys(input as unknown as Record<string,unknown>).filter(key=>!key.startsWith("clear_"))}),ip],
    );
    return saved;
  }

  private authorize(user:CoreUser) {
    if(!user.tenantId)throw new ForbiddenException("A workspace owner account is required.");
    if(!hrRoles.has(user.role)&&
      !hasExplicitPermission(user,"hrms.employee_details.view")&&
      !hasExplicitPermission(user,"hrms.employee_details.edit")) {
      throw new ForbiddenException("You do not have permission to view employee details.");
    }
    return user.tenantId;
  }
}
