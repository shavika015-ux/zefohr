import assert from "node:assert/strict";
import test from "node:test";
import { decryptEmployeeSection, encryptEmployeeSection } from "./employee-detail-sections.crypto.js";
import { parseEmployeeDetailSection } from "./employee-detail-sections.schema.js";
import { EmployeeDetailSectionsService, maskAdditionalDetails } from "./employee-detail-sections.service.js";

const tenant="10000000-0000-4000-8000-000000000001";
const employee="20000000-0000-4000-8000-000000000001";

test("employee bank and statutory details encrypt with tenant and employee binding",()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try{
    const value={account_number:"1234567890",ifsc:"ABCD0123456"};
    const encrypted=encryptEmployeeSection(tenant,employee,"bank_details",value);
    const databaseRow={
      encrypted_data:encrypted.ciphertext,encryption_nonce:encrypted.nonce,
      encryption_tag:encrypted.tag,encryption_key_id:encrypted.key_id,
    };
    assert.notEqual(encrypted.ciphertext,JSON.stringify(value));
    assert.deepEqual(decryptEmployeeSection(tenant,employee,"bank_details",databaseRow),value);
    assert.throws(()=>decryptEmployeeSection("10000000-0000-4000-8000-000000000002",employee,"bank_details",databaseRow));
    assert.throws(()=>decryptEmployeeSection(tenant,employee,"pf_tax_location",databaseRow));
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});

test("employee detail validation rejects over-allocated nominees and invalid IFSC values",()=>{
  const overAllocated=parseEmployeeDetailSection("nominee_details",{
    nominees:[
      {name:"A",relationship:"Spouse",share_percent:70},
      {name:"B",relationship:"Child",share_percent:40},
    ],
  });
  assert.equal(overAllocated?.success,false);

  const invalidIfsc=parseEmployeeDetailSection("bank_details",{ifsc:"not-an-ifsc"});
  assert.equal(invalidIfsc?.success,false);

  const validLocation=parseEmployeeDetailSection("pf_tax_location",{
    tax_location_id:"30000000-0000-4000-8000-000000000001",
    uan:"",
    clear_pf_number:true,
  });
  assert.equal(validLocation?.success,true);
});

test("additional employee details are strict and never echo government numbers",()=>{
  assert.equal(parseEmployeeDetailSection("additional_details",{differently_abled:"no",family:[{name:"Asha",aadhaar:"123456789012"}]})?.success,true);
  assert.equal(parseEmployeeDetailSection("additional_details",{unknown:"x"})?.success,false);
  assert.equal(parseEmployeeDetailSection("additional_details",{photo:"data:text/html;base64,AAAA"})?.success,false);
  assert.deepEqual(maskAdditionalDetails({passport_number:"P1234567",nick_name:"Asha",family:[{name:"A",aadhaar:"123456789012"}]}),
    {passport_number:"•••• 4567",nick_name:"Asha",family:[{name:"A",aadhaar:"•••• 9012"}]});
});

test("saving additional details keeps PF numbers, and saving PF numbers keeps additional details",async()=>{
  const original=process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try{
    let stored:Record<string,unknown>|undefined;
    let locationUpdates=0;
    const client={query:async(sql:string,values:unknown[])=>{
      if(sql.includes("UPDATE core_employees"))locationUpdates++;
      if(sql.includes("INSERT INTO core_employee_detail_sections")){
        assert.equal(values[2],"pf_tax_location");
        stored={data:{},encrypted_data:values[4],encryption_nonce:values[5],encryption_tag:values[6],encryption_key_id:values[7]};
      }
      if(sql.includes("FROM core_employees"))return {rowCount:1,rows:[{company_id:null,tax_location_id:null}]};
      return {rowCount:stored?1:0,rows:stored?[stored]:[]};
    }};
    const service=new EmployeeDetailSectionsService(
      {withTenantTransaction:(work:(value:typeof client)=>unknown)=>work(client)} as never,
      {query:async()=>({})} as never,
    );
    const user={id:employee,tenantId:tenant,role:"owner"} as never;
    await service.update(user,employee,"pf_tax_location",{uan:"100200300400"},"");
    await service.update(user,employee,"additional_details",{nick_name:"Ash"},"");
    assert.equal(locationUpdates,1);
    await service.update(user,employee,"pf_tax_location",{pf_number:"PF1"},"");
    assert.deepEqual((await service.get(user,employee,"additional_details")).data,{nick_name:"Ash"});
    const pf=(await service.get(user,employee,"pf_tax_location")).data as Record<string,unknown>;
    assert.equal(pf.uan_saved,true);
    assert.equal("additional" in pf,false);
  }finally{
    if(original===undefined)delete process.env.HRMS_DATA_ENCRYPTION_KEY;
    else process.env.HRMS_DATA_ENCRYPTION_KEY=original;
  }
});
