import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import { masterWorkbook, parseMasterFile } from "../master-files.js";
import { hasExplicitPermission } from "../../security/user-permissions.js";

const headers = ["employee_code","work_date","status","check_in_time","check_out_time","note"];
const statuses = new Set(["present","absent","half_day","work_from_home","on_leave"]);
const maximumRows = 500;

type PreparedRow = {
  row: number;
  employee_code: string;
  work_date: string;
  status: string;
  check_in_time: string | null;
  check_out_time: string | null;
  note: string | null;
  employee_id?: string;
  employee_name?: string;
  errors: string[];
};

function normalizeTime(value: string) {
  const text=value.trim();
  if(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text))return text;
  // Excel stores formatted time cells as a fraction of one day. Convert that
  // fraction while still rejecting arbitrary numeric values.
  if(/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(text)){
    const minutes=Math.round(Number(text)*24*60)% (24*60);
    return `${String(Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}`;
  }
  return null;
}

function validDate(value: string) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value;
}

function monthOf(value: string) {
  return value.slice(0,7);
}

@Injectable()
export class AttendanceImportService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  template(format:"csv"|"xlsx") {
    const fieldGuide=[
      {field:"employee_code",label:"Employee code",requirement:"Required" as const,notes:"Must match an employee in this workspace."},
      {field:"work_date",label:"Work date",requirement:"Required" as const,notes:"Use YYYY-MM-DD. All rows must belong to one month."},
      {field:"status",label:"Attendance status",requirement:"Required" as const,notes:"Allowed: present, absent, half_day, work_from_home, on_leave."},
      {field:"check_in_time",label:"Check-in time",requirement:"Optional" as const,notes:"Use HH:mm. Provide together with check_out_time."},
      {field:"check_out_time",label:"Check-out time",requirement:"Optional" as const,notes:"Use HH:mm. Provide together with check_in_time."},
      {field:"note",label:"Note",requirement:"Optional" as const,notes:"Up to 1,000 characters."},
    ];
    return masterWorkbook(headers,[],format,fieldGuide).then((bytes)=>({
      bytes,
      name:`attendance-monthly-import-template.${format}`,
    }));
  }

  async preview(user: CoreUser, body: unknown, fileName: string | undefined) {
    this.requireImportPermission(user,false);
    const tenantId=this.requireTenant(user);
    const file=await parseMasterFile(body,fileName);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const rows=this.parseRows(file.headers,file.rows.map((item)=>({row:item.row,values:item.values})));
      return this.checkRows(client,tenantId,rows);
    });
  }

  async commit(user: CoreUser, body: unknown, fileName: string | undefined, ip: string) {
    this.requireImportPermission(user,true);
    const tenantId=this.requireTenant(user);
    const file=await parseMasterFile(body,fileName);
    const result=await this.tenantDb.withTenantTransaction(async(client)=>{
      const rows=this.parseRows(file.headers,file.rows.map((item)=>({row:item.row,values:item.values})));
      const checked=await this.checkRows(client,tenantId,rows);
      if(!checked.valid){
        throw new BadRequestException({
          message:"Attendance import did not pass validation. Nothing was imported.",
          total:checked.total,
          rows:checked.rows,
        });
      }
      const timezoneResult=await client.query(
        "SELECT timezone FROM core_work_settings WHERE tenant_id=$1",
        [tenantId],
      );
      const timezone=String(timezoneResult.rows[0]?.timezone??"Asia/Kolkata");
      for(const row of rows){
        await client.query(
          `INSERT INTO attendance_records
             (tenant_id,employee_id,work_date,status,check_in_at,check_out_at,note,capture_method,created_by,updated_by)
           VALUES(
             $1,$2,$3::date,$4,
             CASE WHEN $5::time IS NULL THEN NULL ELSE ($3::date+$5::time) AT TIME ZONE $9 END,
             CASE WHEN $6::time IS NULL THEN NULL
               ELSE (
                 ($3::date+$6::time
                   + CASE WHEN $5::time IS NOT NULL AND $6::time<$5::time
                          THEN interval '1 day' ELSE interval '0' END)
                 AT TIME ZONE $9
               )
             END,
             $7,'excel_import',$8,$8
           )`,
          [tenantId,row.employee_id,row.work_date,row.status,row.check_in_time,
            row.check_out_time,row.note,user.id,timezone],
        );
      }
      return {
        imported:rows.length,
        month:monthOf(rows[0]!.work_date),
        from:rows.reduce((min,row)=>row.work_date<min?row.work_date:min,rows[0]!.work_date),
        to:rows.reduce((max,row)=>row.work_date>max?row.work_date:max,rows[0]!.work_date),
      };
    });
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2::uuid,'hrms.attendance.month_imported','attendance_import',$3::text,$4::jsonb,NULLIF($5,'')::inet)`,
      [user.id,tenantId,tenantId,JSON.stringify(result),ip],
    );
    return result;
  }

  private parseRows(
    fileHeaders: string[],
    sourceRows: Array<{row:number;values:string[]}>,
  ): PreparedRow[] {
    if(fileHeaders.length!==headers.length||headers.some((header)=>!fileHeaders.includes(header))){
      throw new BadRequestException(`Use the attendance template columns: ${headers.join(", ")}.`);
    }
    if(!sourceRows.length)throw new BadRequestException("Add at least one attendance row to the workbook.");
    if(sourceRows.length>maximumRows)throw new BadRequestException(`Import at most ${maximumRows} attendance rows at a time.`);
    const columnIndex=new Map(headers.map((header)=>[header,fileHeaders.indexOf(header)]));
    return sourceRows.map(({row,values})=>{
      const get=(name:string)=>String(values[columnIndex.get(name)!]??"").trim();
      const employee_code=get("employee_code");
      const work_date=get("work_date");
      const status=get("status").toLowerCase();
      const rawIn=get("check_in_time");
      const rawOut=get("check_out_time");
      const check_in_time=rawIn?normalizeTime(rawIn):null;
      const check_out_time=rawOut?normalizeTime(rawOut):null;
      const note=get("note")||null;
      const errors:string[]=[];
      if(!employee_code)errors.push("Employee code is required.");
      if(!validDate(work_date))errors.push("Work date must be a valid YYYY-MM-DD date.");
      if(!statuses.has(status))errors.push("Choose a supported attendance status.");
      if(rawIn&&!check_in_time)errors.push("Check-in time must use HH:mm (or an Excel time cell).");
      if(rawOut&&!check_out_time)errors.push("Check-out time must use HH:mm (or an Excel time cell).");
      if(Boolean(rawIn)!==Boolean(rawOut))errors.push("Provide both check-in and check-out times, or leave both blank.");
      if(["absent","on_leave"].includes(status)&&(rawIn||rawOut))errors.push("Absent and on-leave rows cannot include punch times.");
      if(check_in_time&&check_out_time&&check_in_time===check_out_time)errors.push("Check-in and check-out times cannot be the same.");
      if(note&&note.length>1000)errors.push("Note must be 1,000 characters or fewer.");
      return {row,employee_code,work_date,status,check_in_time,check_out_time,note,errors};
    });
  }

  private async checkRows(
    client: {query:(sql:string,values?:unknown[])=>Promise<{rows:Record<string,unknown>[]}>},
    tenantId: string,
    rows: PreparedRow[],
  ) {
    const seen=new Set<string>();
    const months=new Set<string>();
    for(const row of rows){
      if(validDate(row.work_date)){
        months.add(monthOf(row.work_date));
        const key=`${row.employee_code.toLowerCase()}|${row.work_date}`;
        if(seen.has(key))row.errors.push("This employee and date appear more than once in the upload.");
        seen.add(key);
      }
    }
    if(months.size>1){
      for(const row of rows)if(validDate(row.work_date))row.errors.push("Upload one calendar month at a time.");
    }
    const codes=[...new Set(rows.filter((row)=>row.employee_code&&!row.errors.includes("Employee code is required.")).map((row)=>row.employee_code.toLowerCase()))];
    const employees=codes.length?await client.query(
      `SELECT id,employee_code,full_name
       FROM core_employees
       WHERE tenant_id=$1 AND lower(employee_code)=ANY($2::text[])
          AND status IN ('active','on_leave')`,
      [tenantId,codes],
    ): {rows:[]};
    const byCode=new Map<string,Record<string,unknown>[]>();
    for(const employee of employees.rows){
      const key=String(employee.employee_code).toLowerCase();
      byCode.set(key,[...(byCode.get(key)??[]),employee]);
    }
    for(const row of rows){
      const matches=byCode.get(row.employee_code.toLowerCase())??[];
      if(!row.errors.includes("Employee code is required.")){
        if(matches.length===0)row.errors.push("Employee code was not found for an active employee.");
        else if(matches.length>1)row.errors.push("Employee code is ambiguous; use a unique code.");
        else{
          row.employee_id=String(matches[0]!.id);
          row.employee_name=String(matches[0]!.full_name);
        }
      }
    }
    const employeesWithIds=[...new Set(rows.flatMap((row)=>row.employee_id?[row.employee_id]:[]))];
    const dates=rows.filter((row)=>validDate(row.work_date)).map((row)=>row.work_date).sort();
    const existing=employeesWithIds.length&&dates.length?await client.query(
      `SELECT employee_id,work_date::text AS work_date
       FROM attendance_records
       WHERE tenant_id=$1 AND employee_id=ANY($2::uuid[])
         AND work_date BETWEEN $3::date AND $4::date`,
      [tenantId,employeesWithIds,dates[0],dates.at(-1)],
    ): {rows:[]};
    const existingKeys=new Set(existing.rows.map((item)=>`${item.employee_id}|${String(item.work_date).slice(0,10)}`));
    for(const row of rows){
      if(row.employee_id&&existingKeys.has(`${row.employee_id}|${row.work_date}`)){
        row.errors.push("An attendance record already exists for this employee and date; imports do not overwrite records.");
      }
    }
    return {
      valid:rows.length>0&&rows.every((row)=>row.errors.length===0),
      total:rows.length,
      month:months.size===1?[...months][0]:null,
      rows:rows.map(({row,employee_code,employee_name,work_date,status,check_in_time,check_out_time,note,errors})=>({
        row,employee_code,employee_name,work_date,status,check_in_time,check_out_time,
        note:note?`${note.slice(0,120)}${note.length>120?"…":""}`:null,errors,
      })),
    };
  }

  private requireTenant(user:CoreUser) {
    if(!user.tenantId)throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
  }

  private requireImportPermission(user:CoreUser,commit:boolean) {
    this.requireTenant(user);
    if(!["owner","admin","hr_admin"].includes(user.role)&&
      !(commit
        ? hasExplicitPermission(user,"hrms.attendance.record")||hasExplicitPermission(user,"hrms.attendance.manage")
        : (!["manager","employee"].includes(user.role)&&hasExplicitPermission(user,"hrms.attendance.view"))||hasExplicitPermission(user,"hrms.attendance.record")||hasExplicitPermission(user,"hrms.attendance.manage"))){
      throw new ForbiddenException("Attendance import is not available for this access profile.");
    }
  }
}
