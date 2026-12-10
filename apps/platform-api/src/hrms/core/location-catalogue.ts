export type LocationCatalogueEntry = {
  seed_code: string;
  code: string;
  name: string;
  city: string;
  state: string;
  gst_state_code: string;
  professional_tax_applicable: boolean;
  is_head_office: boolean;
  timezone: "Asia/Kolkata";
  source_references: { label: string; url: string }[];
};

const gstReference = {
  label: "CBIC GST portal",
  url: "https://cbic-gst.gov.in/",
};

const professionalTaxReferences: Record<string, { label: string; url: string }> = {
  Delhi: { label: "Delhi Government portal", url: "https://delhi.gov.in/" },
  Gujarat: { label: "Gujarat Commercial Taxes Department", url: "https://commercialtax.gujarat.gov.in/" },
  Haryana: { label: "Haryana Taxation Department", url: "https://haryanatax.gov.in/" },
  Karnataka: { label: "Karnataka Profession Tax portal", url: "https://ptax.karnataka.gov.in/" },
  Maharashtra: { label: "Maharashtra Goods and Services Tax Department", url: "https://mahagst.gov.in/en/profession-tax" },
  "Tamil Nadu": { label: "Tamil Nadu Commercial Taxes Department", url: "https://ctd.tn.gov.in/" },
  Telangana: { label: "Telangana Profession Tax portal", url: "https://ptax.tgct.gov.in/Profession_Tax?v=1.0" },
  "Uttar Pradesh": { label: "Uttar Pradesh Commercial Tax Department", url: "https://comtax.up.nic.in/" },
  "West Bengal": { label: "West Bengal Profession Tax portal", url: "https://professiontax.wb.gov.in/" },
};

const location = (
  seed_code: string,
  code: string,
  name: string,
  city: string,
  state: string,
  gst_state_code: string,
  professional_tax_applicable: boolean,
  is_head_office = false,
): LocationCatalogueEntry => ({
  seed_code,
  code,
  name,
  city,
  state,
  gst_state_code,
  professional_tax_applicable,
  is_head_office,
  timezone: "Asia/Kolkata",
  source_references: [
    gstReference,
    professionalTaxReferences[state]!,
  ],
});

/**
 * Reference office locations, not verified physical premises. No street address,
 * pincode, contact person, phone, email, or coordinates are assumed.
 */
export const locationCatalogue: readonly LocationCatalogueEntry[] = [
  location("LOCATION_DELHI", "DEL-HO", "Delhi", "New Delhi", "Delhi", "07", false, true),
  location("LOCATION_MUMBAI", "MUM", "Mumbai", "Mumbai", "Maharashtra", "27", true),
  location("LOCATION_BENGALURU", "BLR", "Bengaluru", "Bengaluru", "Karnataka", "29", true),
  location("LOCATION_HYDERABAD", "HYD", "Hyderabad", "Hyderabad", "Telangana", "36", true),
  location("LOCATION_CHENNAI", "CHE", "Chennai", "Chennai", "Tamil Nadu", "33", true),
  location("LOCATION_PUNE", "PUN", "Pune", "Pune", "Maharashtra", "27", true),
  location("LOCATION_KOLKATA", "KOL", "Kolkata", "Kolkata", "West Bengal", "19", true),
  location("LOCATION_AHMEDABAD", "AMD", "Ahmedabad", "Ahmedabad", "Gujarat", "24", true),
  location("LOCATION_GURUGRAM", "GUR", "Gurugram", "Gurugram", "Haryana", "06", false),
  location("LOCATION_NOIDA", "NOI", "Noida", "Noida", "Uttar Pradesh", "09", false),
];
