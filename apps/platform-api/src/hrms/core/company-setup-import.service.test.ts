import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { CompanySetupImportService } from "./company-setup-import.service.js";

const companyId="20000000-0000-4000-8000-000000000001";
const user={id:"user-1",tenantId:"tenant-1",role:"hr_admin",fullName:"HR Admin",permissionCodes:["hrms.masters.view","hrms.masters.import","hrms.masters.create","hrms.employees.view","hrms.employees.create"]};
function service(options:{companies?:unknown[];departments?:unknown[];designations?:unknown[];locations?:unknown[];employees?:unknown[];costCenters?:unknown[];createDepartment?:()=>Promise<unknown>;createDesignation?:()=>Promise<unknown>;createLocation?:()=>Promise<unknown>;createMaster?:()=>Promise<unknown>;createEmployee?:()=>Promise<unknown>;updateDepartment?:()=>Promise<unknown>}={}){
  const empty=(items:unknown[]=[])=>async()=>({items,next_cursor:null});
  const core={
    departments:empty(options.departments),designations:empty(options.designations),
    employees:async()=>({items:options.employees??[],total_pages:1}),
    createDepartment:options.createDepartment??(async()=>({id:"30000000-0000-4000-8000-000000000001"})),
    updateDepartment:options.updateDepartment??(async()=>({id:"30000000-0000-4000-8000-000000000001"})),
    createDesignation:options.createDesignation??(async()=>({id:"30000000-0000-4000-8000-000000000002"})),
    createEmployee:options.createEmployee??(async()=>({id:"30000000-0000-4000-8000-000000000003"})),
  };
  const locations={locations:empty(options.locations),create:options.createLocation??(async()=>({id:"30000000-0000-4000-8000-000000000004"}))};
  const masters={list:async(_user:unknown,master:string)=>({items:master==="companies"?options.companies??[]:master==="cost-centers"?options.costCenters??[]:[]}),create:options.createMaster??(async()=>({id:"30000000-0000-4000-8000-000000000005"}))};
  return new CompanySetupImportService(core as never,locations as never,masters as never);
}

test("company setup template has all supported tabs and excludes sensitive fields",async()=>{
  const output=await service().template();
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  assert.deepEqual(book.worksheets.map(sheet=>sheet.name),[
    "Read Me","Companies","Work Locations","Departments","Designations","Cost Centers","Employees",
  ]);
  const headerValues=book.getWorksheet("Employees")!.getRow(1).values;
  const employeeHeaders=Array.isArray(headerValues)?headerValues.slice(1):[];
  assert.ok(employeeHeaders.includes("manager_employee_code"));
  assert.ok(employeeHeaders.includes("nationality"));
  assert.ok(employeeHeaders.includes("current_country_code"));
  const departmentValues=book.getWorksheet("Departments")!.getRow(1).values;
  const departmentHeaders=Array.isArray(departmentValues)?departmentValues.slice(1):[];
  assert.ok(departmentHeaders.includes("cost_center_code"));
  const costCenterValues=book.getWorksheet("Cost Centers")!.getRow(1).values;
  const costCenterHeaders=Array.isArray(costCenterValues)?costCenterValues.slice(1):[];
  assert.ok(costCenterHeaders.includes("status"));
  assert.ok(!employeeHeaders.includes("pan"));
  assert.ok(!employeeHeaders.includes("aadhaar"));
});

test("existing-data workbook is limited to the selected active company",async()=>{
  const otherCompanyId="20000000-0000-4000-8000-000000000002";
  const importer=service({
    companies:[
      {id:companyId,code:"ACME",status:"active",legal_name:"Acme Ltd",currency_code:"INR",timezone:"Asia/Kolkata"},
      {id:otherCompanyId,code:"OTHER",status:"active",legal_name:"Other Ltd"},
    ],
    locations:[
      {id:"41000000-0000-4000-8000-000000000001",company_id:companyId,code:"HQ",name:"Head Office",city:"Delhi",state:"Delhi",country_code:"IN",timezone:"Asia/Kolkata"},
      {id:"41000000-0000-4000-8000-000000000002",company_id:otherCompanyId,code:"OTHER-HQ",name:"Other Office",city:"Mumbai"},
    ],
    departments:[
     {id:"42000000-0000-4000-8000-000000000001",company_id:companyId,code:"OPS",name:"Operations",cost_center_id:"44000000-0000-4000-8000-000000000001"},
      {id:"42000000-0000-4000-8000-000000000002",company_id:otherCompanyId,code:"OTHER-OPS",name:"Other Operations"},
    ],
    designations:[{id:"43000000-0000-4000-8000-000000000001",company_id:companyId,code:"LEAD",name:"Team Lead",department_id:"42000000-0000-4000-8000-000000000001",is_managerial:true}],
    costCenters:[{id:"44000000-0000-4000-8000-000000000001",company_id:companyId,code:"OPS-CC",name:"Operations",department_id:"42000000-0000-4000-8000-000000000001",status:"active"}],
    employees:[
      {id:"45000000-0000-4000-8000-000000000001",company_id:companyId,employee_code:"E001",full_name:"Alex Example",work_email:"alex@example.test",employment_type:"full_time",status:"active",department_id:"42000000-0000-4000-8000-000000000001",designation_id:"43000000-0000-4000-8000-000000000001",location_id:"41000000-0000-4000-8000-000000000001"},
      {id:"45000000-0000-4000-8000-000000000002",company_id:companyId,employee_code:"E002",full_name:"Sam Example",work_email:"sam@example.test",employment_type:"full_time",status:"active",manager_id:"45000000-0000-4000-8000-000000000001"},
      {id:"45000000-0000-4000-8000-000000000003",company_id:otherCompanyId,employee_code:"O001",full_name:"Other Employee",work_email:"other@example.test",employment_type:"full_time",status:"active"},
    ],
  });
  const output=await importer.existingDataWorkbook(user as never,companyId);
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  const rows=(name:string)=>book.getWorksheet(name)!.getSheetValues().slice(2);
  assert.equal(output.name,"company-acme-setup-existing.xlsx");
  assert.equal(rows("Companies").length,1);
  assert.equal(rows("Work Locations").length,1);
  assert.equal(rows("Departments").length,1);
  assert.equal(rows("Designations").length,1);
  assert.equal(rows("Cost Centers").length,1);
  assert.ok(JSON.stringify(rows("Departments")).includes("OPS-CC"));
  assert.ok(JSON.stringify(rows("Cost Centers")).includes("active"));
  assert.equal(rows("Employees").length,2);
  assert.ok(JSON.stringify(rows("Employees")).includes("E001"));
  assert.ok(!JSON.stringify(rows("Employees")).includes("O001"));
});

test("existing-data workbook requires employee directory permission",async()=>{
  const importer=service();
  await assert.rejects(
    importer.existingDataWorkbook({...user,permissionCodes:["hrms.masters.view"]} as never,companyId),
    /Company and employee view permissions are required/,
  );
});

test("setup preview matches an active company and resolves department codes without writing",async()=>{
  const importer=service({companies:[{id:companyId,code:"ACME",status:"active"}]});
  const output=await importer.template();
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  book.getWorksheet("Companies")!.addRow(["ACME"]);
  book.getWorksheet("Departments")!.addRow(["ACME","OPS","Operations","",""]);
  book.getWorksheet("Employees")!.addRow(["ACME","E001","Alex Example","alex@example.test","full_time","active","","2026-01-01","Analyst","OPS","","",""]);
  const bytes=Buffer.from(await book.xlsx.writeBuffer());
  const preview=await importer.preview(bytes,output.name,user as never);
  assert.equal(preview.valid,true,JSON.stringify(preview.sheets));
  assert.equal(preview.sheets.find(sheet=>sheet.name==="Companies")?.rows[0]?.action,"matched");
  assert.deepEqual(preview.sheets.find(sheet=>sheet.name==="Departments")?.rows[0]?.errors,[]);
  assert.deepEqual(preview.sheets.find(sheet=>sheet.name==="Employees")?.rows[0]?.errors,[]);
});

test("setup preview blocks company-linked rows until the company is active",async()=>{
  const importer=service();
  const output=await importer.template();
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  book.getWorksheet("Companies")!.addRow(["NEWCO"]);
  book.getWorksheet("Departments")!.addRow(["NEWCO","OPS","Operations","",""]);
  const preview=await importer.preview(Buffer.from(await book.xlsx.writeBuffer()),output.name,user as never);
  assert.equal(preview.valid,false);
  assert.ok(preview.sheets.find(sheet=>sheet.name==="Departments")?.rows[0]?.errors
    .some(message=>message.includes("must be active")));
});
test("setup preview rejects cyclic manager assignments before import",async()=>{
  const importer=service({companies:[{id:companyId,code:"ACME",status:"active"}]});
  const output=await importer.template();
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  book.getWorksheet("Employees")!.addRow(["ACME","E001","Alex Example","alex@example.test","full_time","active","","2026-01-01","Analyst","","","","E002"]);
  book.getWorksheet("Employees")!.addRow(["ACME","E002","Sam Example","sam@example.test","full_time","active","","2026-01-01","Analyst","","","","E001"]);
  const preview=await importer.preview(Buffer.from(await book.xlsx.writeBuffer()),output.name,user as never);
  assert.equal(preview.valid,false);
  assert.ok(preview.sheets.find(sheet=>sheet.name==="Employees")?.rows.every(row=>
    row.errors.some(message=>message.includes("cycle"))));
});
test("setup commit creates company-linked departments before employees and preserves matched companies",async()=>{
  const created:string[]=[];
  const importer=service({
    companies:[{id:companyId,code:"ACME",status:"active"}],
    createDepartment:async()=>{created.push("department");return{id:"30000000-0000-4000-8000-000000000001"};},
    createEmployee:async()=>{created.push("employee");return{id:"30000000-0000-4000-8000-000000000003"};},
  });
  const output=await importer.template();
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  book.getWorksheet("Companies")!.addRow(["ACME"]);
  book.getWorksheet("Departments")!.addRow(["ACME","OPS","Operations","",""]);
  book.getWorksheet("Employees")!.addRow(["ACME","E001","Alex Example","alex@example.test","full_time","active","","2026-01-01","Analyst","OPS","","",""]);
  const bytes=Buffer.from(await book.xlsx.writeBuffer());
  const preview=await importer.preview(bytes,output.name,user as never);
  const committed=await importer.commit(bytes,output.name,preview.digest,user as never,"127.0.0.1");
  assert.equal(committed.imported,2);
  assert.equal(committed.matched,1);
  assert.deepEqual(created,["department","employee"]);
});

test("setup import links a new active cost center to its department before importing employees",async()=>{
  const steps:string[]=[];
  const importer=service({
    companies:[{id:companyId,code:"ACME",status:"active"}],
    createDepartment:async()=>{steps.push("department");return{id:"30000000-0000-4000-8000-000000000011"};},
    createDesignation:async()=>{steps.push("designation");return{id:"30000000-0000-4000-8000-000000000012"};},
    createMaster:async()=>{steps.push("cost-center");return{id:"30000000-0000-4000-8000-000000000013"};},
    updateDepartment:async()=>{steps.push("department-cost-center-link");return{id:"30000000-0000-4000-8000-000000000011"};},
    createEmployee:async()=>{steps.push("employee");return{id:"30000000-0000-4000-8000-000000000014"};},
  });
  const output=await importer.template();
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  book.getWorksheet("Departments")!.addRow(["ACME","DEMO-ENG","Engineering","","","DEMO-ENG-CC"]);
  book.getWorksheet("Designations")!.addRow(["ACME","DEMO-LEAD","Lead","Lead","DEMO-ENG","true"]);
  book.getWorksheet("Cost Centers")!.addRow(["ACME","DEMO-ENG-CC","Engineering Demo Cost Center","DEMO-ENG","","","","active"]);
  book.getWorksheet("Employees")!.addRow([
    "ACME","E001","Alex Example","alex@example.test","full_time","active","","2026-01-01","Lead",
    "DEMO-ENG","DEMO-LEAD","","","Indian","IN",
  ]);
  const bytes=Buffer.from(await book.xlsx.writeBuffer());
  const preview=await importer.preview(bytes,output.name,user as never);
  assert.equal(preview.valid,true,JSON.stringify(preview.sheets));
  const committed=await importer.commit(bytes,output.name,preview.digest,user as never,"127.0.0.1");
  assert.equal(committed.imported,4);
  assert.equal(committed.failed,0);
  assert.deepEqual(steps,["department","designation","cost-center","department-cost-center-link","employee"]);
});
test("setup import skips existing rows and appends only new records",async()=>{
  const created:string[]=[];
  const importer=service({
    companies:[{id:companyId,code:"ACME",status:"active"}],
    departments:[{id:"40000000-0000-4000-8000-000000000001",company_id:companyId,code:"OPS",name:"Operations"}],
    designations:[{id:"40000000-0000-4000-8000-000000000002",company_id:companyId,code:"ENG",name:"Engineer"}],
    locations:[{id:"40000000-0000-4000-8000-000000000003",company_id:companyId,code:"HQ",name:"Main Office",city:"Delhi"}],
    costCenters:[{id:"40000000-0000-4000-8000-000000000004",company_id:companyId,code:"CC-OPS",name:"Operations Cost Center"}],
    employees:[{id:"40000000-0000-4000-8000-000000000005",company_id:companyId,employee_code:"E001",full_name:"Alex Example",work_email:"alex@example.test",status:"active"}],
    createDepartment:async()=>{created.push("department");return{id:"50000000-0000-4000-8000-000000000001"};},
    createDesignation:async()=>{created.push("designation");return{id:"50000000-0000-4000-8000-000000000002"};},
    createLocation:async()=>{created.push("location");return{id:"50000000-0000-4000-8000-000000000003"};},
    createMaster:async()=>{created.push("cost-center");return{id:"50000000-0000-4000-8000-000000000004"};},
    createEmployee:async()=>{created.push("employee");return{id:"50000000-0000-4000-8000-000000000005"};},
  });
  const output=await importer.template();
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  book.getWorksheet("Companies")!.addRow(["ACME"]);
  book.getWorksheet("Work Locations")!.addRow(["ACME","HQ","Main Office","Delhi","Delhi","IN","Asia/Kolkata","",""]);
  book.getWorksheet("Departments")!.addRow(["ACME","OPS","Old uploaded name","",""]);
  book.getWorksheet("Departments")!.addRow(["ACME","FIN","Finance","",""]);
  book.getWorksheet("Designations")!.addRow(["ACME","ENG","Engineer","","OPS","true"]);
  book.getWorksheet("Cost Centers")!.addRow(["ACME","CC-OPS","Old uploaded name","OPS","",""]);
  book.getWorksheet("Employees")!.addRow(["ACME","E001","Alex Example","alex@example.test","full_time","active","","2026-01-01","Analyst","OPS","ENG","HQ",""]);
  book.getWorksheet("Employees")!.addRow(["ACME","E002","Sam Example","sam@example.test","full_time","active","","2026-01-01","Analyst","FIN","ENG","HQ","E001"]);
  const bytes=Buffer.from(await book.xlsx.writeBuffer());
  const preview=await importer.preview(bytes,output.name,user as never);
  assert.equal(preview.valid,true,JSON.stringify(preview.sheets));
  const committed=await importer.commit(bytes,output.name,preview.digest,user as never,"127.0.0.1");
  assert.equal(committed.imported,2);
  assert.equal(committed.matched,6);
  assert.equal(committed.failed,0);
  assert.deepEqual(created,["department","employee"]);
});
test("setup commit does not silently detach employees when a referenced department fails",async()=>{
  let employeeCreated=false;
  const importer=service({
    companies:[{id:companyId,code:"ACME",status:"active"}],
    createDepartment:async()=>{throw new Error("department write failed");},
    createEmployee:async()=>{employeeCreated=true;return{id:"30000000-0000-4000-8000-000000000003"};},
  });
  const output=await importer.template();
  const book=new ExcelJS.Workbook();await book.xlsx.load(output.bytes as never);
  book.getWorksheet("Companies")!.addRow(["ACME"]);
  book.getWorksheet("Departments")!.addRow(["ACME","OPS","Operations","",""]);
  book.getWorksheet("Employees")!.addRow(["ACME","E001","Alex Example","alex@example.test","full_time","active","","2026-01-01","Analyst","OPS","","",""]);
  const bytes=Buffer.from(await book.xlsx.writeBuffer());
  const preview=await importer.preview(bytes,output.name,user as never);
  const committed=await importer.commit(bytes,output.name,preview.digest,user as never,"127.0.0.1");
  assert.equal(employeeCreated,false);
  assert.equal(committed.failed,2);
});
