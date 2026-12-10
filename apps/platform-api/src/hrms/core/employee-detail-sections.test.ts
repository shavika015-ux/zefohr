import assert from "node:assert/strict";
import test from "node:test";
import { decryptEmployeeSection, encryptEmployeeSection } from "./employee-detail-sections.crypto.js";
import { parseEmployeeDetailSection } from "./employee-detail-sections.schema.js";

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
