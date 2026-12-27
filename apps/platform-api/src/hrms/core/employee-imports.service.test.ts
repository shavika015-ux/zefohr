import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { EmployeeImportsService } from "./employee-imports.service.js";
import type { CoreUser } from "./core.service.js";

const hrUser:CoreUser={
  id:"hr-user",tenantId:"tenant-1",role:"hr_admin",fullName:"HR Admin",
  enabledModules:["hrms_core","attendance","leave","payroll"],
};

function requiredProfile(employeeCode="E-01",email="asha@example.test",firstName="Asha",lastName="Rao"){
  return {
    Employees:{
      employee_code:employeeCode,title:"Ms.",first_name:firstName,last_name:lastName,guardian_name:"Mira Rao",
      guardian_relation:"Father",gender:"female",date_of_birth:"1990-01-01",hire_date:"2020-01-01",
      employment_type:"full_time",work_email:email,
    },
    "Contact & address":{
      employee_code:employeeCode,phone:"9876543210",emergency_contact_name:"Mira Rao",
      emergency_contact_phone:"9876543211",current_line1:"1 Main Road",current_city:"Pune",current_postal_code:"411001",
    },
    "Statutory & KYC":{
      employee_code:employeeCode,pan:"ABCDE1234F",aadhaar:"123456789012",
      account_number:"001234567890",ifsc:"HDFC0001234",
    },
  };
}

function makeService(overrides:{
  createEmployee?:(...args:unknown[])=>Promise<unknown>;
  updateDetails?:(...args:unknown[])=>Promise<unknown>;
  updatePay?:(...args:unknown[])=>Promise<unknown>;
  setBalance?:(...args:unknown[])=>Promise<unknown>;
  createRoster?:(...args:unknown[])=>Promise<unknown>;
  listUsers?:(...args:unknown[])=>Promise<unknown>;
  updateUser?:(...args:unknown[])=>Promise<unknown>;
  resendInvitation?:(...args:unknown[])=>Promise<unknown>;
}={}){
  const core={createEmployee:overrides.createEmployee??(async()=>({id:"employee-1"}))};
  const details={update:overrides.updateDetails??(async()=>({saved:true}))};
  const payroll={updateEmployeePayStructure:overrides.updatePay??(async()=>({}))};
  const leave={setBalance:overrides.setBalance??(async()=>({}))};
  const workSchedule={createShiftRoster:overrides.createRoster??(async()=>({}))};
  const tenantUsers={
    list:overrides.listUsers??(async()=>({items:[]})),
    update:overrides.updateUser??(async()=>({})),
    resendInvitation:overrides.resendInvitation??(async()=>({invitation_email_sent:true})),
  };
  return new EmployeeImportsService(
    core as never,details as never,payroll as never,leave as never,workSchedule as never,tenantUsers as never,
  );
}

async function workbookWith(
  service:EmployeeImportsService,
  rows:Record<string,Record<string,string|number|boolean|null|undefined>>,
  user=hrUser,
){
  const template=await service.template(user);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(template.bytes as never);
  for(const [sheetName,values] of Object.entries(rows)){
    const sheet=workbook.getWorksheet(sheetName);
    assert.ok(sheet,`Missing template sheet ${sheetName}`);
    const columns=new Map<string,number>();
    sheet!.getRow(1).eachCell((cell,index)=>columns.set(String(cell.value),index));
    sheet!.addRow([]);
    for(const [field,value] of Object.entries(values)){
      const column=columns.get(field);
      assert.ok(column,`Missing ${field} column in ${sheetName}`);
      sheet!.getCell(2,column!).value=value as never;
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test("employee template mirrors profile sections and limits owner fields by role",async()=>{
  const service=makeService();
  const owner=await service.template({...hrUser,role:"owner"});
  const parsed=new ExcelJS.Workbook();
  await parsed.xlsx.load(owner.bytes as never);
  assert.ok(parsed.getWorksheet("Employees"));
  assert.ok(parsed.getWorksheet("Statutory & KYC"));
  assert.ok(parsed.getWorksheet("Family members"));
  assert.ok(parsed.getWorksheet("Nominees"));
  assert.ok(parsed.getWorksheet("Bank & pay"));
  assert.ok(parsed.getWorksheet("Attendance"));
  assert.ok(parsed.getWorksheet("Leave balances"));
  assert.ok(parsed.getWorksheet("Owner access"));
  assert.equal(parsed.getWorksheet("Read Me")?.getCell("A1").value,"Employee import");
  const columns=new Set(parsed.worksheets.flatMap(sheet=>
    ["Read Me","Field guide"].includes(sheet.name)?[]:
      (sheet.getRow(1).values as unknown[]).map(String),
  ));
  const addEmployeeFields=[
    "employee_code","title","first_name","middle_name","last_name","guardian_name","guardian_relation","gender","date_of_birth","hire_date",
    "employment_type","nick_name","marital_status","blood_group","nationality","differently_abled","status",
    "company_id","department_id","designation_id","location_id","employee_category_id","skill_category","manager_id","functional_manager","sub_department",
    "job_title","grade","source_of_hire","work_effective_from","confirmation_date","probation_months",
    "phone","alternate_mobile","personal_email","work_email","emergency_contact_name","emergency_contact_relationship","emergency_contact_phone",
    "current_line1","current_line2","current_city","current_district","current_state","current_country_code","current_postal_code",
    "permanent_line1","permanent_line2","permanent_city","permanent_district","permanent_state","permanent_country_code","permanent_postal_code","permanent_same_as_current",
    "uan","pf_number","pf_joining_date","previous_pf_member","eps_eligible","vpf_percent","esi_number","esi_dispensary","pt_state","pt_joining_date",
    "lwf_state","lwf_joining_date","gratuity_applicable","tax_regime","pan","aadhaar","aadhaar_name","pan_name","passport_number","passport_name",
    "licence_number","licence_name","voter_number","voter_name","account_number","account_holder","bank_name","ifsc","salary_structure_id",
    "annual_ctc","pay_effective_from","monthly_gross","shift_id","shift","weekly_off","device_id","attendance_capture","attendance_rule",
    "overtime_eligible","holiday_calendar","leave_type_id","accrual_start_on","opening_balance","name","relationship","dependent","esi_cover",
    "share_percent","applies_to","guardian","form","type","model","serial","issued_on","condition","returnable","value","acknowledgement",
    "assets_issued_by","assets_recovery","assets_remarks","employer_name","from_month","to_month","pf_member_id","description","level",
    "qualification","institution","specialization","year_of_passing","system_role","portal_invite",
  ];
  assert.ok(addEmployeeFields.every(field=>columns.has(field)),`Missing fields: ${addEmployeeFields.filter(field=>!columns.has(field)).join(", ")}`);
  assert.equal(columns.has("photo"),false);

  const hrTemplate=await service.template(hrUser);
  const hrBook=new ExcelJS.Workbook();
  await hrBook.xlsx.load(hrTemplate.bytes as never);
  assert.equal(hrBook.getWorksheet("Owner access"),undefined);

  const coreOnly=await service.template({...hrUser,role:"admin",enabledModules:["hrms_core"]});
  const coreBook=new ExcelJS.Workbook();
  await coreBook.xlsx.load(coreOnly.bytes as never);
  assert.equal(coreBook.getWorksheet("Bank & pay"),undefined);
  assert.equal(coreBook.getWorksheet("Leave balances"),undefined);
  assert.ok(coreBook.getWorksheet("Attendance"));
  const attendanceHeaders=coreBook.getWorksheet("Attendance")!.getRow(1).values as unknown[];
  assert.equal(attendanceHeaders.includes("shift_id"),false);
  assert.equal(attendanceHeaders.includes("device_id"),true);
  const statutoryHeaders=coreBook.getWorksheet("Statutory & KYC")!.getRow(1).values as unknown[];
  assert.equal(statutoryHeaders.includes("account_number"),true);
});

test("preview validates linked rows and never echoes sensitive identifiers",async()=>{
  const service=makeService();
  const file=await workbookWith(service,{
    ...requiredProfile(),
    "Statutory & KYC":{...requiredProfile()["Statutory & KYC"],pan:"ABCDE1234F",aadhaar:"123456789012"},
    "Family members":{employee_code:"E-01",name:"Ravi Rao",relationship:"Spouse",aadhaar:"321098765432"},
  });
  const preview=await service.preview(file,"employees.xlsx",hrUser);
  assert.equal(preview.valid,true,JSON.stringify(preview));
  assert.equal(preview.total,1);
  assert.equal(preview.rows[0]?.full_name,"Asha Rao");
  assert.equal(preview.rows[0]?.employee_code,"E-01");
  assert.equal(JSON.stringify(preview).includes("ABCDE1234F"),false);
  assert.equal(JSON.stringify(preview).includes("123456789012"),false);
  assert.equal(JSON.stringify(preview).includes("001234567890"),false);
  assert.equal(JSON.stringify(preview).includes("321098765432"),false);
});

test("preview rejects numeric sensitive cells and duplicate employee emails",async()=>{
  const service=makeService();
  const numericWorkbook=new ExcelJS.Workbook();
  const employees=numericWorkbook.addWorksheet("Employees");
  employees.addRow(["employee_code","first_name","last_name","guardian_name","gender","date_of_birth","hire_date","work_email","employment_type"]);
  employees.addRow(["E-01","Asha","Rao","Mira Rao","female","1990-01-01","2020-01-01","same@example.test","full_time"]);
  const statutory=numericWorkbook.addWorksheet("Statutory & KYC");
  statutory.addRow(["employee_code","pan","aadhaar","account_number","ifsc"]);
  statutory.addRow(["E-01","ABCDE1234F",123456789012,"001234567890","HDFC0001234"]);
  const numericFile=Buffer.from(await numericWorkbook.xlsx.writeBuffer());
  const preview=await service.preview(numericFile,"employees.xlsx",hrUser);
  assert.equal(preview.valid,false,JSON.stringify(preview));
  assert.ok(preview.rows[0]?.errors.some(error=>error.includes("entered as text")),JSON.stringify(preview));
  assert.equal(JSON.stringify(preview).includes("123456789012"),false);

  const duplicate=await workbookWith(service,{
    ...requiredProfile("E-01","same@example.test"),
  });
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(duplicate as never);
  const sheet=workbook.getWorksheet("Employees")!;
  const headerIndex=new Map<string,number>();
  sheet.getRow(1).eachCell((cell,index)=>headerIndex.set(String(cell.value),index));
  const second=sheet.getRow(3);
  second.getCell(headerIndex.get("employee_code")!).value="E-02";
  second.getCell(headerIndex.get("first_name")!).value="Ravi";
  second.getCell(headerIndex.get("work_email")!).value="same@example.test";
  second.getCell(headerIndex.get("employment_type")!).value="full_time";
  const duplicateEmails=await service.preview(Buffer.from(await workbook.xlsx.writeBuffer()),"employees.xlsx",hrUser);
  assert.equal(duplicateEmails.valid,false);
  assert.ok(duplicateEmails.rows.every(row=>row.errors.some(error=>error.includes("Duplicates work_email"))));
});

test("related sheet rows must reference an employee in the workbook",async()=>{
  const service=makeService();
  const file=await workbookWith(service,{
    ...requiredProfile(),
    "Education":{employee_code:"E-99",level:"University",qualification:"BCom"},
  });
  await assert.rejects(service.preview(file,"employees.xlsx",hrUser),/references an employee_code that is not on the Employees sheet/);
});

test("commit uses the protected detail service and reports completed employees",async()=>{
  const savedSections:string[]=[];
  let creates=0;
  const service=makeService({
    createEmployee:async()=>{creates++;return{id:"employee-1"};},
    updateDetails:async(_user,_id,section)=>{savedSections.push(String(section));return{saved:true};},
  });
  const file=await workbookWith(service,{
    ...requiredProfile(),
    "Statutory & KYC":{
      ...requiredProfile()["Statutory & KYC"],account_number:"001234567890",account_holder:"Asha Rao",ifsc:"ABCD0123456",
    },
  });
  const preview=await service.preview(file,"employees.xlsx",hrUser);
  assert.equal(preview.valid,true);
  const result=await service.commit(file,"employees.xlsx",preview.digest,hrUser,"127.0.0.1");
  assert.equal(creates,1);
  assert.deepEqual(savedSections,["family_details","bank_details"]);
  assert.deepEqual(result,{imported:1,partial:0,failed:0,invited:0,rows:[{row:2,employee_code:"E-01",status:"created"}]});
});

test("owner invitation is counted in preview and only sent during an approved commit",async()=>{
  let invitationSends=0;
  const service=makeService({
    listUsers:async()=>({items:[{id:"login-1",email:"asha@example.test"}]}),
    resendInvitation:async()=>{invitationSends++;return{invitation_email_sent:true};},
  });
  const owner={...hrUser,role:"owner"};
  const file=await workbookWith(service,{
    ...requiredProfile(),
    "Owner access":{employee_code:"E-01",portal_invite:"yes"},
  },owner);
  const preview=await service.preview(file,"employees.xlsx",owner);
  assert.equal(preview.invitation_count,1);
  assert.equal(invitationSends,0);
  const result=await service.commit(file,"employees.xlsx",preview.digest,owner,"127.0.0.1");
  assert.equal(result.imported,1);
  assert.equal(invitationSends,1);
});
