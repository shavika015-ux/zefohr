export type CatalogueItem={readonly code:string;readonly name:string};
export const organisationCatalogues={
  "reporting-types":[
    {code:"PRIMARY_MANAGER",name:"Primary Manager"},
    {code:"FUNCTIONAL_MANAGER",name:"Functional Manager"},
    {code:"DOTTED_LINE_MANAGER",name:"Dotted-line Manager"},
    {code:"HR_BUSINESS_PARTNER",name:"HR Business Partner"},
    {code:"MENTOR",name:"Mentor"},
  ],
  "business-units":[
    {code:"TECHNOLOGY",name:"Technology"},{code:"OPERATIONS",name:"Operations"},
    {code:"SALES_MARKETING",name:"Sales and Marketing"},{code:"CORPORATE_FUNCTIONS",name:"Corporate Functions"},
    {code:"CUSTOMER_SUCCESS",name:"Customer Success"},
  ],
  "job-families":[
    "Engineering","Product","Design","Data","HR","Finance","Sales","Marketing",
    "Operations","Support","Legal","Admin","Leadership",
  ].map(name=>({code:name.toUpperCase(),name})),
  // Codes are not an inferred hierarchy, band mapping, salary range or entitlement.
  grades:Array.from({length:12},(_,index)=>({code:`G${index+1}`,name:`G${index+1}`})),
  bands:[
    "Trainee","Associate","Senior Associate","Assistant Manager","Manager","Senior Manager",
    "AGM","DGM","GM","VP","SVP","EVP","CXO",
  ].map(name=>({code:`BAND_${name.toUpperCase().replace(/ /g,"_")}`,name})),
} as const satisfies Record<string,readonly CatalogueItem[]>;
