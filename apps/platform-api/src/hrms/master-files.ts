import { BadRequestException } from "@nestjs/common";
import ExcelJS from "exceljs";
import yauzl from "yauzl";
import sharp from "sharp";
import { createHash } from "node:crypto";

export const MAX_MASTER_FILE_BYTES=2*1024*1024;
export type WorkbookFieldGuide={field:string;label:string;requirement:"Required"|"Optional"|"Conditional";notes:string};
export type ParsedCellType="blank"|"text"|"number"|"date"|"boolean";
export type ParsedWorkbookRow={row:number;values:string[];cellTypes:ParsedCellType[]};
export type ParsedWorkbookSheet={name:string;headers:string[];rows:ParsedWorkbookRow[]};
const invalidFile=()=>new BadRequestException("Use a CSV or XLSX file up to 2 MB with one header row and at most 500 data rows.");
export const csvCell=(value:unknown) => {
  let text=value==null?"":String(value);
  if(/^[\s\u0000-\u001f]*[=+\-@]/.test(text))text=`'${text}`;
  return `"${text.replace(/"/g,'""')}"`;
};
export const csvText=(rows:unknown[][])=>rows.map(row=>row.map(csvCell).join(",")).join("\r\n");

async function checkZip(bytes:Buffer) {
  // Bound decompressed size BEFORE ExcelJS parses XML. Excel macros, links and
  // embedded objects are unsupported; never evaluate formulas or fetch links.
  await new Promise<void>((resolve,reject)=>{
    yauzl.fromBuffer(bytes,{lazyEntries:true},(error,zip)=>{
      if(error||!zip){reject(invalidFile());return;}
      let total=0,expanded=0,entries=0,settled=false;
      const fail=()=>{if(settled)return;settled=true;zip.close();reject(invalidFile());};
      zip.on("error",fail);
      zip.on("entry",(entry:yauzl.Entry)=>{
        total+=entry.uncompressedSize;entries++;
        if(total>16*1024*1024||entries>1000||/vbaProject|externalLinks|embeddings/i.test(entry.fileName)){
          fail();return;
        }
        // Do not trust central-directory sizes alone. Drain one bounded stream
        // at a time so forged sizes cannot reach ExcelJS's full-memory parser.
        zip.openReadStream(entry,(error,stream)=>{
          if(error||!stream){fail();return;}
          if(settled){stream.destroy();return;}
          stream.on("error",fail);
          stream.on("data",(chunk:Buffer)=>{
            expanded+=chunk.length;
            if(expanded>16*1024*1024){stream.destroy();fail();}
          });
          stream.on("end",()=>{if(!settled)zip.readEntry();});
        });
      });
      zip.on("end",()=>{if(!settled){settled=true;resolve();}});
      zip.readEntry();
    });
  });
}
export async function parseMasterFile(body:unknown, encodedName?:string) {
  if(!Buffer.isBuffer(body)||!body.length||body.length>MAX_MASTER_FILE_BYTES)throw invalidFile();
  let name:string;try{name=decodeURIComponent(encodedName??"");}catch{throw invalidFile();}
  const workbook=new ExcelJS.Workbook();
  if(/\.xlsx$/i.test(name)){
    await checkZip(body);
    try{await workbook.xlsx.load(body as never);}catch{throw invalidFile();}
    if(workbook.worksheets.length>1&&
      (workbook.worksheets.length!==2||workbook.worksheets[1]?.name!=="Field guide"))throw invalidFile();
  }else if(/\.csv$/i.test(name)){
    const text=new TextDecoder("utf-8",{fatal:true});
    let value:string;try{value=text.decode(body);}catch{throw invalidFile();}
    if(value.includes("\0"))throw invalidFile();
    // Strict RFC4180 parsing; malformed quotes fail rather than shifting columns.
    const rows:string[][]=[];let row:string[]=[],cell="",quoted=false,closed=false;
    for(let i=0;i<value.length;i++){
      const c=value[i]!;
      if(quoted){if(c==='"'){if(value[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;}
      else if(c==='"'){if(cell||closed)throw invalidFile();quoted=true;}
      else if(c===","||c==="\n"||c==="\r"){
        row.push(cell);cell="";closed=false;
        if(c!==","){if(c==="\r"&&value[i+1]==="\n")i++;rows.push(row);row=[];}
      }else{if(closed)throw invalidFile();cell+=c;}
      if(rows.length>501||row.length>40||cell.length>2000)throw invalidFile();
    }
    if(quoted)throw invalidFile();
    if(cell||closed||row.length){row.push(cell);rows.push(row);}
    const sheet=workbook.addWorksheet("Import");
    sheet.addRows(rows);
  }else throw invalidFile();
  const sheet=workbook.worksheets[0];
  if(!sheet||sheet.rowCount<1||sheet.rowCount>501||sheet.columnCount>40)throw invalidFile();
  const rows:string[][]=[];
  for(let index=1;index<=sheet.rowCount;index++){
    const cells:string[]=[];
    for(let col=1;col<=sheet.columnCount;col++){
      const cell=sheet.getRow(index).getCell(col);
      if(cell.type===ExcelJS.ValueType.Formula||cell.type===ExcelJS.ValueType.Hyperlink||cell.type===ExcelJS.ValueType.Error)
        throw new BadRequestException("Formulas, hyperlinks and spreadsheet errors are not accepted. Paste plain values first.");
      const value=cell.value;
      const numberFormat=cell.numFmt??"";
      const isTimeOnly=/h{1,2}/i.test(numberFormat)&&!/(?:d{1,2}|y{2,4})/i.test(numberFormat);
      const text=value instanceof Date
        ? isTimeOnly ? value.toISOString().slice(11,16) : value.toISOString().slice(0,10)
        : value==null ? "" :
        typeof value==="object" ? (()=>{throw invalidFile();})() : String(value);
      if(text.length>2000)throw invalidFile();
      cells.push(text.trim());
    }
    rows.push(cells);
  }
  const headers=rows.shift()!.map((value,index)=>index===0?value.replace(/^\uFEFF/,""):value);
  if(!headers.length||headers.some(value=>!value)||new Set(headers).size!==headers.length)throw invalidFile();
  return {headers,rows:rows.map((values,index)=>({row:index+2,values})).filter(row=>row.values.some(Boolean)),
    digest:createHash("sha256").update(body).digest("hex")};
}
export async function parseMultiSheetMasterFile(body:unknown,encodedName?:string){
  if(!Buffer.isBuffer(body)||!body.length||body.length>MAX_MASTER_FILE_BYTES)throw invalidFile();
  let name:string;try{name=decodeURIComponent(encodedName??"");}catch{throw invalidFile();}
  if(!/\.xlsx$/i.test(name))throw new BadRequestException("Choose the multi-sheet Excel .xlsx template.");
  await checkZip(body);
  const workbook=new ExcelJS.Workbook();
  try{await workbook.xlsx.load(body as never);}catch{throw invalidFile();}
  if(!workbook.worksheets.length||workbook.worksheets.length>16||
    new Set(workbook.worksheets.map(sheet=>sheet.name)).size!==workbook.worksheets.length)throw invalidFile();
  const sheets=workbook.worksheets.map(sheet=>{
    if(sheet.rowCount<1||sheet.rowCount>501||sheet.columnCount>40)throw invalidFile();
    const rows:ParsedWorkbookRow[]=[];
    for(let index=1;index<=sheet.rowCount;index++){
      const cells:string[]=[];
      const cellTypes:ParsedCellType[]=[];
      for(let col=1;col<=sheet.columnCount;col++){
        const cell=sheet.getRow(index).getCell(col);
        if(cell.type===ExcelJS.ValueType.Formula||cell.type===ExcelJS.ValueType.Hyperlink||cell.type===ExcelJS.ValueType.Error)
          throw new BadRequestException("Formulas, hyperlinks and spreadsheet errors are not accepted. Paste plain values first.");
        const value=cell.value;
        const numberFormat=cell.numFmt??"";
        const isTimeOnly=/h{1,2}/i.test(numberFormat)&&!/(?:d{1,2}|y{2,4})/i.test(numberFormat);
        const cellType:ParsedCellType=value==null?"blank":value instanceof Date?"date":
          typeof value==="number"?"number":typeof value==="boolean"?"boolean":"text";
        const text=value instanceof Date
          ? isTimeOnly ? value.toISOString().slice(11,16) : value.toISOString().slice(0,10)
          : value==null ? ""
          : typeof value==="object" ? (()=>{throw invalidFile();})() : String(value);
        if(text.length>2000)throw invalidFile();
        cells.push(text.trim());
        cellTypes.push(cellType);
      }
      rows.push({row:index,values:cells,cellTypes});
    }
    if(sheet.name==="Read Me"||sheet.name==="Field guide")return {name:sheet.name,headers:[],rows:[]};
    const headerRow=rows.shift()!;
    const headers=headerRow.values.map((value,index)=>index===0?value.replace(/^\uFEFF/,""):value);
    if(!headers.length||headers.some(value=>!value)||new Set(headers).size!==headers.length)throw invalidFile();
    return {name:sheet.name,headers,rows:rows.filter(row=>row.values.some(Boolean))};
  });
  return {sheets,digest:createHash("sha256").update(body).digest("hex")};
}

export type MultiSheetWorkbookDefinition={
  name:string;
  headers:string[];
  fieldGuide?:WorkbookFieldGuide[];
  rows?:unknown[][];
};
export async function multiSheetWorkbook(sheets:MultiSheetWorkbookDefinition[],intro:string[]){
  if(!sheets.length||sheets.length>14||new Set(sheets.map(sheet=>sheet.name)).size!==sheets.length||
    sheets.some(sheet=>!sheet.name||sheet.name==="Read Me"||sheet.name==="Field guide"||!sheet.headers.length))
    throw new BadRequestException("The employee import workbook could not be prepared.");
  const book=new ExcelJS.Workbook();
  const readme=book.addWorksheet("Read Me");
  intro.forEach((line,index)=>readme.addRow([index===0?"Employee import":`Instruction ${index}`,line]));
  readme.getRow(1).font={bold:true};
  readme.columns=[{width:28},{width:110}];
  readme.views=[{state:"frozen",ySplit:1}];
  const guide=book.addWorksheet("Field guide");
  guide.addRow(["Sheet","Column","Field","Requirement","Details"]);
  for(const item of sheets){
    const sheet=book.addWorksheet(item.name);
    sheet.addRow(item.headers);
    for(const row of item.rows??[]){
      sheet.addRow(row.map(value=>typeof value==="string"&&/^[\s\u0000-\u001f]*[=+\-@]/.test(value)?`'${value}`:value));
    }
    sheet.columns=item.headers.map(()=>({width:22,style:{numFmt:"@"}}));
    sheet.getRow(1).font={bold:true};
    sheet.views=[{state:"frozen",ySplit:1}];
    sheet.autoFilter={from:"A1",to:`${columnName(item.headers.length)}1`};
    item.fieldGuide?.forEach((field,index)=>guide.addRow([
      item.name,index+1,field.field,field.requirement,field.notes,
    ]));
  }
  guide.getRow(1).font={bold:true};
  guide.columns=[{width:24},{width:12},{width:36},{width:18},{width:100}];
  guide.views=[{state:"frozen",ySplit:1}];
  guide.autoFilter={from:"A1",to:`E${Math.max(1,guide.rowCount)}`};
  guide.eachRow((row,rowNumber)=>{if(rowNumber>1)row.alignment={vertical:"top",wrapText:true};});
  return Buffer.from(await book.xlsx.writeBuffer());
}

function columnName(index:number){
  let value=index;let name="";
  while(value>0){const remainder=(value-1)%26;name=String.fromCharCode(65+remainder)+name;value=Math.floor((value-1)/26);}
  return name;
}
export async function masterWorkbook(headers:string[],rows:unknown[][],format:"csv"|"xlsx",fieldGuide?:WorkbookFieldGuide[]){
  if(format==="csv")return Buffer.from(csvText([headers,...rows]),"utf8");
  const book=new ExcelJS.Workbook();const sheet=book.addWorksheet("Import");
  sheet.addRow(headers);for(const row of rows)sheet.addRow(row.map(value=>typeof value==="string"&&/^[\s\u0000-\u001f]*[=+\-@]/.test(value)?`'${value}`:value));
  sheet.getRow(1).font={bold:true};sheet.views=[{state:"frozen",ySplit:1}];
  if(fieldGuide?.length){
    const guide=book.addWorksheet("Field guide");
    guide.addRow(["Column","Field","Requirement","Details"]);
    fieldGuide.forEach((item,index)=>guide.addRow([headers.indexOf(item.field)+1,item.field,item.requirement,item.notes]));
    guide.getRow(1).font={bold:true};
    guide.columns=[{width:12},{width:34},{width:18},{width:90}];
    guide.views=[{state:"frozen",ySplit:1}];
    guide.autoFilter={from:"A1",to:`D${fieldGuide.length+1}`};
    guide.eachRow((row,rowNumber)=>{
      if(rowNumber>1)row.alignment={vertical:"top",wrapText:true};
    });
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
export async function validatedLogo(body:unknown, encodedName?:string, type?:string){
  if(!Buffer.isBuffer(body)||!body.length||body.length>MAX_MASTER_FILE_BYTES)throw new BadRequestException("Choose a PNG, JPEG or SVG logo up to 2 MB.");
  let name:string;try{name=decodeURIComponent(encodedName??"");}catch{throw new BadRequestException("Invalid logo file name.");}
  const extension=name.toLowerCase().split(".").at(-1);
  const expected=type==="image/png"&&extension==="png"?"png":
    type==="image/jpeg"&&["jpg","jpeg"].includes(extension??"")?"jpeg":
    type==="image/svg+xml"&&extension==="svg"?"svg":null;
  if(!expected)throw new BadRequestException("File extension and media type must match PNG, JPEG or SVG.");
  if(expected==="svg"){
    const source=body.toString("utf8");
    if(!/<svg[\s>]/i.test(source)||/<!DOCTYPE|<!ENTITY|<script|foreignObject|\bon\w+\s*=|(?:href|src)\s*=\s*["'](?!#)|url\s*\(|@import/i.test(source))
      throw new BadRequestException("SVG must not contain scripts, external resources or embedded content.");
  }
  try{
    const image=sharp(body,{limitInputPixels:4_000_000,failOn:"warning"});
    const meta=await image.metadata();
    if(meta.format!==expected||!meta.width||!meta.height||meta.width>4000||meta.height>4000||(meta.pages??1)>1)
      throw new Error("Invalid logo dimensions or format");
    // Deliver raster-only content: no SVG scripts, metadata, animations or links.
    return await image.resize({width:1600,height:800,fit:"inside",withoutEnlargement:true}).png().toBuffer();
  }catch{throw new BadRequestException("This logo could not be decoded safely. Use a still PNG, JPEG or simple SVG up to 4000px per side and 4 megapixels.");}
}
