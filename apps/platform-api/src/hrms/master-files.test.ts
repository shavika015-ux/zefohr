import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { csvText, masterWorkbook, parseMasterFile, parseMultiSheetMasterFile, validatedLogo } from "./master-files.js";

test("CSV exporter neutralizes formula prefixes even after whitespace and quotes all fields",()=>{
  const csv=csvText([["=SUM(A1)"," \t+cmd","-1","@link",'a"b',"line\ntext"]]);
  assert.ok(csv.includes("\"'=SUM(A1)\""));assert.ok(csv.includes("\"' \t+cmd\""));
  assert.ok(csv.includes('"a""b"'));assert.ok(csv.includes('"line\ntext"'));
});
test("CSV parser handles quoted multiline cells and refuses malformed or ambiguous files",async()=>{
  const parsed=await parseMasterFile(Buffer.from('code,trade_name\r\nA,"One,\nTwo"\r\n'),"test.csv");
  assert.equal(parsed.rows[0]?.values[1],"One,\nTwo");
  for(const input of ['code,code\nA,B','code,name\nA,"unclosed','code,name\nA,"valid"junk']){
    await assert.rejects(()=>parseMasterFile(Buffer.from(input),"test.csv"));
  }
  await assert.rejects(()=>parseMasterFile(Buffer.alloc(2*1024*1024+1),"test.csv"));
});
test("XLSX templates and literal values work; formula cells and malformed ZIPs are denied",async()=>{
  const template=await masterWorkbook(["code","status"],[["A","draft"]],"xlsx");
  assert.equal((await parseMasterFile(template,"file.xlsx")).rows[0]?.values[0],"A");
  const book=new ExcelJS.Workbook();book.addWorksheet("Data").addRows([["code"],[{formula:"1+1",result:2}]]);
  const formula=Buffer.from(await book.xlsx.writeBuffer());
  await assert.rejects(()=>parseMasterFile(formula,"formula.xlsx"));
  await assert.rejects(()=>parseMasterFile(Buffer.from("not a ZIP"),"bad.xlsx"));
});
test("XLSX master templates include a field guide and accept the completed workbook",async()=>{
  const guide=[{field:"code",label:"Code",requirement:"Required" as const,notes:"Unique code."},
    {field:"description",label:"Description",requirement:"Optional" as const,notes:"May be blank."}];
  const template=await masterWorkbook(["code","description"],[],"xlsx",guide);
  const book=new ExcelJS.Workbook();await book.xlsx.load(template as never);
  assert.deepEqual(book.worksheets.map(sheet=>sheet.name),["Import","Field guide"]);
  assert.equal(book.worksheets[1]?.getRow(2).getCell(3).value,"Required");
  book.worksheets[0]?.addRow(["OPS","Operations"]);
  const completed=Buffer.from(await book.xlsx.writeBuffer());
  const parsed=await parseMasterFile(completed,"completed.xlsx");
  assert.deepEqual(parsed.headers,["code","description"]);
  assert.deepEqual(parsed.rows[0]?.values,["OPS","Operations"]);
  const unexpected=new ExcelJS.Workbook();unexpected.addWorksheet("Import");unexpected.addWorksheet("Other");
  await assert.rejects(async()=>parseMasterFile(Buffer.from(await unexpected.xlsx.writeBuffer()),"unexpected.xlsx"));
});
test("multi-sheet setup workbooks parse sheet names, headers, and data without formulas",async()=>{
  const book=new ExcelJS.Workbook();
  book.addWorksheet("Companies").addRows([["code","legal_name"],["ACME","Acme Ltd"]]);
  book.addWorksheet("Employees").addRows([["employee_code","full_name"],["E001","A Person"]]);
  const bytes=Buffer.from(await book.xlsx.writeBuffer());
  const parsed=await parseMultiSheetMasterFile(bytes,"setup.xlsx");
  assert.deepEqual(parsed.sheets.map(sheet=>sheet.name),["Companies","Employees"]);
  assert.deepEqual(parsed.sheets[0]?.rows[0]?.values,["ACME","Acme Ltd"]);

  const formula=new ExcelJS.Workbook();
  formula.addWorksheet("Companies").addRows([["code"],[{formula:"1+1",result:2}]]);
  const formulaBytes=Buffer.from(await formula.xlsx.writeBuffer());
  await assert.rejects(()=>parseMultiSheetMasterFile(formulaBytes,"setup.xlsx"));
});
test("XLSX parser keeps date-only and time-only cells usable for attendance imports",async()=>{
  const book=new ExcelJS.Workbook();
  const sheet=book.addWorksheet("Attendance");
  sheet.addRow(["employee_code","work_date","status","check_in_time","check_out_time","note"]);
  const row=sheet.addRow(["E001",new Date("2026-03-26T00:00:00.000Z"),"present",
    new Date("1899-12-30T09:15:00.000Z"),new Date("1899-12-30T18:00:00.000Z"),""]);
  row.getCell(2).numFmt="yyyy-mm-dd";
  row.getCell(4).numFmt="hh:mm";
  row.getCell(5).numFmt="hh:mm";
  const bytes=Buffer.from(await book.xlsx.writeBuffer());
  const parsed=await parseMasterFile(bytes,"attendance.xlsx");
  assert.deepEqual(parsed.rows[0]?.values.slice(1,5),["2026-03-26","present","09:15","18:00"]);
});
test("forged ZIP expansion sizes are rejected before the full XLSX parser runs",async(t)=>{
  const book=new ExcelJS.Workbook();book.addWorksheet("Data").addRows([["code"],["A"]]);
  const forged=Buffer.from(await book.xlsx.writeBuffer());
  let altered=false;
  for(let offset=0;offset+46<forged.length;offset++){
    if(forged.readUInt32LE(offset)!==0x02014b50)continue;
    const length=forged.readUInt16LE(offset+28);
    if(forged.subarray(offset+46,offset+46+length).toString()==="xl/worksheets/sheet1.xml"){
      forged.writeUInt32LE(0,offset+24);altered=true;break;
    }
  }
  assert.ok(altered);
  const fullParser=t.mock.method(Object.getPrototypeOf(new ExcelJS.Workbook().xlsx),"load");
  await assert.rejects(()=>parseMasterFile(forged,"forged.xlsx"));
  assert.equal(fullParser.mock.callCount(),0);
});
test("SVG uploads rasterize safely and reject active/external resources and disguised files",async()=>{
  const safe=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="#03a7d9"/></svg>');
  const png=await validatedLogo(safe,"logo.svg","image/svg+xml");
  assert.deepEqual(png.subarray(0,8),Buffer.from([137,80,78,71,13,10,26,10]));
  for(const svg of ['<svg><script>x</script></svg>','<svg><image href="https://example.com/x"/></svg>',
    '<!DOCTYPE svg><svg/>','<svg onload="x"/>','<svg><style>@import "x";</style></svg>']){
    await assert.rejects(()=>validatedLogo(Buffer.from(svg),"logo.svg","image/svg+xml"));
  }
  await assert.rejects(()=>validatedLogo(safe,"logo.png","image/png"));
});
